"""
Фонова індексація документів workspace через Celery.

Якщо Redis/Celery недоступні (локальна розробка), fallback на daemon-thread
після transaction.on_commit — щоб upload API не блокувався.
"""
import logging
import os
import threading
from concurrent.futures import ThreadPoolExecutor

import requests
from celery import shared_task
from django.conf import settings
from django.db import close_old_connections, connections, transaction

from llm.admission import AdmissionUnavailable, OllamaBusy

logger = logging.getLogger(__name__)

_TRANSIENT_INGEST_ERRORS = (
    ConnectionError,
    OSError,
    TimeoutError,
    OllamaBusy,
    AdmissionUnavailable,
)


def _is_permanent_http_error(exc):
    """True для HTTP 4xx (напр. 404 модель не знайдена), які не варто ретраїти."""
    if not isinstance(exc, requests.HTTPError):
        return False
    resp = getattr(exc, 'response', None)
    status_code = getattr(resp, 'status_code', None)
    return status_code is not None and 400 <= status_code < 500


def _mark_document_failed(document, exc):
    """Позначити документ як FAILED та очистити його старі чанки."""
    from workspaces.rag.ingest import mark_document_failed_atomic

    mark_document_failed_atomic(document, exc)


def ingest_document_by_id(document_id, request_id='-', *, reraise_transient=False):
    """
    Завантажити документ з БД і виконати RAG ingest.

    Безпечно викликати з Celery worker або фонового потоку.
    """
    from config.middleware import set_request_id

    set_request_id(request_id)
    close_old_connections()
    try:
        from workspaces.models import WorkspaceDocument
        from workspaces.rag.service import ingest_workspace_document

        try:
            document = WorkspaceDocument.objects.select_related('workspace').get(
                pk=document_id,
            )
        except WorkspaceDocument.DoesNotExist:
            logger.error('Document %s not found for background ingest', document_id)
            return {'ok': False, 'error': 'not_found'}

        try:
            if reraise_transient:
                ingest_workspace_document(document, mark_failed_on_error=False)
            else:
                ingest_workspace_document(document)
            return {'ok': True, 'document_id': document_id}
        except _TRANSIENT_INGEST_ERRORS as exc:
            if reraise_transient and not _is_permanent_http_error(exc):
                logger.warning(
                    'Transient ingest error for document %s, scheduling retry: %s',
                    document_id,
                    exc,
                )
                raise
            if reraise_transient:
                _mark_document_failed(document, exc)
            logger.error(
                'Background ingest failed for document %s: %s',
                document_id,
                exc,
            )
            return {'ok': False, 'error': str(exc)[:500]}
        except Exception as exc:
            if reraise_transient:
                _mark_document_failed(document, exc)
            logger.error(
                'Background ingest failed for document %s: %s',
                document_id,
                exc,
            )
            return {'ok': False, 'error': str(exc)[:500]}
    finally:
        set_request_id('-')
        close_old_connections()


@shared_task(
    bind=True,
    name='workspaces.ingest_document',
    max_retries=3,
    default_retry_delay=30,
    autoretry_for=_TRANSIENT_INGEST_ERRORS,
    retry_backoff=True,
    retry_jitter=True,
    soft_time_limit=600,
    time_limit=660,
    acks_late=True,
)
def ingest_document_task(self, document_id, request_id='-'):
    """Celery task: індексація документа з автоматичним retry мережевих збоїв."""
    max_retries = getattr(self, 'max_retries', 0) or 0
    retries = getattr(self.request, 'retries', 0) or 0
    result = ingest_document_by_id(
        document_id,
        request_id=request_id,
        reraise_transient=retries < max_retries,
    )
    if result.get('ok'):
        return result
    # Бізнес-помилки ingest (bad file тощо) не ретраїмо — статус уже FAILED.
    return result


def _enqueue_celery(document_id):
    """Спробувати поставити задачу в Celery; False якщо брокер недоступний."""
    from config.middleware import get_request_id

    request_id = get_request_id()
    # Eager mode блокує HTTP — краще daemon thread у dev без Redis.
    if getattr(settings, 'CELERY_TASK_ALWAYS_EAGER', False):
        _enqueue_thread(document_id, request_id=request_id)
        return True
    try:
        ingest_document_task.delay(document_id, request_id=request_id)
        return True
    except Exception as exc:
        logger.warning(
            'Celery enqueue failed for document %s: %s',
            document_id,
            exc,
        )
        return False


_FALLBACK_POOL_LOCK = threading.Lock()
_FALLBACK_INGEST_POOL = None
_FALLBACK_POOL_PID = None


def _get_fallback_ingest_pool():
    """Лінивий fork-безпечний пул потоків для fallback-індексації без Celery."""
    global _FALLBACK_INGEST_POOL, _FALLBACK_POOL_PID
    pid = os.getpid()
    if _FALLBACK_INGEST_POOL is None or _FALLBACK_POOL_PID != pid:
        with _FALLBACK_POOL_LOCK:
            if _FALLBACK_INGEST_POOL is None or _FALLBACK_POOL_PID != pid:
                _FALLBACK_INGEST_POOL = ThreadPoolExecutor(
                    max_workers=2,
                    thread_name_prefix='ingest-doc',
                )
                _FALLBACK_POOL_PID = pid
    return _FALLBACK_INGEST_POOL


def _run_fallback_ingest(document_id, request_id):
    try:
        return ingest_document_by_id(document_id, request_id)
    finally:
        # Потік пулу живе довго — гарантовано повертаємо DB-сокет після задачі.
        connections.close_all()


def _enqueue_thread(document_id, request_id='-'):
    """Fallback: обмежений пул фонових потоків (викликати вже після commit)."""
    try:
        _get_fallback_ingest_pool().submit(_run_fallback_ingest, document_id, request_id)
    except Exception as exc:
        logger.exception(
            'Thread pool submit failed for document %s: %s; running sync',
            document_id,
            exc,
        )
        ingest_document_by_id(document_id, request_id=request_id)


def schedule_document_ingest(document_id):
    """
    Запланувати ingest після успішного commit поточного запиту.

    Порядок: Celery → thread fallback.
    """
    def _start():
        if not _enqueue_celery(document_id):
            _enqueue_thread(document_id)

    try:
        transaction.on_commit(_start)
    except Exception as exc:
        logger.exception(
            'on_commit failed for %s, enqueue immediately: %s',
            document_id,
            exc,
        )
        # Ніколи не блокувати HTTP sync-ingest — лише Celery/thread.
        if not _enqueue_celery(document_id):
            _enqueue_thread(document_id)
