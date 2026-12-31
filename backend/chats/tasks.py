"""Celery-задачі для retention чат-логів/сесій та асинхронного AI-аналізу таблиці Chats Info."""
import logging
from datetime import timedelta

import requests
from celery import shared_task
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import OperationalError, transaction
from django.utils import timezone

from chats.models import WorkspaceChatLog
from config.http_utils import release_idle_db_connection
from config.middleware import get_request_id, set_request_id
from llm.admission import (
    OLLAMA_BUSY_CODE,
    OLLAMA_BUSY_MESSAGE,
    AdmissionUnavailable,
    OllamaBusy,
    acquire_ollama_slot,
    release_ollama_slot,
)
from llm.base import LLMProviderError
from llm.factory import resolve_provider
from llm.ollama_provider import OllamaProvider
from workspaces.models import TelegramChatSession, Workspace
from workspaces.permissions import get_manageable_workspaces

from .table_analysis import analyze_chat_table, build_table_digest, pick_chat_model

logger = logging.getLogger(__name__)
User = get_user_model()

RETENTION_BATCH_SIZE = 2000
MAX_RETENTION_DAYS = 36500

CHAT_ANALYSIS_TASK_PREFIX = 'chat_analysis_task:'
CHAT_ANALYSIS_TASK_TTL = 1800


def _analysis_task_key(task_id: str) -> str:
    return f'{CHAT_ANALYSIS_TASK_PREFIX}{task_id}'


def _set_task_state(task_id: str | None, state: dict) -> None:
    if task_id:
        cache.set(_analysis_task_key(task_id), state, timeout=CHAT_ANALYSIS_TASK_TTL)


def apply_chat_log_retention(
    retention_days=None,
    mode=None,
    now=None,
    batch_size=RETENTION_BATCH_SIZE,
) -> dict:
    """
    Застосувати політику зберігання WorkspaceChatLog батчами.

    - retention_days <= 0 → вимкнено (нічого не змінює).
    - mode == 'delete' → видаляє записи старіші за cutoff.
    - mode == 'anonymize' (за замовчуванням) → скидає user=None і sent_by='anonymized'.
    """
    raw_days = (
        getattr(settings, 'CHAT_LOG_RETENTION_DAYS', 0)
        if retention_days is None
        else retention_days
    )
    if isinstance(raw_days, bool):
        days = 0
    else:
        try:
            days = min(int(raw_days), MAX_RETENTION_DAYS)
        except (TypeError, ValueError):
            days = 0

    raw_mode = (
        str(mode or getattr(settings, 'CHAT_LOG_RETENTION_MODE', 'anonymize'))
        .strip()
        .lower()
    )
    if raw_mode in ('anonymize', 'delete'):
        effective_mode = raw_mode
    else:
        logger.warning('Invalid CHAT_LOG_RETENTION_MODE=%r; falling back to anonymize', raw_mode)
        effective_mode = 'anonymize'

    if days <= 0:
        return {'status': 'disabled', 'mode': effective_mode, 'affected': 0}

    cutoff = (now or timezone.now()) - timedelta(days=days)
    effective_batch = max(1, int(batch_size or RETENTION_BATCH_SIZE))
    affected = 0

    while True:
        if effective_mode == 'delete':
            batch_ids = list(
                WorkspaceChatLog.objects.filter(created_at__lt=cutoff)
                .order_by('id')
                .values_list('id', flat=True)[:effective_batch],
            )
        else:
            batch_ids = list(
                WorkspaceChatLog.objects.filter(created_at__lt=cutoff)
                .exclude(user__isnull=True, sent_by='anonymized')
                .order_by('id')
                .values_list('id', flat=True)[:effective_batch],
            )

        if not batch_ids:
            break

        with transaction.atomic():
            if effective_mode == 'delete':
                deleted, _ = WorkspaceChatLog.objects.filter(id__in=batch_ids).delete()
                affected += deleted
            else:
                affected += WorkspaceChatLog.objects.filter(id__in=batch_ids).update(
                    user=None,
                    sent_by='anonymized',
                )

    logger.info(
        'Chat log retention completed: mode=%s retention_days=%s affected=%s',
        effective_mode,
        days,
        affected,
    )
    return {'status': 'ok', 'mode': effective_mode, 'affected': affected}


def apply_telegram_session_retention(
    retention_days=None,
    now=None,
    batch_size=RETENTION_BATCH_SIZE,
) -> dict:
    """Видалити застарілі TelegramChatSession батчами (0 = вимкнено)."""
    raw_days = (
        getattr(settings, 'TELEGRAM_SESSION_RETENTION_DAYS', 0)
        if retention_days is None
        else retention_days
    )
    if isinstance(raw_days, bool):
        days = 0
    else:
        try:
            days = min(int(raw_days), MAX_RETENTION_DAYS)
        except (TypeError, ValueError):
            days = 0

    if days <= 0:
        return {'status': 'disabled', 'affected': 0}

    cutoff = (now or timezone.now()) - timedelta(days=days)
    effective_batch = max(1, int(batch_size or RETENTION_BATCH_SIZE))
    affected = 0

    while True:
        batch_ids = list(
            TelegramChatSession.objects.filter(updated_at__lt=cutoff)
            .order_by('id')
            .values_list('id', flat=True)[:effective_batch],
        )
        if not batch_ids:
            break
        with transaction.atomic():
            deleted, _ = TelegramChatSession.objects.filter(
                id__in=batch_ids,
                updated_at__lt=cutoff,
            ).delete()
            affected += deleted

    logger.info(
        'Telegram session retention completed: retention_days=%s affected=%s',
        days,
        affected,
    )
    return {'status': 'ok', 'affected': affected}


@shared_task(
    autoretry_for=(OperationalError,),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=3,
    soft_time_limit=120,
    time_limit=150,
)
def cleanup_expired_chat_logs():
    """Періодична задача Celery Beat для очищення застарілих чат-логів і Telegram-сесій."""
    release_idle_db_connection()
    try:
        chat_res = apply_chat_log_retention()
        tg_res = apply_telegram_session_retention()
        return {**chat_res, 'telegram_sessions': tg_res}
    finally:
        release_idle_db_connection()


def run_chat_table_analysis(params: dict, user) -> tuple[dict | None, str, str]:
    """
    Виконати AI-аналіз таблиці чатів.

    Повертає `(result, error_message, error_code)`.
    """
    from .log_views import filtered_chat_logs

    logs = filtered_chat_logs(params, user=user)
    if logs.count() == 0:
        return analyze_chat_table(logs, provider=None, model=''), '', ''

    target_workspace = None
    raw_ws_id = params.get('workspace_id') or params.get('workspace')
    if raw_ws_id not in (None, ''):
        try:
            target_workspace = get_manageable_workspaces(user).filter(
                pk=int(raw_ws_id),
            ).first()
        except (TypeError, ValueError):
            target_workspace = None

    release_idle_db_connection()
    use_openai_compat = (
        target_workspace is not None
        and target_workspace.llm_provider == Workspace.LLMProvider.OPENAI_COMPAT
    )
    try:
        provider = resolve_provider(target_workspace) if use_openai_compat else OllamaProvider()
        listed = provider.list_models().get('models', [])
    except (LLMProviderError, requests.RequestException, ValueError) as exc:
        logger.warning('LLM models unavailable for table analysis: %s', exc, exc_info=True)
        return (
            None,
            'LLM-сервер недоступний' if use_openai_compat else 'Ollama недоступний',
            '',
        )

    model = pick_chat_model(listed)
    if not model:
        return (
            None,
            'Немає доступної чат-моделі' if use_openai_compat else 'Немає локальної чат-моделі',
            '',
        )

    if use_openai_compat:
        try:
            return analyze_chat_table(logs, provider, model), '', ''
        except (LLMProviderError, requests.RequestException) as exc:
            logger.warning('Chat table analysis failed: %s', exc, exc_info=True)
            return None, 'Не вдалося проаналізувати таблицю', ''

    digest = build_table_digest(logs)
    release_idle_db_connection()
    token = None
    try:
        token = acquire_ollama_slot()
        return analyze_chat_table(logs, provider, model, digest=digest), '', ''
    except OllamaBusy:
        return None, OLLAMA_BUSY_MESSAGE, OLLAMA_BUSY_CODE
    except AdmissionUnavailable as exc:
        logger.error('Admission unavailable during table analysis: %s', exc, exc_info=True)
        return None, 'Сервіс тимчасово недоступний. Спробуйте пізніше.', ''
    except (LLMProviderError, requests.RequestException) as exc:
        logger.warning('Chat table analysis failed: %s', exc, exc_info=True)
        return None, 'Не вдалося проаналізувати таблицю', ''
    finally:
        release_ollama_slot(token)


@shared_task(
    bind=True,
    soft_time_limit=300,
    time_limit=330,
)
def analyze_chat_table_task(self, params: dict, user_id: int, request_id: str = '-') -> dict | None:
    """Celery-задача для фонового аналізу таблиці Chats Info."""
    release_idle_db_connection()
    prev_request_id = get_request_id()
    set_request_id(request_id or '-')
    task_id = self.request.id
    try:
        user = User.objects.filter(pk=user_id, is_active=True).first()
        if user is None:
            logger.warning('Chat table analysis task %s aborted: active user %s not found', task_id, user_id)
            _set_task_state(
                task_id,
                {
                    'status': 'failed',
                    'user_id': user_id,
                    'result': None,
                    'error': 'Користувача не знайдено',
                    'code': '',
                },
            )
            return None

        result, error_msg, error_code = run_chat_table_analysis(params, user)
        if error_msg:
            _set_task_state(
                task_id,
                {
                    'status': 'failed',
                    'user_id': user_id,
                    'result': None,
                    'error': error_msg,
                    'code': error_code,
                },
            )
            return None

        _set_task_state(
            task_id,
            {
                'status': 'completed',
                'user_id': user_id,
                'result': result,
                'error': '',
                'code': '',
            },
        )
        return result
    except Exception as exc:
        logger.exception('Unexpected error in analyze_chat_table_task %s: %s', task_id, exc)
        _set_task_state(
            task_id,
            {
                'status': 'failed',
                'user_id': user_id,
                'result': None,
                'error': 'Не вдалося проаналізувати таблицю',
                'code': '',
            },
        )
        return None
    finally:
        set_request_id(prev_request_id)
        release_idle_db_connection()
