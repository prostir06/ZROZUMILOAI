"""Fallback RAG-пошук через Python (SQLite / без pgvector)."""
import logging

from django.db import DatabaseError

from ..models import DocumentChunk, WorkspaceDocument
from .similarity import cosine_similarity

logger = logging.getLogger(__name__)


def search_with_python(workspace, query_vector, top_k):
    """
    Лінійний пошук косинусної схожості в Python.

    :return: список dict з content, score, document_name
    """
    scored = []
    try:
        chunks = DocumentChunk.objects.filter(
            workspace=workspace,
            document__status=WorkspaceDocument.Status.READY,
        ).select_related('document')
        # Django QuerySets are lazy and execute SQL on exists()/iteration.
        if not chunks.exists():
            return []

        for chunk in chunks.iterator():
            embedding = chunk.embedding
            if embedding is None or isinstance(embedding, str):
                continue

            try:
                score = cosine_similarity(query_vector, embedding)
            except Exception as exc:
                logger.warning('Skip chunk %s: %s', chunk.pk, exc)
                continue

            if score > 0:
                scored.append({
                    'id': chunk.pk,
                    'chunk_index': chunk.chunk_index,
                    'content': chunk.content,
                    'score': score,
                    'document_name': chunk.document.original_filename,
                })
    except DatabaseError as exc:
        logger.error('Python RAG search query failed: %s', exc)
        return []

    scored.sort(key=lambda item: item['score'], reverse=True)
    return scored[:top_k]
