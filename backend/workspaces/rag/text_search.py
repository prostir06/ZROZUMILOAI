"""Повнотекстовий пошук RAG: PostgreSQL SearchVector або SQLite fallback."""
import heapq
import logging
import re

from django.conf import settings
from django.db import DatabaseError, connection, transaction
from django.db.models import Lookup, Q, TextField

from ..models import DocumentChunk, WorkspaceDocument

logger = logging.getLogger(__name__)


class _QueryTrigramWordSimilar(Lookup):
    lookup_name = 'query_trigram_word_similar'

    def as_sql(self, compiler, connection):
        lhs, lhs_params = self.process_lhs(compiler, connection)
        rhs, rhs_params = self.process_rhs(compiler, connection)
        return f'{lhs} %%> {rhs}', [*lhs_params, *rhs_params]


TextField.register_lookup(_QueryTrigramWordSimilar)


def _chunk_to_result(chunk, score):
    return {
        'content': chunk.content,
        'score': min(1.0, max(0.0, float(score))),
        'document_name': (
            chunk.document.original_filename
            if chunk.document
            else ''
        ),
        'id': chunk.pk,
        'chunk_index': chunk.chunk_index,
    }


def search_with_fulltext(workspace, query, top_k=None):
    """
    Повнотекстовий пошук у фрагментах документів workspace.

    :param workspace: екземпляр Workspace
    :param query: пошуковий рядок
    :param top_k: максимальна кількість результатів
    :return: список dict з content, score, document_name, id, chunk_index
    """
    try:
        if not workspace or not query or not str(query).strip():
            return []

        top_k = top_k or getattr(settings, 'RAG_TOP_K', 5)
        try:
            top_k = int(top_k)
        except (TypeError, ValueError):
            top_k = 5
        if top_k <= 0:
            return []

        query_str = str(query).strip()

        if connection.vendor == 'postgresql':
            from django.contrib.postgres.search import (
                SearchQuery,
                SearchRank,
                SearchVector,
                TrigramWordSimilarity,
            )

            search_query = SearchQuery(query_str, config='simple', search_type='websearch')
            search_vector = SearchVector('content', config='simple')
            chunks = (
                DocumentChunk.objects.filter(
                    workspace=workspace,
                    document__status=WorkspaceDocument.Status.READY,
                )
                .annotate(
                    search=search_vector,
                    rank=SearchRank(search_vector, search_query),
                )
                .filter(search=search_query, rank__gt=0.0)
                .order_by('-rank')
                .select_related('document')[:top_k]
            )

            results_by_id = {}
            for chunk in chunks:
                try:
                    results_by_id[chunk.pk] = _chunk_to_result(chunk, float(chunk.rank))
                except (TypeError, ValueError) as exc:
                    logger.warning('Skip fulltext chunk %s: %s', chunk.pk, exc)

            if not results_by_id and len(query_str) >= 3:
                raw_sim = float(getattr(settings, 'RAG_TRGM_MIN_SIMILARITY', 0.3))
                min_sim = min(1.0, max(0.0, raw_sim))
                try:
                    with transaction.atomic():
                        with connection.cursor() as cursor:
                            cursor.execute(
                                "SELECT set_config('pg_trgm.word_similarity_threshold', %s, true)",
                                [str(min_sim)],
                            )
                        trgm_chunks = list(
                            DocumentChunk.objects.filter(
                                workspace=workspace,
                                document__status=WorkspaceDocument.Status.READY,
                                content__query_trigram_word_similar=query_str,
                            )
                            .annotate(trgm_score=TrigramWordSimilarity(query_str, 'content'))
                            .order_by('-trgm_score')
                            .select_related('document')[:top_k]
                        )
                except DatabaseError as exc:
                    logger.debug('pg_trgm search unavailable: %s', exc)
                    trgm_chunks = []

                for chunk in trgm_chunks:
                    try:
                        results_by_id[chunk.pk] = _chunk_to_result(chunk, float(chunk.trgm_score))
                    except (TypeError, ValueError) as exc:
                        logger.warning('Skip pg_trgm chunk %s: %s', chunk.pk, exc)

            results = sorted(
                results_by_id.values(),
                key=lambda item: item['score'],
                reverse=True,
            )
            return results[:top_k]

        # SQLite / non-PostgreSQL fallback
        raw_tokens = list(dict.fromkeys(re.findall(r'\w+', query_str)))[:12]
        if not raw_tokens:
            return []

        top_k = max(1, int(top_k or 4))
        tokens = [t.lower() for t in raw_tokens]

        q_filter = Q()
        for raw_token in raw_tokens:
            variants = {
                raw_token,
                raw_token.lower(),
                raw_token.upper(),
                raw_token.title(),
            }
            for variant in variants:
                q_filter |= Q(content__icontains=variant)

        chunks = (
            DocumentChunk.objects.filter(
                workspace=workspace,
                document__status=WorkspaceDocument.Status.READY,
            )
            .filter(q_filter)
            .select_related('document')
            .only(
                'id',
                'chunk_index',
                'content',
                'document__id',
                'document__original_filename',
            )
        )

        total_tokens = len(tokens)
        heap = []
        for chunk in chunks.iterator(chunk_size=500):
            content_lower = (chunk.content or '').lower()
            matched_count = sum(1 for token in tokens if token in content_lower)
            if matched_count <= 0:
                continue
            score = min(1.0, max(0.0, matched_count / total_tokens))
            if len(heap) < top_k or score > heap[0][0]:
                entry = (
                    score,
                    -chunk.pk,
                    {
                        'content': chunk.content,
                        'score': score,
                        'document_name': (
                            chunk.document.original_filename
                            if chunk.document
                            else ''
                        ),
                        'id': chunk.pk,
                        'chunk_index': chunk.chunk_index,
                    },
                )
                if len(heap) < top_k:
                    heapq.heappush(heap, entry)
                else:
                    heapq.heapreplace(heap, entry)

        return [
            item[2]
            for item in sorted(heap, key=lambda x: (x[0], x[1]), reverse=True)
        ]

    except Exception as exc:
        logger.exception('Fulltext search failed: %s', exc)
        return []
