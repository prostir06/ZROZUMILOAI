"""Індексація документів workspace (chunking + embeddings)."""
import hashlib
import logging
import re
import time

import requests
from django.conf import settings
from django.db import DatabaseError, transaction
from django.db.models import BooleanField, Case, Value, When

from config.http_utils import release_idle_db_connection
from llm.admission import AdmissionUnavailable, OllamaBusy, acquire_ollama_slot, release_ollama_slot
from ollama_proxy.services import OllamaService

from ..models import DocumentChunk, WorkspaceDocument
from .chunker import split_text_into_chunks
from .embeddings import OllamaEmbeddingProvider, resolve_embedding_provider
from .text_extractor import extract_text_from_file

logger = logging.getLogger(__name__)


def ingest_workspace_document(document, *, mark_failed_on_error=True):
    """
    Проіндексувати документ: витяг тексту, chunking, батчеві embeddings.

    Embeddings виконуються пачками через слот допуску Ollama поза atomic;
    bulk_create виконується у короткій транзакції.
    """
    was_ready = document.status == WorkspaceDocument.Status.READY
    document.status = WorkspaceDocument.Status.PROCESSING
    document.error_message = ''
    document.save(update_fields=['status', 'error_message', 'updated_at'])

    try:
        if not document.file or not document.file.path:
            raise ValueError('Файл документа не знайдено')

        text = extract_text_from_file(document.file.path)
        chunk_texts = split_text_into_chunks(
            text,
            chunk_size=settings.RAG_CHUNK_SIZE,
            chunk_overlap=settings.RAG_CHUNK_OVERLAP,
        )
        if not chunk_texts:
            raise ValueError('Не вдалося створити фрагменти тексту')

        provider, embed_model, is_ollama = resolve_embedding_provider(document.workspace)
        if is_ollama:
            provider = OllamaEmbeddingProvider(OllamaService())
        chunk_hashes = [_hash_chunk_content(chunk_text, embed_model) for chunk_text in chunk_texts]

        existing_embeddings = {}
        for content_hash, embedding in (
            DocumentChunk.objects.filter(document=document)
            .exclude(content_hash='')
            .values_list('content_hash', 'embedding')
        ):
            if embedding is not None and len(embedding) > 0 and content_hash not in existing_embeddings:
                existing_embeddings[content_hash] = (
                    embedding if isinstance(embedding, list) else list(embedding)
                )

        missing_hashes = []
        missing_texts = []
        seen_missing = set()
        for chunk_text, chunk_hash in zip(chunk_texts, chunk_hashes, strict=True):
            if chunk_hash not in existing_embeddings and chunk_hash not in seen_missing:
                seen_missing.add(chunk_hash)
                missing_hashes.append(chunk_hash)
                missing_texts.append(chunk_text)

        embeddings_by_hash = dict(existing_embeddings)
        if missing_texts:
            release_idle_db_connection()
            new_embeddings = _embed_texts_batched(
                provider,
                embed_model,
                missing_texts,
                use_ollama_slot=is_ollama,
            )
            for chunk_hash, embedding in zip(missing_hashes, new_embeddings, strict=True):
                if embedding is None or len(embedding) == 0:
                    raise ValueError('Порожній вектор embedding від моделі')
                embeddings_by_hash[chunk_hash] = embedding

        reused_from_db = sum(1 for h in chunk_hashes if h in existing_embeddings)
        if reused_from_db > 0:
            logger.info(
                'Document %s incremental ingest reused %s/%s chunk embeddings',
                document.pk,
                reused_from_db,
                len(chunk_texts),
            )

        prepared_chunks = [
            DocumentChunk(
                document=document,
                workspace=document.workspace,
                chunk_index=index,
                content=chunk_text,
                content_hash=chunk_hash,
                embedding=embeddings_by_hash[chunk_hash],
            )
            for index, (chunk_text, chunk_hash) in enumerate(
                zip(chunk_texts, chunk_hashes, strict=True),
            )
        ]

        existing_embeddings.clear()
        embeddings_by_hash.clear()

        with transaction.atomic():
            locked_doc = (
                WorkspaceDocument.objects.select_for_update()
                .filter(pk=document.pk)
                .first()
            )
            if locked_doc is None:
                logger.warning(
                    'Document %s deleted during ingest; skipping chunk write',
                    document.pk,
                )
                return
            existing_by_index = {
                row['chunk_index']: row
                for row in DocumentChunk.objects.filter(document=locked_doc).values(
                    'id',
                    'chunk_index',
                    'content_hash',
                    has_embedding=Case(
                        When(embedding__isnull=False, then=Value(True)),
                        default=Value(False),
                        output_field=BooleanField(),
                    ),
                )
            }
            to_update = []
            to_create = []
            unchanged_count = 0

            for chunk in prepared_chunks:
                existing = existing_by_index.get(chunk.chunk_index)
                if existing is None:
                    chunk.document = locked_doc
                    to_create.append(chunk)
                elif (
                    existing['content_hash'] == chunk.content_hash
                    and existing['has_embedding']
                ):
                    unchanged_count += 1
                else:
                    chunk.pk = existing['id']
                    chunk.document = locked_doc
                    to_update.append(chunk)

            if to_update:
                DocumentChunk.objects.bulk_update(
                    to_update,
                    ['content', 'content_hash', 'embedding'],
                    batch_size=500,
                )
            if to_create:
                DocumentChunk.objects.bulk_create(to_create, batch_size=500)
            deleted_count, _ = DocumentChunk.objects.filter(
                document=locked_doc,
                chunk_index__gte=len(prepared_chunks),
            ).delete()

            if to_update or to_create or deleted_count:
                logger.info(
                    'Document %s chunk diff: created=%s updated=%s unchanged=%s deleted=%s',
                    locked_doc.pk,
                    len(to_create),
                    len(to_update),
                    unchanged_count,
                    deleted_count,
                )
            locked_doc.status = WorkspaceDocument.Status.READY
            locked_doc.chunk_count = len(prepared_chunks)
            locked_doc.error_message = ''
            locked_doc.save(update_fields=[
                'status', 'chunk_count', 'error_message', 'updated_at',
            ])
            document.status = locked_doc.status
            document.chunk_count = locked_doc.chunk_count
            document.error_message = locked_doc.error_message

    except Exception as exc:
        logger.exception('Document ingest failed for %s', document.pk)
        if mark_failed_on_error:
            if was_ready:
                try:
                    error_text = sanitize_document_error(exc)
                    with transaction.atomic():
                        locked_doc = (
                            WorkspaceDocument.objects.select_for_update()
                            .filter(pk=document.pk)
                            .first()
                        )
                        if locked_doc is None:
                            logger.info(
                                'Document %s already deleted; skipping ready restore',
                                document.pk,
                            )
                        else:
                            locked_doc.status = WorkspaceDocument.Status.READY
                            locked_doc.error_message = error_text
                            locked_doc.save(
                                update_fields=['status', 'error_message', 'updated_at'],
                            )
                            document.status = locked_doc.status
                            document.error_message = locked_doc.error_message
                except Exception as restore_exc:
                    logger.error(
                        'Failed to restore READY status for document %s: %s',
                        document.pk,
                        restore_exc,
                    )
            else:
                mark_document_failed_atomic(document, exc)
        raise


_CREDENTIAL_URI_RE = re.compile(r'([a-zA-Z][a-zA-Z0-9+.-]*://)([^/@\s]+@)')
_POSIX_PATH_RE = re.compile(r'/(?:app|var|tmp|home|usr|etc|opt|srv|media|root)(?:/[^\s\'"`:;]+)+')
_WIN_PATH_RE = re.compile(r'[A-Za-z]:\\[^\s\'"`:;]+')


def sanitize_document_error(exc) -> str:
    """Перетворити виняток індексації на безпечне повідомлення без секретів і шляхів."""
    if isinstance(exc, AdmissionUnavailable):
        return 'Сервіс індексації тимчасово недоступний (черга запитів)'
    if isinstance(exc, OllamaBusy):
        return 'Модель ембедінгу зайнята, спробуйте пізніше'
    if isinstance(exc, DatabaseError):
        return 'Помилка збереження результатів індексації'
    if (
        isinstance(exc, OSError)
        and not isinstance(exc, (ConnectionError, TimeoutError, requests.RequestException))
    ):
        return 'Помилка читання файлу документа'
    raw = str(exc) if exc is not None else ''
    cleaned = _CREDENTIAL_URI_RE.sub(r'\1<redacted>@', raw)
    cleaned = _POSIX_PATH_RE.sub('<path>', cleaned)
    cleaned = _WIN_PATH_RE.sub('<path>', cleaned)
    return (cleaned.strip() or 'Помилка індексації документа')[:500]


def mark_document_failed_atomic(document, exc):
    """Атомарно позначити документ як FAILED і очистити чанки, не затираючи READY."""
    doc_pk = getattr(document, 'pk', None)
    error_text = sanitize_document_error(exc)
    try:
        if not isinstance(doc_pk, int):
            document.status = WorkspaceDocument.Status.FAILED
            document.error_message = error_text
            document.chunk_count = 0
            document.save(update_fields=[
                'status', 'error_message', 'chunk_count', 'updated_at',
            ])
            return
        with transaction.atomic():
            locked_doc = (
                WorkspaceDocument.objects.select_for_update()
                .filter(pk=doc_pk)
                .first()
            )
            if locked_doc is None:
                logger.info(
                    'Document %s already deleted; skipping failure update',
                    doc_pk,
                )
                return
            if locked_doc.status == WorkspaceDocument.Status.READY:
                logger.warning(
                    'Skipping stale failure update for already READY document %s',
                    doc_pk,
                )
                return
            locked_doc.status = WorkspaceDocument.Status.FAILED
            locked_doc.error_message = error_text
            locked_doc.chunk_count = 0
            locked_doc.save(update_fields=[
                'status', 'error_message', 'chunk_count', 'updated_at',
            ])
            DocumentChunk.objects.filter(document_id=doc_pk).delete()
            document.status = locked_doc.status
            document.error_message = locked_doc.error_message
            document.chunk_count = 0
    except Exception as cleanup_exc:
        logger.error(
            'Failed to mark document %s as failed: %s',
            doc_pk,
            cleanup_exc,
        )


def _hash_chunk_content(text: str, embed_model: str = '') -> str:
    """Обчислити SHA-256 хеш тексту фрагмента та моделі ембедінгу."""
    payload = f'{embed_model}\0{text}' if embed_model else text
    return hashlib.sha256(payload.encode('utf-8')).hexdigest()


def _embed_single_batch(ollama, embed_model, batch):
    """Отримати embeddings для однієї пачки з підтримкою embed_batch або fallback."""
    if hasattr(ollama, 'embed_batch'):
        batch_result = ollama.embed_batch(embed_model, batch)
        if isinstance(batch_result, list) and len(batch_result) == len(batch):
            return batch_result
    return [ollama.embed(embed_model, text) for text in batch]


def _embed_texts_batched(provider, embed_model, texts, *, use_ollama_slot=True):
    """Послідовні батчі embeddings з поступливим захопленням слота Ollama (для локальної моделі)."""
    batch_size = max(1, int(getattr(settings, 'RAG_EMBED_BATCH_SIZE', 16)))
    wait_seconds = float(
        getattr(settings, 'OLLAMA_INGEST_SLOT_WAIT_SECONDS', 60.0)
    )
    pause_seconds = max(
        0.0,
        float(getattr(settings, 'RAG_EMBED_BATCH_PAUSE_SECONDS', 0.05)),
    )
    results = []
    total = len(texts)

    for start in range(0, total, batch_size):
        batch = texts[start:start + batch_size]
        if use_ollama_slot:
            slot_token = acquire_ollama_slot(wait_seconds=wait_seconds)
            try:
                batch_vectors = _embed_single_batch(provider, embed_model, batch)
                results.extend(batch_vectors)
            finally:
                release_ollama_slot(slot_token)
        else:
            batch_vectors = _embed_single_batch(provider, embed_model, batch)
            results.extend(batch_vectors)

        if pause_seconds > 0 and start + batch_size < total:
            time.sleep(pause_seconds)

    return results
