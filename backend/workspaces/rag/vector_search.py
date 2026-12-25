"""Векторний пошук RAG через pgvector (PostgreSQL)."""
import logging

from django.conf import settings
from django.db import DatabaseError, connection, transaction
from pgvector.django import CosineDistance

from ..models import DocumentChunk, WorkspaceDocument

logger = logging.getLogger(__name__)


_HNSW_CAPS = {'iterative_scan': None, 'ef_search': None}


def _configure_hnsw_session(cursor, top_k):
    """Налаштувати HNSW iterative_scan (pgvector >= 0.8) і ef_search для multi-tenant recall."""
    ef_search = max(100, int(top_k) * 10)
    if _HNSW_CAPS['iterative_scan'] is not False:
        try:
            if _HNSW_CAPS['iterative_scan'] is None:
                with transaction.atomic():
                    cursor.execute("SET LOCAL hnsw.iterative_scan = 'relaxed_order'")
                _HNSW_CAPS['iterative_scan'] = True
            else:
                cursor.execute("SET LOCAL hnsw.iterative_scan = 'relaxed_order'")
        except DatabaseError as exc:
            _HNSW_CAPS['iterative_scan'] = False
            logger.debug('hnsw.iterative_scan unsupported: %s', exc)

    if _HNSW_CAPS['ef_search'] is not False:
        try:
            if _HNSW_CAPS['ef_search'] is None:
                with transaction.atomic():
                    cursor.execute('SET LOCAL hnsw.ef_search = %s', [ef_search])
                _HNSW_CAPS['ef_search'] = True
            else:
                cursor.execute('SET LOCAL hnsw.ef_search = %s', [ef_search])
        except DatabaseError as exc:
            _HNSW_CAPS['ef_search'] = False
            logger.debug('hnsw.ef_search unsupported: %s', exc)


def uses_pgvector():
    """Чи доступний pgvector (PostgreSQL, не SQLite)."""
    if connection.vendor != 'postgresql':
        return False
    engine = settings.DATABASES['default']['ENGINE']
    return 'sqlite' not in engine


def search_with_pgvector(workspace, query_vector, top_k):
    """
    Пошук найближчих фрагментів через pgvector (cosine distance).

    :return: список dict з content, score, document_name
    """
    try:
        queryset = (
            DocumentChunk.objects.filter(
                workspace=workspace,
                document__status=WorkspaceDocument.Status.READY,
                embedding__isnull=False,
            )
            .annotate(distance=CosineDistance('embedding', query_vector))
            .order_by('distance')
            .select_related('document')[:top_k]
        )
        if uses_pgvector():
            with transaction.atomic():
                with connection.cursor() as cursor:
                    _configure_hnsw_session(cursor, top_k)
                chunks = list(queryset)
        else:
            # Django QuerySets are lazy and execute SQL on iteration.
            chunks = list(queryset)
    except DatabaseError as exc:
        logger.error('pgvector RAG search failed: %s', exc)
        return []

    results = []
    for chunk in chunks:
        try:
            distance = float(chunk.distance)
            score = max(0.0, 1.0 - distance)
            results.append({
                'id': chunk.pk,
                'chunk_index': chunk.chunk_index,
                'content': chunk.content,
                'score': score,
                'document_name': chunk.document.original_filename,
            })
        except (TypeError, ValueError) as exc:
            logger.warning('Skip pgvector chunk %s: %s', chunk.pk, exc)

    return results
