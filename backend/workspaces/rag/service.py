"""
Фасад RAG: стабільний публічний API поверх підмодулів ingest / search / fusion.
"""
import re
from pathlib import Path

from django.db.models import Count, Sum

from ..models import WorkspaceDocument
from .format_context import (
    format_rag_context,
    sources_from_chunks,
)
from .fusion import reciprocal_rank_fusion
from .ingest import ingest_workspace_document
from .search_context import (
    search_workspace_context,
    search_workspace_documents,
)
from .text_search import search_with_fulltext

# Re-export для стабільного імпорту з tests / callers.
__all__ = (
    'extract_last_user_message',
    'format_rag_context',
    'ingest_workspace_document',
    'reciprocal_rank_fusion',
    'sanitize_filename',
    'search_with_fulltext',
    'search_workspace_context',
    'search_workspace_documents',
    'sources_from_chunks',
    'workspace_rag_stats',
)


def workspace_rag_stats(workspace):
    """Агрегована статистика RAG для адмінки за один SQL-запит."""
    from django.db.models import Q

    agg = workspace.documents.aggregate(
        documents_total=Count('id'),
        documents_ready=Count('id', filter=Q(status=WorkspaceDocument.Status.READY)),
        documents_processing=Count('id', filter=Q(status=WorkspaceDocument.Status.PROCESSING)),
        documents_failed=Count('id', filter=Q(status=WorkspaceDocument.Status.FAILED)),
        chunks_total=Sum('chunk_count'),
    )
    return {
        'documents_total': agg['documents_total'] or 0,
        'documents_ready': agg['documents_ready'] or 0,
        'documents_processing': agg['documents_processing'] or 0,
        'documents_failed': agg['documents_failed'] or 0,
        'chunks_total': agg['chunks_total'] or 0,
    }


def extract_last_user_message(messages):
    """Отримати текст останнього user-повідомлення з історії чату."""
    if not isinstance(messages, list):
        return None

    for message in reversed(messages):
        if (
            isinstance(message, dict)
            and message.get('role') == 'user'
            and isinstance(message.get('content'), str)
        ):
            text = message['content'].strip()
            if text:
                return text
    return None


def sanitize_filename(filename):
    """Безпечне ім'я файлу без шляхів."""
    name = Path(filename).name if filename else 'document'
    name = re.sub(r'[^\w.\- ]', '_', name, flags=re.UNICODE)
    return name[:200] or 'document'
