"""Fallback RAG-пошук через Python (SQLite / без pgvector)."""
import heapq
import logging

from django.db import DatabaseError

from ..models import DocumentChunk, WorkspaceDocument
from .similarity import cosine_similarity

logger = logging.getLogger(__name__)


def search_with_python(workspace, query_vector, top_k):
    """
    Лінійний пошук косинусної схожості в Python з обмеженою мін-купою O(top_k).

    :return: список dict з content, score, document_name
    """
    top_k = max(1, int(top_k or 4))
    heap = []
    try:
        chunks = (
            DocumentChunk.objects.filter(
                workspace=workspace,
                document__status=WorkspaceDocument.Status.READY,
            )
            .select_related('document')
            .only(
                'id',
                'chunk_index',
                'content',
                'embedding',
                'document__id',
                'document__original_filename',
            )
        )

        for chunk in chunks.iterator(chunk_size=500):
            embedding = chunk.embedding
            if embedding is None or isinstance(embedding, str):
                continue

            try:
                score = cosine_similarity(query_vector, embedding)
            except Exception as exc:
                logger.warning('Skip chunk %s: %s', chunk.pk, exc)
                continue

            if score <= 0:
                continue

            if len(heap) < top_k or score > heap[0][0]:
                item = (
                    score,
                    chunk.pk,
                    {
                        'id': chunk.pk,
                        'chunk_index': chunk.chunk_index,
                        'content': chunk.content,
                        'score': score,
                        'document_name': chunk.document.original_filename,
                    },
                )
                if len(heap) < top_k:
                    heapq.heappush(heap, item)
                else:
                    heapq.heapreplace(heap, item)
    except DatabaseError as exc:
        logger.error('Python RAG search query failed: %s', exc)
        return []

    return [entry[2] for entry in sorted(heap, key=lambda x: x[0], reverse=True)]
