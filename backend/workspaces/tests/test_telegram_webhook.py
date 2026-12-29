"""Unit-тести для Telegram webhook endpoint та Celery update task."""
from unittest.mock import patch

from django.core.cache import cache
from django.test import TestCase
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APIClient

from workspaces.models import TelegramBot, Workspace
from workspaces.telegram.tasks import process_telegram_update_task
from workspaces.telegram.webhook_views import compute_telegram_webhook_secret


class TelegramWebhookTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.workspace = Workspace.objects.create(name='Webhook WS', model_names=['llama3'])
        self.bot = TelegramBot.objects.create(
            name='WebhookBot',
            bot_username='webhook_bot',
            workspace=self.workspace,
            is_active=True,
        )
        self.bot.set_token('123456:SECRET_TOKEN')
        self.bot.save()
        self.url = reverse('telegram_webhook', kwargs={'bot_id': self.bot.id})
        self.secret = compute_telegram_webhook_secret(self.bot)

    def tearDown(self):
        cache.clear()

    def test_missing_or_invalid_secret_returns_403(self):
        resp_missing = self.client.post(self.url, {'update_id': 1}, format='json')
        self.assertEqual(resp_missing.status_code, status.HTTP_403_FORBIDDEN)

        resp_wrong = self.client.post(
            self.url,
            {'update_id': 1},
            format='json',
            HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN='wrong-secret',
        )
        self.assertEqual(resp_wrong.status_code, status.HTTP_403_FORBIDDEN)

    def test_non_dict_payload_returns_400(self):
        resp = self.client.post(
            self.url,
            ['not', 'a', 'dict'],
            format='json',
            HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN=self.secret,
        )
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)

    @patch('workspaces.telegram.webhook_views.process_telegram_update_task.apply_async')
    def test_valid_webhook_enqueues_task_and_deduplicates_update_id(self, mock_apply_async):
        payload = {'update_id': 9001, 'message': {'text': 'Привіт'}}
        resp1 = self.client.post(
            self.url,
            payload,
            format='json',
            HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN=self.secret,
        )
        self.assertEqual(resp1.status_code, status.HTTP_200_OK)
        self.assertEqual(resp1.data, {'ok': True})
        mock_apply_async.assert_called_once()
        call_kwargs = mock_apply_async.call_args.kwargs
        self.assertEqual(call_kwargs['args'], (self.bot.id, payload))

        resp2 = self.client.post(
            self.url,
            payload,
            format='json',
            HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN=self.secret,
        )
        self.assertEqual(resp2.status_code, status.HTTP_200_OK)
        self.assertEqual(resp2.data, {'ok': True, 'duplicate': True})
        mock_apply_async.assert_called_once()

    @patch('workspaces.telegram.tasks.handle_telegram_update')
    def test_process_telegram_update_task_runs_for_active_bot(self, mock_handle):
        update = {'update_id': 77, 'message': {'text': 'Hi'}}
        res = process_telegram_update_task(self.bot.id, update)
        self.assertEqual(res, 'ok')
        mock_handle.assert_called_once()

        self.bot.is_active = False
        self.bot.save(update_fields=['is_active'])
        self.assertEqual(process_telegram_update_task(self.bot.id, update), 'skipped')
        self.assertEqual(process_telegram_update_task(999999, update), 'skipped')

    @patch('workspaces.telegram.webhook_views.process_telegram_update_task.apply_async')
    def test_inactive_bot_oversized_body_bool_update_id_and_broker_rollback(self, mock_apply_async):
        from django.test import override_settings

        from config.middleware import get_request_id

        # 1. Inactive bot -> 403
        self.bot.is_active = False
        self.bot.save(update_fields=['is_active'])
        resp_inactive = self.client.post(
            self.url,
            {'update_id': 10},
            format='json',
            HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN=self.secret,
        )
        self.assertEqual(resp_inactive.status_code, status.HTTP_403_FORBIDDEN)
        mock_apply_async.assert_not_called()

        self.bot.is_active = True
        self.bot.save(update_fields=['is_active'])

        # 2. Oversized body (> 128 KiB) -> 413
        huge_payload = {'update_id': 11, 'message': {'text': 'a' * (130 * 1024)}}
        resp_large = self.client.post(
            self.url,
            huge_payload,
            format='json',
            HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN=self.secret,
        )
        self.assertEqual(resp_large.status_code, status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)
        mock_apply_async.assert_not_called()

        # 3. Broker failure -> 503 and dedup key rolled back so retry succeeds
        mock_apply_async.side_effect = [RuntimeError('redis down'), None]
        payload = {'update_id': 12345, 'message': {'text': 'Привіт'}}
        resp_err = self.client.post(
            self.url,
            payload,
            format='json',
            HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN=self.secret,
        )
        self.assertEqual(resp_err.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)

        resp_retry = self.client.post(
            self.url,
            payload,
            format='json',
            HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN=self.secret,
        )
        self.assertEqual(resp_retry.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_retry.data, {'ok': True})

        # 4. Boolean update_id does not poison integer dedup
        mock_apply_async.side_effect = None
        resp_bool = self.client.post(
            self.url,
            {'update_id': True, 'message': {'text': 'bool'}},
            format='json',
            HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN=self.secret,
        )
        self.assertEqual(resp_bool.status_code, status.HTTP_200_OK)

        # 5. Task sets and resets request_id
        with override_settings():
            with patch('workspaces.telegram.tasks.handle_telegram_update') as mock_handle:
                process_telegram_update_task(self.bot.id, {'update_id': 55}, request_id='req-tg-55')
                mock_handle.assert_called_once()
            self.assertEqual(get_request_id(), '-')
