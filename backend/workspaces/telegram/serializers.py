"""Serializers for Telegram bot integration."""
import logging
import re

from rest_framework import serializers

from workspaces.models import TelegramBot
from workspaces.telegram.client import TelegramClient, redact_telegram_token

logger = logging.getLogger(__name__)
_TELEGRAM_TOKEN_RE = re.compile(r'^\d{5,20}:[A-Za-z0-9_-]{20,100}$')


def _apply_and_verify_token(bot: TelegramBot, token: str) -> None:
    """Зашифрувати токен і перевірити профіль бота через Telegram getMe."""
    bot.set_token(token)
    try:
        with TelegramClient() as client:
            me = client.get_me(token)
    except Exception as exc:
        safe_err = redact_telegram_token(str(exc), token)
        logger.warning('Unexpected error verifying Telegram token: %s', safe_err)
        bot.last_error = safe_err or 'Не вдалося перевірити токен'
        return

    if isinstance(me, dict) and me.get('ok') and isinstance(me.get('result'), dict):
        bot.bot_username = me['result'].get('username') or ''
        bot.last_error = ''
    elif isinstance(me, dict) and me.get('ok'):
        bot.last_error = 'Некоректна відповідь Telegram API'
    elif isinstance(me, dict):
        bot.last_error = me.get('description') or 'Не вдалося перевірити токен'
    else:
        bot.last_error = 'Некоректна відповідь Telegram API'


class TelegramBotSerializer(serializers.ModelSerializer):
    token = serializers.CharField(write_only=True, required=False, allow_blank=True)
    token_masked = serializers.CharField(read_only=True)
    has_token = serializers.SerializerMethodField()
    workspace_name = serializers.CharField(source='workspace.name', read_only=True)
    webhook_endpoint = serializers.SerializerMethodField()

    class Meta:
        model = TelegramBot
        fields = (
            'id',
            'name',
            'token',
            'token_masked',
            'has_token',
            'bot_username',
            'workspace',
            'workspace_name',
            'is_active',
            'delivery_mode',
            'webhook_url',
            'webhook_endpoint',
            'last_poll_at',
            'last_error',
            'created_at',
            'updated_at',
        )
        read_only_fields = (
            'delivery_mode',
            'webhook_url',
            'webhook_endpoint',
            'last_poll_at',
            'last_error',
            'created_at',
            'updated_at',
        )

    def get_has_token(self, obj: TelegramBot) -> bool:
        return bool(obj.encrypted_token)

    def get_webhook_endpoint(self, obj: TelegramBot) -> str:
        return f'/api/telegram/webhook/{obj.pk}/' if obj.pk else ''

    def validate_token(self, value):
        cleaned = (value or '').strip()
        if not cleaned:
            return ''
        if not _TELEGRAM_TOKEN_RE.fullmatch(cleaned):
            raise serializers.ValidationError('Некоректний формат Telegram bot token')
        return cleaned

    def create(self, validated_data):
        token = validated_data.pop('token', None)
        bot = TelegramBot(**validated_data)
        if token:
            _apply_and_verify_token(bot, token)
        bot.save()
        return bot

    def update(self, instance, validated_data):
        token = validated_data.pop('token', None)
        update_fields = []
        for attr, value in validated_data.items():
            setattr(instance, attr, value)
            update_fields.append(attr)
        if token:
            _apply_and_verify_token(instance, token)
            update_fields.extend(['encrypted_token', 'bot_username', 'last_error'])
        if update_fields:
            update_fields.append('updated_at')
            instance.save(update_fields=list(dict.fromkeys(update_fields)))
        return instance
