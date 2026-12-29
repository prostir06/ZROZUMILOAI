"""Celery-задачі для очищення або анонімізації застарілих чат-логів (GDPR / retention)."""
import logging
from datetime import timedelta

from celery import shared_task
from django.conf import settings
from django.db import OperationalError, transaction
from django.utils import timezone

from chats.models import WorkspaceChatLog
from config.http_utils import release_idle_db_connection
from workspaces.models import TelegramChatSession

logger = logging.getLogger(__name__)

RETENTION_BATCH_SIZE = 2000
MAX_RETENTION_DAYS = 36500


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
