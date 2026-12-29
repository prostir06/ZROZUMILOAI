"""Celery-задача для асинхронної обробки вхідних Telegram-апдейтів."""
import logging
import threading

from celery import shared_task
from django.db import OperationalError

from config.http_utils import release_idle_db_connection
from config.middleware import set_request_id
from workspaces.models import TelegramBot
from workspaces.telegram.client import TelegramClient
from workspaces.telegram.handlers import handle_telegram_update

logger = logging.getLogger(__name__)

_WORKER_TG_CLIENT_LOCK = threading.Lock()
_WORKER_TG_CLIENT: TelegramClient | None = None


def _get_worker_telegram_client() -> TelegramClient:
    """Повернути спільний TelegramClient для Celery-воркера, щоб не перевідкривати TLS-сесію."""
    global _WORKER_TG_CLIENT
    if _WORKER_TG_CLIENT is None:
        with _WORKER_TG_CLIENT_LOCK:
            if _WORKER_TG_CLIENT is None:
                _WORKER_TG_CLIENT = TelegramClient()
    return _WORKER_TG_CLIENT


@shared_task(
    autoretry_for=(OperationalError,),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=2,
    soft_time_limit=180,
    time_limit=210,
)
def process_telegram_update_task(
    bot_id: int,
    update: dict,
    request_id: str | None = None,
) -> str:
    """Обробити Telegram update у Celery worker без блокування HTTP/polling потоку."""
    effective_rid = request_id or f'tg-{bot_id}-{update.get("update_id", "evt") if isinstance(update, dict) else "evt"}'
    set_request_id(effective_rid)
    release_idle_db_connection()
    try:
        bot = TelegramBot.objects.select_related('workspace').filter(
            id=bot_id,
            is_active=True,
        ).first()
        if bot is None:
            logger.info('Skipping webhook update for inactive or missing bot %s', bot_id)
            return 'skipped'
        handle_telegram_update(bot, update, client=_get_worker_telegram_client())
        return 'ok'
    finally:
        set_request_id('-')
        release_idle_db_connection()
