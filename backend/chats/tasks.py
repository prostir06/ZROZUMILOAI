"""Celery-задачі для очищення або анонімізації застарілих чат-логів (GDPR / retention)."""
import logging
from datetime import timedelta

from celery import shared_task
from django.conf import settings
from django.db import OperationalError, transaction
from django.utils import timezone

from chats.models import WorkspaceChatLog

logger = logging.getLogger(__name__)


def apply_chat_log_retention(retention_days=None, mode=None, now=None) -> dict:
    """
    Застосувати політику зберігання WorkspaceChatLog.

    - retention_days <= 0 → вимкнено (нічого не змінює).
    - mode == 'delete' → видаляє записи старіші за cutoff.
    - mode == 'anonymize' (за замовчуванням) → скидає user=None і sent_by='anonymized'.
    """
    days = (
        int(getattr(settings, 'CHAT_LOG_RETENTION_DAYS', 0))
        if retention_days is None
        else int(retention_days)
    )
    effective_mode = (
        str(mode or getattr(settings, 'CHAT_LOG_RETENTION_MODE', 'anonymize'))
        .strip()
        .lower()
    )
    if effective_mode not in ('anonymize', 'delete'):
        effective_mode = 'anonymize'

    if days <= 0:
        return {'status': 'disabled', 'mode': effective_mode, 'affected': 0}

    cutoff = (now or timezone.now()) - timedelta(days=days)
    with transaction.atomic():
        if effective_mode == 'delete':
            affected, _ = WorkspaceChatLog.objects.filter(
                created_at__lt=cutoff,
            ).delete()
        else:
            affected = (
                WorkspaceChatLog.objects.filter(created_at__lt=cutoff)
                .exclude(user__isnull=True, sent_by='anonymized')
                .update(user=None, sent_by='anonymized')
            )

    logger.info(
        'Chat log retention completed: mode=%s retention_days=%s affected=%s',
        effective_mode,
        days,
        affected,
    )
    return {'status': 'ok', 'mode': effective_mode, 'affected': affected}


@shared_task(
    autoretry_for=(OperationalError,),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=3,
    soft_time_limit=120,
    time_limit=150,
)
def cleanup_expired_chat_logs():
    """Періодична задача Celery Beat для виконання політики зберігання чат-логів."""
    return apply_chat_log_retention()
