"""Celery-задача для асинхронної обробки вхідних Telegram-апдейтів."""
import logging

from celery import shared_task
from django.db import OperationalError

from config.http_utils import release_idle_db_connection
from workspaces.models import TelegramBot
from workspaces.telegram.handlers import handle_telegram_update

logger = logging.getLogger(__name__)


@shared_task(
    autoretry_for=(OperationalError,),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=2,
    soft_time_limit=180,
    time_limit=210,
)
def process_telegram_update_task(bot_id: int, update: dict) -> str:
    """Обробити Telegram update у Celery worker без блокування HTTP/polling потоку."""
    release_idle_db_connection()
    try:
        bot = TelegramBot.objects.select_related('workspace').filter(
            id=bot_id,
            is_active=True,
        ).first()
        if bot is None:
            logger.info('Skipping webhook update for inactive or missing bot %s', bot_id)
            return 'skipped'
        handle_telegram_update(bot, update)
        return 'ok'
    finally:
        release_idle_db_connection()
