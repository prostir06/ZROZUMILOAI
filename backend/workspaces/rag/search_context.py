"""Пошук контексту: internal RAG, Meili, hybrid RRF."""
import hashlib
import logging

from django.conf import settings
from django.core.cache import cache

from config.http_utils import release_idle_db_connection
from llm.admission import (
    OllamaBusy,
    acquire_ollama_slot,
    is_current_context_admitted,
    release_ollama_slot,
)
from ollama_proxy.services import OllamaService

from ..models import Workspace
from .embeddings import OllamaEmbeddingProvider, resolve_embedding_provider
from .fusion import reciprocal_rank_fusion
from .python_search import search_with_python
from .rerank import rerank_chunks
from .text_search import search_with_fulltext
from .vector_search import search_with_pgvector, uses_pgvector

logger = logging.getLogger(__name__)


def search_workspace_context(workspace, query, top_k=None, course_id=None, diagnostics=None):
    """
    Зібрати контекст з локального RAG та/або Meilisearch Open edX.

    Hybrid: RRF. Пошук послідовний (без ThreadPool) — безпечніше під gevent.
    """
    if not workspace or not query or not query.strip():
        return []

    top_k = top_k or settings.RAG_TOP_K
    source = workspace.search_source or Workspace.SearchSource.INTERNAL
    use_internal = source in (
        Workspace.SearchSource.INTERNAL,
        Workspace.SearchSource.HYBRID,
    )
    use_meili = source in (
        Workspace.SearchSource.MEILISEARCH,
        Workspace.SearchSource.HYBRID,
    )

    if use_internal and use_meili:
        candidate_k = min(max(int(top_k) * 4, 20), 60)
        do_rerank = bool(getattr(settings, 'RAG_RERANK_ENABLED', False))
        internal, meili = _search_hybrid_lists(
            workspace,
            query,
            top_k,
            course_id,
            diagnostics=diagnostics,
        )
        fused = reciprocal_rank_fusion(
            [internal, meili],
            top_k=candidate_k if do_rerank else top_k,
        )
        if do_rerank:
            return rerank_chunks(query, fused, top_k=top_k)
        return fused

    chunks = []
    if use_internal:
        chunks.extend(
            search_workspace_documents(
                workspace,
                query,
                top_k=top_k,
                diagnostics=diagnostics,
                rerank=False,
            ),
        )
    if use_meili:
        from .meilisearch_search import search_openedx_meilisearch

        chunks.extend(
            search_openedx_meilisearch(
                workspace,
                query,
                top_k=top_k,
                course_id=course_id,
            ),
        )

    if not chunks:
        return []

    chunks.sort(key=lambda item: float(item.get('score') or 0), reverse=True)
    if getattr(settings, 'RAG_RERANK_ENABLED', False):
        return rerank_chunks(query, chunks, top_k=top_k)
    return chunks[:top_k]


def _search_hybrid_lists(workspace, query, top_k, course_id, diagnostics=None):
    """Послідовно отримати internal + Meili (для RRF; без ThreadPool під gevent)."""
    from .meilisearch_search import search_openedx_meilisearch

    candidate_k = min(max(int(top_k) * 4, 20), 60)
    internal = []
    meili = []
    try:
        internal = (
            search_workspace_documents(
                workspace,
                query,
                top_k=candidate_k,
                diagnostics=diagnostics,
                rerank=False,
            )
            or []
        )
    except Exception as exc:
        logger.exception('Hybrid internal search failed: %s', exc)
    try:
        meili = search_openedx_meilisearch(
            workspace,
            query,
            top_k=candidate_k,
            course_id=course_id,
        ) or []
    except Exception as exc:
        logger.exception('Hybrid meilisearch failed: %s', exc)
    return internal, meili


def search_workspace_documents(workspace, query, top_k=None, diagnostics=None, *, rerank=True):
    """
    Знайти найрелевантніші фрагменти документів workspace.

    Об'єднує векторний пошук (pgvector / python) та повнотекстовий пошук
    через Reciprocal Rank Fusion (RRF).
    """
    if not settings.RAG_ENABLED or not workspace or not query or not query.strip():
        return []

    top_k = top_k or settings.RAG_TOP_K
    candidate_k = min(max(int(top_k) * 4, 20), 60)
    query_text = query.strip()

    vector_results = []
    try:
        query_vector = cached_query_embedding(
            workspace_id=workspace.pk,
            query=query_text,
            workspace=workspace,
        )
        if query_vector:
            if uses_pgvector():
                vector_results = search_with_pgvector(workspace, query_vector, candidate_k) or []
            else:
                vector_results = search_with_python(workspace, query_vector, candidate_k) or []
        elif isinstance(diagnostics, dict):
            diagnostics['vector_skipped'] = True
    except Exception as exc:
        logger.exception('RAG vector search failed: %s', exc)
        vector_results = []
        if isinstance(diagnostics, dict):
            diagnostics['vector_skipped'] = True

    text_k = candidate_k if vector_results else top_k
    text_results = []
    try:
        text_results = search_with_fulltext(workspace, query_text, top_k=text_k) or []
    except Exception as exc:
        logger.exception('RAG fulltext search failed: %s', exc)
        text_results = []

    do_rerank = rerank and bool(getattr(settings, 'RAG_RERANK_ENABLED', False))
    if vector_results and text_results:
        fused = reciprocal_rank_fusion(
            [vector_results, text_results],
            top_k=candidate_k if do_rerank else top_k,
        )
        if do_rerank:
            return rerank_chunks(query_text, fused, top_k=top_k)
        return fused
    if vector_results:
        if do_rerank:
            return rerank_chunks(query_text, vector_results, top_k=top_k)
        return vector_results[:top_k]
    if text_results:
        if do_rerank:
            return rerank_chunks(query_text, text_results, top_k=top_k)
        return text_results[:top_k]
    return []


def cached_query_embedding(workspace_id, query, *, already_admitted=False, workspace=None):
    """
    Embed запиту з коротким кешем (Redis/FileBased).
    """
    provider, embed_model, is_ollama = resolve_embedding_provider(workspace)
    if is_ollama:
        provider = OllamaEmbeddingProvider(OllamaService())
    digest = hashlib.sha256(query.encode('utf-8')).hexdigest()
    try:
        ws_key = str(int(workspace_id))
    except (TypeError, ValueError):
        ws_key = 'anon'
    cache_key = f'rag:qemb:{ws_key}:{embed_model}:{digest}'
    ttl = int(getattr(settings, 'RAG_QUERY_EMBED_CACHE_TTL', 300))

    try:
        cached = cache.get(cache_key)
        if cached is not None:
            return cached
    except Exception as exc:
        logger.warning('Failed to read query embedding cache: %s', exc)

    need_slot = is_ollama and not already_admitted and not is_current_context_admitted()
    slot_token = None
    if need_slot:
        wait_seconds = float(
            getattr(settings, 'OLLAMA_CHAT_SLOT_WAIT_SECONDS', 0.0) or 0.0
        )
        try:
            slot_token = acquire_ollama_slot(wait_seconds=wait_seconds)
        except OllamaBusy:
            logger.warning(
                'Skipping query embedding because Ollama slot is busy (workspace=%s)',
                ws_key,
            )
            return None

    release_idle_db_connection()
    try:
        vector = provider.embed(embed_model, query)
    finally:
        if need_slot:
            release_ollama_slot(slot_token)

    try:
        cache.set(cache_key, vector, timeout=ttl)
    except Exception as exc:
        logger.warning('Failed to cache query embedding: %s', exc)
    return vector
