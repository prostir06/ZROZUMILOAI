"""API для документів workspace (RAG)."""
import logging
import math
import time
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from config.pagination import OptionalLimitOffsetPagination

from .document_serializers import (
    WorkspaceDocumentSerializer,
    WorkspaceDocumentUploadSerializer,
)
from .models import Workspace, WorkspaceDocument
from .permissions import IsAdminOrCurator, get_manageable_workspace_or_404
from .rag.service import (
    sanitize_filename,
    search_workspace_context,
    workspace_rag_stats,
)
from .rag.tasks import schedule_document_ingest

logger = logging.getLogger(__name__)


def _mark_schedule_failed(document, exc):
    """Позначити документ FAILED, якщо не вдалося поставити ingest у чергу."""
    from .rag.ingest import sanitize_document_error

    document.status = WorkspaceDocument.Status.FAILED
    document.error_message = f'Не вдалося запустити індексацію: {sanitize_document_error(exc)}'[:500]
    try:
        document.save(update_fields=['status', 'error_message', 'updated_at'])
    except Exception as save_exc:
        logger.exception(
            'Failed to persist schedule error for document %s: %s',
            document.pk,
            save_exc,
        )


def _queue_document_ingest(document):
    """
    Поставити документ у чергу Celery/thread.

    :return: True якщо enqueue успішний.
    """
    try:
        schedule_document_ingest(document.pk)
        return True
    except Exception as exc:
        logger.exception('Failed to schedule ingest for %s: %s', document.pk, exc)
        _mark_schedule_failed(document, exc)
        return False


class WorkspaceDocumentListCreateView(APIView):
    """Список або завантаження документів workspace (admin або куратор)."""

    permission_classes = (IsAdminOrCurator,)
    parser_classes = (MultiPartParser, FormParser)

    def get(self, request, workspace_id):
        workspace = self._get_workspace(workspace_id)
        try:
            documents = workspace.documents.all()
            paginator = OptionalLimitOffsetPagination()
            page = paginator.paginate_queryset(documents, request, view=self)
            if page is not None:
                serializer = WorkspaceDocumentSerializer(page, many=True)
                return paginator.get_paginated_response(serializer.data)
            serializer = WorkspaceDocumentSerializer(documents, many=True)
            return Response(serializer.data)
        except Exception as exc:
            logger.exception('List documents failed: %s', exc)
            return Response(
                {'error': 'Не вдалося отримати список документів'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

    def post(self, request, workspace_id):
        workspace = self._get_workspace(workspace_id)
        serializer = WorkspaceDocumentUploadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        uploaded = serializer.validated_data['file']
        document = WorkspaceDocument(
            workspace=workspace,
            original_filename=sanitize_filename(uploaded.name),
            file=uploaded,
            file_size=uploaded.size,
            status=WorkspaceDocument.Status.PROCESSING,
        )
        try:
            document.save()
        except Exception as exc:
            if document.file and document.file.name:
                try:
                    document.file.delete(save=False)
                except OSError as cleanup_exc:
                    logger.warning(
                        'Failed to delete orphan uploaded file %s: %s',
                        document.file.name,
                        cleanup_exc,
                    )
            logger.exception('Document create failed: %s', exc)
            return Response(
                {'error': 'Не вдалося зберегти файл документа'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        _queue_document_ingest(document)
        document.refresh_from_db()
        return Response(
            WorkspaceDocumentSerializer(document).data,
            status=status.HTTP_201_CREATED,
        )

    def _get_workspace(self, workspace_id):
        return get_manageable_workspace_or_404(self.request.user, workspace_id)


class WorkspaceDocumentDeleteView(APIView):
    """Видалити документ workspace (admin або куратор)."""

    permission_classes = (IsAdminOrCurator,)

    def delete(self, request, workspace_id, document_id):
        workspace = get_manageable_workspace_or_404(request.user, workspace_id)
        try:
            document = WorkspaceDocument.objects.get(
                pk=document_id,
                workspace_id=workspace.id,
            )
        except WorkspaceDocument.DoesNotExist:
            return Response(
                {'error': 'Документ не знайдено'},
                status=status.HTTP_404_NOT_FOUND,
            )

        file_field = document.file if document.file else None
        try:
            document.delete()
        except Exception as exc:
            logger.exception('Document delete failed for %s: %s', document_id, exc)
            return Response(
                {'error': 'Не вдалося видалити документ'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        if file_field:
            def _cleanup_storage_file():
                try:
                    file_field.delete(save=False)
                except Exception as exc:
                    logger.warning(
                        'Could not delete storage file for document %s: %s',
                        document_id,
                        exc,
                        exc_info=True,
                    )

            transaction.on_commit(_cleanup_storage_file)

        return Response({'deleted': document_id})


class WorkspaceDocumentRetryView(APIView):
    """
    Повторна індексація failed документа.

    Статус стає PROCESSING одразу; фактичний ingest виконує Celery/worker.
    """

    permission_classes = (IsAdminOrCurator,)

    def post(self, request, workspace_id, document_id):
        workspace = get_manageable_workspace_or_404(request.user, workspace_id)
        try:
            document = WorkspaceDocument.objects.get(
                pk=document_id,
                workspace_id=workspace.id,
            )
        except WorkspaceDocument.DoesNotExist:
            return Response(
                {'error': 'Документ не знайдено'},
                status=status.HTTP_404_NOT_FOUND,
            )

        stale_cutoff = timezone.now() - timedelta(minutes=15)
        try:
            updated = (
                WorkspaceDocument.objects.filter(
                    pk=document.pk,
                    workspace_id=workspace.id,
                )
                .filter(
                    ~Q(status=WorkspaceDocument.Status.PROCESSING)
                    | Q(updated_at__lt=stale_cutoff),
                )
                .update(
                    status=WorkspaceDocument.Status.PROCESSING,
                    error_message='',
                    updated_at=timezone.now(),
                )
            )
        except Exception as exc:
            logger.exception('Retry status update failed for %s: %s', document_id, exc)
            return Response(
                {'error': 'Не вдалося оновити статус документа'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        if updated == 0:
            return Response(
                {'error': 'Документ вже обробляється'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        _queue_document_ingest(document)
        document.refresh_from_db()
        return Response(WorkspaceDocumentSerializer(document).data)


class WorkspaceRagStatsView(APIView):
    """Статистика RAG + масовий reindex failed документів."""

    permission_classes = (IsAdminOrCurator,)

    def get(self, request, workspace_id):
        workspace = get_manageable_workspace_or_404(request.user, workspace_id)
        try:
            return Response(workspace_rag_stats(workspace))
        except Exception as exc:
            logger.exception('RAG stats failed for workspace %s: %s', workspace_id, exc)
            return Response(
                {'error': 'Не вдалося отримати статистику RAG'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

    def post(self, request, workspace_id):
        """Поставити всі failed документи у чергу повторно (batch claim + enqueue)."""
        workspace = get_manageable_workspace_or_404(request.user, workspace_id)
        now = timezone.now()

        with transaction.atomic():
            failed_ids = list(
                workspace.documents.select_for_update(skip_locked=True)
                .filter(status=WorkspaceDocument.Status.FAILED)
                .values_list('pk', flat=True),
            )
            if failed_ids:
                workspace.documents.filter(pk__in=failed_ids).update(
                    status=WorkspaceDocument.Status.PROCESSING,
                    error_message='',
                    updated_at=now,
                )

        docs_by_id = workspace.documents.in_bulk(failed_ids) if failed_ids else {}
        queued = []
        for document_id in failed_ids:
            document = docs_by_id.get(document_id)
            if document is not None and _queue_document_ingest(document):
                queued.append(document.pk)

        try:
            stats = workspace_rag_stats(workspace)
        except Exception as exc:
            logger.exception('RAG stats after reindex failed: %s', exc)
            stats = {}

        return Response({
            'queued': queued,
            'count': len(queued),
            'stats': stats,
        })


def _safe_score(raw_score):
    """Нормалізує score у скінченний float (4 знаки) або 0.0."""
    if raw_score is None or isinstance(raw_score, bool):
        return 0.0
    try:
        value = float(raw_score)
    except (TypeError, ValueError):
        return 0.0
    if not math.isfinite(value):
        return 0.0
    return round(value, 4)


class WorkspaceRagSearchView(APIView):
    """Тестовий RAG-пошук по базі знань workspace без запуску LLM."""

    permission_classes = (IsAdminOrCurator,)
    throttle_scope = 'rag_search'

    def get_throttles(self):
        from accounts.throttling import ClientIPScopedRateThrottle

        return [ClientIPScopedRateThrottle()]

    def post(self, request, workspace_id):
        workspace = get_manageable_workspace_or_404(request.user, workspace_id)
        payload = request.data if isinstance(request.data, dict) else {}

        raw_query = payload.get('query')
        query = raw_query.strip() if isinstance(raw_query, str) else ''
        if not query or len(query) > 1000:
            return Response(
                {'error': 'Введіть тестовий запит (до 1000 символів)'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        raw_top_k = payload.get('top_k')
        if raw_top_k is None or raw_top_k == '':
            top_k = int(settings.RAG_TOP_K)
        elif isinstance(raw_top_k, (bool, float)):
            return Response(
                {'error': 'top_k має бути цілим числом від 1 до 20'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        else:
            try:
                top_k = int(raw_top_k)
            except (TypeError, ValueError):
                return Response(
                    {'error': 'top_k має бути цілим числом від 1 до 20'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        top_k = max(1, min(top_k, 20))

        try:
            started = time.perf_counter()
            raw_results = search_workspace_context(
                workspace,
                query,
                top_k=top_k,
            ) or []
            elapsed_ms = int(round((time.perf_counter() - started) * 1000))
        except Exception as exc:
            logger.exception(
                'RAG playground search failed for workspace %s: %s',
                workspace_id,
                exc,
            )
            return Response(
                {'error': 'Не вдалося виконати тестовий пошук RAG'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        results = [
            {
                'document_name': (
                    item.get('document_name') or item.get('source') or 'Джерело'
                ),
                'chunk_index': item.get('chunk_index'),
                'score': _safe_score(item.get('score')),
                'content': item.get('content') or '',
            }
            for item in raw_results
            if isinstance(item, dict)
        ]

        return Response({
            'query': query,
            'top_k': top_k,
            'search_source': workspace.search_source or Workspace.SearchSource.INTERNAL,
            'elapsed_ms': elapsed_ms,
            'results': results,
        })
