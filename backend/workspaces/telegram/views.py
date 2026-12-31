"""Views for Telegram bot management."""
import logging
from urllib.parse import urlparse

from django.conf import settings
from django.db import DatabaseError
from django.http.request import validate_host
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAdminUser, IsAuthenticated
from rest_framework.response import Response

from config.http_utils import release_idle_db_connection
from config.pagination import OptionalLimitOffsetPagination
from workspaces.models import TelegramBot
from workspaces.telegram.client import TelegramClient, redact_telegram_token
from workspaces.telegram.serializers import TelegramBotSerializer
from workspaces.telegram.webhook_views import compute_telegram_webhook_secret

logger = logging.getLogger(__name__)


class TelegramBotViewSet(viewsets.ModelViewSet):
    queryset = TelegramBot.objects.select_related('workspace').all()
    serializer_class = TelegramBotSerializer
    permission_classes = [IsAuthenticated, IsAdminUser]
    pagination_class = OptionalLimitOffsetPagination

    @action(detail=True, methods=['post'])
    def verify(self, request, pk=None):
        bot = self.get_object()
        token = bot.get_token()
        if not token:
            return Response(
                {'error': 'Токен відсутній'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        release_idle_db_connection()
        try:
            with TelegramClient() as client:
                res = client.get_me(token)
        except Exception as exc:
            logger.warning(
                'Unexpected error verifying bot %s: %s',
                bot.id,
                redact_telegram_token(str(exc), token),
            )
            res = {'ok': False, 'description': 'Помилка мережі Telegram'}

        if isinstance(res, dict) and res.get('ok') and isinstance(res.get('result'), dict):
            bot.bot_username = res['result'].get('username') or ''
            bot.last_error = ''
            try:
                bot.save(update_fields=['bot_username', 'last_error', 'updated_at'])
            except DatabaseError as exc:
                logger.exception('Failed to save verified bot %s: %s', bot.id, exc)
                return Response(
                    {'error': 'Не вдалося зберегти статус бота'},
                    status=status.HTTP_500_INTERNAL_SERVER_ERROR,
                )
            return Response(self.get_serializer(bot).data)

        if isinstance(res, dict) and res.get('ok'):
            error_msg = 'Некоректна відповідь Telegram API'
        else:
            error_msg = (
                (res.get('description') if isinstance(res, dict) else None)
                or 'Невалідний токен або помилка мережі Telegram'
            )

        bot.last_error = error_msg
        try:
            bot.save(update_fields=['last_error', 'updated_at'])
        except DatabaseError as exc:
            logger.exception('Failed to save bot %s verification error: %s', bot.id, exc)
            return Response(
                {'error': 'Не вдалося зберегти статус бота'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
        return Response({'error': error_msg}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=['post'], url_path='set-webhook')
    def set_webhook(self, request, pk=None):
        bot = self.get_object()
        token = bot.get_token()
        if not token:
            return Response(
                {'error': 'Токен відсутній'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        raw_base = (
            request.data.get('public_base_url')
            if isinstance(request.data, dict)
            else None
        ) or request.build_absolute_uri('/')
        cleaned_base = str(raw_base).strip()
        if any(ch.isspace() or ord(ch) < 32 for ch in cleaned_base):
            return Response(
                {'error': 'Некоректний формат URL для Telegram Webhook'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        parsed = urlparse(cleaned_base)
        if (
            parsed.scheme != 'https'
            or not parsed.netloc
            or parsed.username is not None
            or parsed.password is not None
            or '@' in parsed.netloc
            or not parsed.hostname
        ):
            return Response(
                {'error': 'Для Telegram Webhook потрібен публічний HTTPS-домен'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        allowed_hosts = getattr(settings, 'ALLOWED_HOSTS', []) or []
        if allowed_hosts and '*' not in allowed_hosts:
            if not validate_host(parsed.hostname, allowed_hosts):
                return Response(
                    {'error': 'Домен Webhook не входить до дозволених хостів'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        full_url = f'{parsed.scheme}://{parsed.netloc}/api/telegram/webhook/{bot.id}/'
        secret = compute_telegram_webhook_secret(bot)
        release_idle_db_connection()
        try:
            with TelegramClient() as client:
                res = client.set_webhook(token, full_url, secret_token=secret)
        except Exception as exc:
            logger.warning(
                'Unexpected error setting webhook for bot %s: %s',
                bot.id,
                redact_telegram_token(str(exc), token),
            )
            res = {'ok': False, 'description': 'Помилка мережі Telegram'}

        if isinstance(res, dict) and res.get('ok'):
            bot.delivery_mode = TelegramBot.DeliveryMode.WEBHOOK
            bot.webhook_url = full_url
            bot.last_error = ''
            try:
                bot.save(update_fields=['delivery_mode', 'webhook_url', 'last_error', 'updated_at'])
            except DatabaseError as exc:
                logger.exception('Failed to save webhook state for bot %s: %s', bot.id, exc)
                return Response(
                    {'error': 'Не вдалося зберегти статус webhook'},
                    status=status.HTTP_500_INTERNAL_SERVER_ERROR,
                )
            return Response(self.get_serializer(bot).data)

        logger.warning(
            'Failed to register webhook for bot %s: %s',
            bot.id,
            redact_telegram_token(
                str(res.get('description') if isinstance(res, dict) else ''),
                token,
            ),
        )
        return Response(
            {'error': 'Не вдалося зареєструвати Telegram Webhook'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    @action(detail=True, methods=['post'], url_path='delete-webhook')
    def delete_webhook(self, request, pk=None):
        bot = self.get_object()
        token = bot.get_token()
        if token:
            release_idle_db_connection()
            try:
                with TelegramClient() as client:
                    res = client.delete_webhook(token)
            except Exception as exc:
                logger.warning(
                    'Unexpected error deleting webhook for bot %s: %s',
                    bot.id,
                    redact_telegram_token(str(exc), token),
                )
                res = {'ok': False, 'description': 'Помилка мережі Telegram'}
            if not (isinstance(res, dict) and res.get('ok')):
                logger.warning(
                    'Failed to delete webhook for bot %s: %s',
                    bot.id,
                    redact_telegram_token(
                        str(res.get('description') if isinstance(res, dict) else ''),
                        token,
                    ),
                )
                return Response(
                    {'error': 'Не вдалося вимкнути Telegram Webhook'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        bot.delivery_mode = TelegramBot.DeliveryMode.POLLING
        bot.webhook_url = ''
        bot.last_error = ''
        try:
            bot.save(update_fields=['delivery_mode', 'webhook_url', 'last_error', 'updated_at'])
        except DatabaseError as exc:
            logger.exception('Failed to clear webhook state for bot %s: %s', bot.id, exc)
            return Response(
                {'error': 'Не вдалося зберегти статус бота'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
        return Response(self.get_serializer(bot).data)
