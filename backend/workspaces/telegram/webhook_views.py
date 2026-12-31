"""Webhook-ендпоінт Telegram Bot API для неблокуючої доставки апдейтів у Celery."""
import hashlib
import hmac
import logging

from django.conf import settings
from django.core.cache import cache
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from config.middleware import get_request_id
from workspaces.models import TelegramBot

from .tasks import process_telegram_update_task

logger = logging.getLogger(__name__)

WEBHOOK_DEDUP_TTL_SECONDS = 86400
MAX_WEBHOOK_BODY_BYTES = 128 * 1024


def compute_telegram_webhook_secret(bot: TelegramBot) -> str:
    """Детермінований secret_token для X-Telegram-Bot-Api-Secret-Token (ротується зі зміною токена)."""
    key = str(settings.SECRET_KEY).encode('utf-8')
    payload = f'tgwh:{bot.pk}:{bot.encrypted_token}'.encode('utf-8')
    return hmac.new(key, payload, hashlib.sha256).hexdigest()[:48]


class TelegramWebhookView(APIView):
    """Прийом Telegram webhook-апдейтів із перевіркою X-Telegram-Bot-Api-Secret-Token."""

    permission_classes = (AllowAny,)
    authentication_classes = ()
    throttle_classes = (ScopedRateThrottle,)
    throttle_scope = 'telegram_webhook'

    def post(self, request, bot_id: int):
        secret_header = (
            request.headers.get('X-Telegram-Bot-Api-Secret-Token')
            or request.META.get('HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN')
            or ''
        ).strip()
        if not secret_header or len(secret_header) > 256:
            return Response(
                {'error': 'Недійсний webhook-токен'},
                status=status.HTTP_403_FORBIDDEN,
            )

        if len(request.body or b'') > MAX_WEBHOOK_BODY_BYTES:
            return Response(
                {'error': 'Запит занадто великий'},
                status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            )

        bot = TelegramBot.objects.filter(
            pk=bot_id,
            is_active=True,
            delivery_mode=TelegramBot.DeliveryMode.WEBHOOK,
        ).first()
        if not bot:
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

        dedup_key = None
        update_id = payload.get('update_id')
        if isinstance(update_id, int) and not isinstance(update_id, bool):
            dedup_key = f'tg:upd:{bot.id}:{update_id}'
            try:
                if not cache.add(dedup_key, 1, timeout=WEBHOOK_DEDUP_TTL_SECONDS):
                    return Response({'ok': True, 'duplicate': True})
            except Exception as exc:
                logger.warning('Telegram webhook dedup cache unavailable: %s', exc)
                dedup_key = None

        request_id = get_request_id()
        if not request_id or request_id == '-':
            request_id = f'tg-{bot.id}-{update_id if isinstance(update_id, int) else "evt"}'

        try:
            process_telegram_update_task.apply_async(
                args=(bot.id, payload),
                kwargs={'request_id': request_id},
                argsrepr=f'({bot.id}, <telegram_update:{update_id}>)',
                retry=True,
                retry_policy={'max_retries': 1, 'interval_start': 0.2, 'interval_max': 0.5},
            )
        except Exception as exc:
            logger.error('Failed to enqueue Telegram webhook update for bot %s: %s', bot.id, exc)
            if dedup_key:
                try:
                    cache.delete(dedup_key)
                except Exception as del_exc:
                    logger.warning('Failed to rollback Telegram dedup key %s: %s', dedup_key, del_exc)
            return Response(
                {'error': 'Черга обробки тимчасово недоступна'},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        return Response({'ok': True})
