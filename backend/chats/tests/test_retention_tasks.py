"""Unit-тести для політики зберігання чат-логів (CHAT_LOG_RETENTION_DAYS)."""
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone

from chats.models import WorkspaceChatLog
from chats.tasks import apply_chat_log_retention, cleanup_expired_chat_logs
from workspaces.models import Workspace

User = get_user_model()


class ChatLogRetentionTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='student1', password='pass')
        self.workspace = Workspace.objects.create(name='Retention WS', model_names=['llama3'])
        self.now = timezone.now()

        self.old_log = WorkspaceChatLog.objects.create(
            user=self.user,
            sent_by='student1',
            workspace=self.workspace,
            prompt='Old question',
            response='Old answer',
        )
        WorkspaceChatLog.objects.filter(pk=self.old_log.pk).update(
            created_at=self.now - timedelta(days=45),
        )

        self.recent_log = WorkspaceChatLog.objects.create(
            user=self.user,
            sent_by='student1',
            workspace=self.workspace,
            prompt='Recent question',
            response='Recent answer',
        )
        WorkspaceChatLog.objects.filter(pk=self.recent_log.pk).update(
            created_at=self.now - timedelta(days=5),
        )

    def test_disabled_when_retention_days_is_zero(self):
        result = apply_chat_log_retention(retention_days=0, mode='anonymize', now=self.now)
        self.assertEqual(result['status'], 'disabled')
        self.assertEqual(result['affected'], 0)
        self.old_log.refresh_from_db()
        self.assertEqual(self.old_log.sent_by, 'student1')
        self.assertEqual(self.old_log.user_id, self.user.pk)

    def test_anonymize_clears_pii_on_expired_logs_idempotently(self):
        first = apply_chat_log_retention(retention_days=30, mode='anonymize', now=self.now)
        self.assertEqual(first, {'status': 'ok', 'mode': 'anonymize', 'affected': 1})

        self.old_log.refresh_from_db()
        self.recent_log.refresh_from_db()
        self.assertIsNone(self.old_log.user_id)
        self.assertEqual(self.old_log.sent_by, 'anonymized')
        self.assertEqual(self.old_log.prompt, 'Old question')

        self.assertEqual(self.recent_log.user_id, self.user.pk)
        self.assertEqual(self.recent_log.sent_by, 'student1')

        # Повторний запуск не змінює вже анонімізовані записи.
        second = apply_chat_log_retention(retention_days=30, mode='anonymize', now=self.now)
        self.assertEqual(second, {'status': 'ok', 'mode': 'anonymize', 'affected': 0})

    def test_delete_removes_only_expired_logs(self):
        result = apply_chat_log_retention(retention_days=30, mode='delete', now=self.now)
        self.assertEqual(result, {'status': 'ok', 'mode': 'delete', 'affected': 1})
        self.assertFalse(WorkspaceChatLog.objects.filter(pk=self.old_log.pk).exists())
        self.assertTrue(WorkspaceChatLog.objects.filter(pk=self.recent_log.pk).exists())

    @override_settings(CHAT_LOG_RETENTION_DAYS=30, CHAT_LOG_RETENTION_MODE='anonymize')
    def test_celery_task_uses_settings(self):
        result = cleanup_expired_chat_logs()
        self.assertEqual(result['status'], 'ok')
        self.assertEqual(result['affected'], 1)

    def test_exact_cutoff_boundary_and_bot_sent_by_edge_cases(self):
        boundary_log = WorkspaceChatLog.objects.create(
            user=None,
            sent_by='tg:42',
            workspace=self.workspace,
            prompt='Exact cutoff',
            response='Answer',
        )
        WorkspaceChatLog.objects.filter(pk=boundary_log.pk).update(
            created_at=self.now - timedelta(days=30),
        )
        tg_old = WorkspaceChatLog.objects.create(
            user=None,
            sent_by='tg:99',
            workspace=self.workspace,
            prompt='Old TG',
            response='Answer',
        )
        WorkspaceChatLog.objects.filter(pk=tg_old.pk).update(
            created_at=self.now - timedelta(days=31),
        )

        # retention_days <= 0 або bool вимкнені
        self.assertEqual(
            apply_chat_log_retention(retention_days=-5, now=self.now)['status'],
            'disabled',
        )
        self.assertEqual(
            apply_chat_log_retention(retention_days=True, now=self.now)['status'],
            'disabled',
        )

        res = apply_chat_log_retention(
            retention_days=30,
            mode='invalid_mode',
            now=self.now,
            batch_size=1,
        )
        self.assertEqual(res, {'status': 'ok', 'mode': 'anonymize', 'affected': 2})
        boundary_log.refresh_from_db()
        tg_old.refresh_from_db()
        self.assertEqual(boundary_log.sent_by, 'tg:42')
        self.assertEqual(tg_old.sent_by, 'anonymized')

    def test_telegram_session_retention_deletes_stale_only(self):
        from chats.tasks import apply_telegram_session_retention
        from workspaces.models import TelegramBot, TelegramChatSession

        bot = TelegramBot.objects.create(
            name='RetentionBot',
            bot_username='retention_bot',
            workspace=self.workspace,
            is_active=True,
        )
        old_session = TelegramChatSession.objects.create(
            bot=bot,
            telegram_chat_id=1001,
            telegram_username='old_user',
        )
        recent_session = TelegramChatSession.objects.create(
            bot=bot,
            telegram_chat_id=1002,
            telegram_username='recent_user',
        )
        TelegramChatSession.objects.filter(pk=old_session.pk).update(
            updated_at=self.now - timedelta(days=45),
        )
        TelegramChatSession.objects.filter(pk=recent_session.pk).update(
            updated_at=self.now - timedelta(days=5),
        )

        self.assertEqual(
            apply_telegram_session_retention(retention_days=0, now=self.now)['status'],
            'disabled',
        )
        res = apply_telegram_session_retention(retention_days=30, now=self.now, batch_size=1)
        self.assertEqual(res, {'status': 'ok', 'affected': 1})
        self.assertFalse(TelegramChatSession.objects.filter(pk=old_session.pk).exists())
        self.assertTrue(TelegramChatSession.objects.filter(pk=recent_session.pk).exists())
