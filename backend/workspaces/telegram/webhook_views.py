"""Webhook-ендпоінт Telegram Bot API для неблокуючої доставки апдейтів у Celery."""
import hashlib
import hmac
import logging

from django.conf import settings
from django.core.cache import cache
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from workspaces.models import TelegramBot

from .tasks import process_telegram_update_task

logger = logging.getLogger(__name__)

WEBHOOK_DEDUP_TTL_SECONDS = 3600


def compute_telegram_webhook_secret(bot: TelegramBot) -> str:
    """Детермінований secret_token для X-Telegram-Bot-Api-Secret-Token (ротується зі зміною токена)."""
    key = str(settings.SECRET_KEY).encode('utf-8')
    payload = f'tgwh:{bot.pk}:{bot.encrypted_token}'.encode('utf-8')
    return hmac.new(key, payload, hashlib.sha256).hexdigest()[:48]


class TelegramWebhookView(APIView):
    """Прийом Telegram webhook-апдейтів із перевіркою X-Telegram-Bot-Api-Secret-Token."""

    permission_classes = (AllowAny,)
    authentication_classes = ()

    def post(self, request, bot_id: int):
        secret_header = (
            request.headers.get('X-Telegram-Bot-Api-Secret-Token')
            or request.META.get('HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN')
            or ''
        ).strip()

        bot = TelegramBot.objects.filter(pk=bot_id, is_active=True).first()
        if not bot or not secret_header:
            return Response(
                {'error': 'Недійсний webhook-токен'},
                status=status.HTTP_403_FORBIDDEN,
            )

        expected = compute_telegram_webhook_secret(bot)
        if not hmac.compare_digest(secret_header, expected):
            logger.warning('Rejected Telegram webhook with invalid secret for bot %s', bot_id)
            return Response(
                {'error': 'Недійсний webhook-токен'},
                status=status.HTTP_403_FORBIDDEN,
            )

        payload = request.data
        if not isinstance(payload, dict):
            return Response(
                {'error': 'Некоректний формат запиту'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        update_id = payload.get('update_id')
        if isinstance(update_id, int):
            dedup_key = f'tg:upd:{bot.id}:{update_id}'
            try:
                if not cache.add(dedup_key, 1, timeout=WEBHOOK_DEDUP_TTL_SECONDS):
                    return Response({'ok': True, 'duplicate': True})
            except Exception as exc:
                logger.warning('Telegram webhook dedup cache unavailable: %s', exc)

        process_telegram_update_task.delay(bot.id, payload)
        return Response({'ok': True})
