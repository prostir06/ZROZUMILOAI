"""Tests for accounts Celery tasks and Beat schedule."""
from unittest.mock import patch

from django.conf import settings
from django.test import SimpleTestCase

from accounts.tasks import flush_expired_tokens


class AccountsTasksTests(SimpleTestCase):
    @patch('accounts.tasks.call_command')
    def test_flush_expired_tokens_invokes_management_command(self, mock_call_command):
        flush_expired_tokens()
        mock_call_command.assert_called_once_with('flushexpiredtokens')

    def test_celery_beat_schedules_expired_token_cleanup(self):
        self.assertIn('flush-expired-jwt-tokens-daily', settings.CELERY_BEAT_SCHEDULE)
        entry = settings.CELERY_BEAT_SCHEDULE['flush-expired-jwt-tokens-daily']
        self.assertEqual(entry['task'], 'accounts.tasks.flush_expired_tokens')
