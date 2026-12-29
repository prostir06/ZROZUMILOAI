"""Unit-тести /api/health/, /api/health/details/ та /api/health/metrics/."""
import time
from unittest.mock import MagicMock, patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import DatabaseError
from django.test import TestCase, override_settings
from django.urls import reverse
from rest_framework.test import APIClient

from chats.models import WorkspaceChatLog
from workspaces.models import TelegramBot, Workspace, WorkspaceDocument
from workspaces.telegram.poller import TELEGRAM_POLLER_HEARTBEAT_CACHE_KEY

User = get_user_model()


class HealthEndpointTests(TestCase):
    """Health має відповідати без auth і відображати стан БД, кешу та Ollama."""

    def setUp(self):
        cache.clear()

    @patch('config.health.OllamaService')
    def test_health_ok_when_database_and_ollama_available(self, mock_ollama_cls):
        mock_ollama_cls.return_value.health.return_value = True
        response = self.client.get(reverse('api_health'))
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data['status'], 'ok')
        self.assertEqual(data['database'], 'ok')
        self.assertEqual(data['ollama'], 'ok')
        self.assertIn(data.get('cache'), ('ok', 'miss', 'error', 'unknown'))

        res_strict = self.client.get(f"{reverse('api_health')}?strict=1")
        self.assertEqual(res_strict.status_code, 200)
        self.assertEqual(res_strict.json()['status'], 'ok')

    @patch('config.health.OllamaService')
    def test_health_degraded_200_by_default_and_503_with_strict_when_ollama_down(
        self,
        mock_ollama_cls,
    ):
        mock_ollama_cls.return_value.health.return_value = False

        res_default = self.client.get(reverse('api_health'))
        self.assertEqual(res_default.status_code, 200)
        self.assertEqual(res_default.json()['status'], 'degraded')
        self.assertEqual(res_default.json()['ollama'], 'error')

        res_strict = self.client.get(f"{reverse('api_health')}?strict=1")
        self.assertEqual(res_strict.status_code, 503)
        self.assertEqual(res_strict.json()['status'], 'degraded')
        self.assertEqual(res_strict.json()['ollama'], 'error')

    @patch('config.health.OllamaService')
    def test_health_degraded_when_ollama_raises_exception(
        self,
        mock_ollama_cls,
    ):
        mock_ollama_cls.return_value.health.side_effect = ConnectionError('Ollama unreachable')

        res_default = self.client.get(reverse('api_health'))
        self.assertEqual(res_default.status_code, 200)
        self.assertEqual(res_default.json()['status'], 'degraded')
        self.assertEqual(res_default.json()['ollama'], 'error')

        cache.clear()
        res_strict = self.client.get(f"{reverse('api_health')}?strict=1")
        self.assertEqual(res_strict.status_code, 503)
        self.assertEqual(res_strict.json()['status'], 'degraded')
        self.assertEqual(res_strict.json()['ollama'], 'error')

    @patch('config.health.OllamaService')
    @patch('config.health.connection')
    def test_health_degraded_when_database_fails(
        self,
        mock_connection,
        mock_ollama_cls,
    ):
        mock_ollama_cls.return_value.health.return_value = True
        mock_connection.ensure_connection.side_effect = DatabaseError('down')

        # Non-strict must return HTTP 503
        response = self.client.get(reverse('api_health'))
        self.assertEqual(response.status_code, 503)
        data = response.json()
        self.assertEqual(data['status'], 'degraded')
        self.assertEqual(data['database'], 'error')

        # Strict must also return HTTP 503
        res_strict = self.client.get(f"{reverse('api_health')}?strict=1")
        self.assertEqual(res_strict.status_code, 503)
        data_strict = res_strict.json()
        self.assertEqual(data_strict['status'], 'degraded')
        self.assertEqual(data_strict['database'], 'error')

    @patch('config.health.OllamaService')
    def test_check_ollama_status_caches_result_for_subsequent_calls(
        self,
        mock_ollama_cls,
    ):
        mock_ollama_cls.return_value.health.return_value = True

        res1 = self.client.get(reverse('api_health'))
        res2 = self.client.get(reverse('api_health'))

        self.assertEqual(res1.json()['ollama'], 'ok')
        self.assertEqual(res2.json()['ollama'], 'ok')
        self.assertEqual(mock_ollama_cls.return_value.health.call_count, 1)

    @patch('config.health.check_cache_status', return_value='error')
    @patch('config.health.OllamaService')
    def test_health_degraded_200_by_default_and_503_with_strict_when_cache_down(
        self,
        mock_ollama_cls,
        _mock_cache_status,
    ):
        mock_ollama_cls.return_value.health.return_value = True

        res_default = self.client.get(reverse('api_health'))
        self.assertEqual(res_default.status_code, 200)
        self.assertEqual(res_default.json()['status'], 'degraded')
        self.assertEqual(res_default.json()['cache'], 'error')

        res_strict = self.client.get(f"{reverse('api_health')}?strict=1")
        self.assertEqual(res_strict.status_code, 503)
        self.assertEqual(res_strict.json()['status'], 'degraded')
        self.assertEqual(res_strict.json()['cache'], 'error')


class HealthDetailsAndMetricsTests(TestCase):
    """Тести адмін-ендпоінтів /api/health/details/ та /api/health/metrics/."""

    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(username='regular_obs', password='pass')
        self.admin = User.objects.create_superuser(
            username='admin_obs',
            email='admin_obs@example.com',
            password='pass',
        )
        self.api_client = APIClient()
        self.workspace = Workspace.objects.create(name='Obs Course')

    def test_details_and_metrics_require_admin(self):
        for url_name in ('api_health_details', 'api_health_metrics'):
            url = reverse(url_name)
            self.api_client.force_authenticate(user=None)
            self.assertEqual(self.api_client.get(url).status_code, 401)

            self.api_client.force_authenticate(user=self.user)
            self.assertEqual(self.api_client.get(url).status_code, 403)

    @override_settings(CELERY_TASK_ALWAYS_EAGER=True)
    @patch('config.health.OllamaService')
    def test_details_returns_component_aggregates_and_healthy_poller(
        self,
        mock_ollama_cls,
    ):
        mock_ollama_cls.return_value.health.return_value = True
        cache.set(TELEGRAM_POLLER_HEARTBEAT_CACHE_KEY, time.time(), timeout=60)

        WorkspaceDocument.objects.create(
            workspace=self.workspace,
            original_filename='ready.pdf',
            status=WorkspaceDocument.Status.READY,
        )
        WorkspaceDocument.objects.create(
            workspace=self.workspace,
            original_filename='proc.pdf',
            status=WorkspaceDocument.Status.PROCESSING,
        )
        WorkspaceDocument.objects.create(
            workspace=self.workspace,
            original_filename='fail.pdf',
            status=WorkspaceDocument.Status.FAILED,
        )

        self.api_client.force_authenticate(user=self.admin)
        response = self.api_client.get(reverse('api_health_details'))
        self.assertEqual(response.status_code, 200)
        data = response.json()

        self.assertEqual(data['status'], 'ok')
        self.assertEqual(data['database'], 'ok')
        self.assertEqual(data['ollama'], 'ok')
        self.assertEqual(data['celery'], {'status': 'eager', 'workers': 0})
        self.assertEqual(data['telegram_poller']['status'], 'ok')
        self.assertEqual(
            data['rag'],
            {
                'total_documents': 3,
                'processing': 1,
                'ready': 1,
                'failed': 1,
            },
        )

    @override_settings(CELERY_TASK_ALWAYS_EAGER=False)
    @patch('config.observability.celery_app')
    @patch('config.health.OllamaService')
    def test_details_checks_celery_ping_and_marks_degraded_with_strict_503(
        self,
        mock_ollama_cls,
        mock_celery_app,
    ):
        mock_ollama_cls.return_value.health.return_value = True
        mock_celery_app.control = MagicMock()
        mock_celery_app.control.ping.return_value = [{'worker@1': {'ok': 'pong'}}]

        self.api_client.force_authenticate(user=self.admin)
        ok_resp = self.api_client.get(reverse('api_health_details'))
        self.assertEqual(ok_resp.status_code, 200)
        self.assertEqual(ok_resp.json()['celery'], {'status': 'ok', 'workers': 1})

        # Коли кеш очищено, немає воркерів і є активний бот без heartbeat -> degraded
        cache.clear()
        mock_celery_app.control.ping.return_value = []
        TelegramBot.objects.create(
            name='Bot Obs',
            workspace=self.workspace,
            is_active=True,
            last_error='Network timeout',
        )

        degraded_resp = self.api_client.get(
            f"{reverse('api_health_details')}?strict=1",
        )
        self.assertEqual(degraded_resp.status_code, 503)
        payload = degraded_resp.json()
        self.assertEqual(payload['status'], 'degraded')
        self.assertEqual(payload['celery'], {'status': 'error', 'workers': 0})
        self.assertEqual(payload['telegram_poller']['status'], 'offline')
        self.assertEqual(payload['telegram_poller']['active_bots'], 1)
        self.assertEqual(payload['telegram_poller']['bots_with_errors'], 1)

    @override_settings(CELERY_TASK_ALWAYS_EAGER=True)
    @patch('config.health.OllamaService')
    def test_prometheus_metrics_endpoint_outputs_gauges(self, mock_ollama_cls):
        mock_ollama_cls.return_value.health.return_value = True
        WorkspaceChatLog.objects.create(
            workspace=self.workspace,
            channel=WorkspaceChatLog.Channel.TELEGRAM,
            prompt='Q',
            response='A',
            needs_handoff=True,
        )

        self.api_client.force_authenticate(user=self.admin)
        response = self.api_client.get(reverse('api_health_metrics'))
        self.assertEqual(response.status_code, 200)
        self.assertIn('text/plain', response['Content-Type'])

        text = response.content.decode('utf-8')
        self.assertIn('zrozumiloai_component_up{component="database"} 1', text)
        self.assertIn('zrozumiloai_rag_documents_total{status="failed"} 0', text)
        self.assertIn('zrozumiloai_chat_logs_total{channel="telegram"} 1', text)
        self.assertIn('zrozumiloai_chat_logs_handoff_total 1', text)

    @override_settings(CELERY_TASK_ALWAYS_EAGER=True)
    @patch('config.observability.check_cache_status', return_value='error')
    @patch('config.health.OllamaService')
    def test_health_details_degraded_when_cache_down(
        self,
        mock_ollama_cls,
        _mock_cache_status,
    ):
        mock_ollama_cls.return_value.health.return_value = True
        self.api_client.force_authenticate(user=self.admin)

        response = self.api_client.get(f"{reverse('api_health_details')}?strict=1")
        self.assertEqual(response.status_code, 503)
        payload = response.json()
        self.assertEqual(payload['status'], 'degraded')
        self.assertEqual(payload['cache'], 'error')

    @override_settings(CELERY_TASK_ALWAYS_EAGER=True)
    @patch('config.health.OllamaService')
    def test_api_metrics_alias_and_extended_metrics(self, mock_ollama_cls):
        import tempfile
        from pathlib import Path

        from config.observability import check_backups_status, record_http_status_counter

        mock_ollama_cls.return_value.health.return_value = True
        record_http_status_counter(429)
        record_http_status_counter(429)
        record_http_status_counter(503)

        with tempfile.TemporaryDirectory() as tmp_dir:
            backup_file = Path(tmp_dir) / 'backup_db_20261227.tar.gz'
            backup_file.write_bytes(b'dummy')
            b_stats = check_backups_status(backup_dir=tmp_dir, now_fn=lambda: backup_file.stat().st_mtime + 12.5)
            self.assertEqual(b_stats['count'], 1)
            self.assertEqual(b_stats['last_backup_age_sec'], 12.5)

        self.api_client.force_authenticate(user=self.admin)
        details = self.api_client.get(reverse('api_health_details')).json()
        self.assertIn('ollama_admission', details)
        self.assertIn('backups', details)
        self.assertEqual(details['http_errors'], {'http_429_total': 2, 'http_503_total': 1})

        resp = self.api_client.get(reverse('api_metrics'))
        self.assertEqual(resp.status_code, 200)
        text = resp.content.decode('utf-8')
        self.assertIn('zrozumiloai_ollama_admission_limit', text)
        self.assertIn('zrozumiloai_ollama_admission_active_slots', text)
        self.assertIn('zrozumiloai_backups_total', text)
        self.assertIn('zrozumiloai_last_backup_age_seconds', text)
        self.assertIn('zrozumiloai_http_errors_total{status="429"} 2', text)
        self.assertIn('zrozumiloai_http_errors_total{status="503"} 1', text)

        # Неадмін не має доступу до /api/metrics/
        regular_user = User.objects.create_user(username='metrics_user', password='p')
        self.api_client.force_authenticate(user=regular_user)
        forbidden = self.api_client.get(reverse('api_metrics'))
        self.assertEqual(forbidden.status_code, 403)

        # Порожній BACKUP_DIR не сканує поточну директорію
        self.assertEqual(check_backups_status(backup_dir=''), {'count': 0, 'last_backup_age_sec': None})

    @override_settings(METRICS_CACHE_TTL=30)
    @patch('config.observability.WorkspaceChatLog')
    @patch('config.observability.collect_system_health_details')
    def test_render_prometheus_metrics_caches_chat_stats(self, mock_details, mock_log_cls):
        from django.core.cache import cache

        from config.observability import METRICS_CHAT_STATS_CACHE_KEY, render_prometheus_metrics

        cache.delete(METRICS_CHAT_STATS_CACHE_KEY)
        mock_details.return_value = {
            'database': 'ok',
            'cache': 'ok',
            'ollama': 'ok',
            'celery': {'status': 'eager', 'workers': 0},
            'telegram_poller': {'status': 'ok', 'active_bots': 0, 'bots_with_errors': 0},
            'rag': {'total_documents': 0, 'processing': 0, 'ready': 0, 'failed': 0},
            'ollama_admission': {'limit': 1, 'active_slots': 0},
            'backups': {'count': 0, 'last_backup_age_sec': None},
            'http_errors': {'http_429_total': 0, 'http_503_total': 0},
        }
        mock_log_cls.Channel.WEB = 'web'
        mock_log_cls.Channel.TELEGRAM = 'telegram'
        mock_log_cls.Channel.WIDGET = 'widget'
        mock_log_cls.objects.aggregate.return_value = {
            'web': 5,
            'telegram': 2,
            'widget': 3,
            'handoffs': 1,
        }

        render_prometheus_metrics()
        render_prometheus_metrics()
        mock_log_cls.objects.aggregate.assert_called_once()
        cache.delete(METRICS_CHAT_STATS_CACHE_KEY)

    def test_check_backups_status_logs_and_skips_unreadable_file(self):
        from pathlib import Path
        from unittest.mock import MagicMock

        from config.observability import check_backups_status

        bad_entry = MagicMock(spec=Path)
        bad_entry.name = 'broken.tar.gz'
        bad_entry.is_file.return_value = True
        bad_entry.stat.side_effect = OSError('permission denied')

        with patch('config.observability.Path.is_dir', return_value=True), patch(
            'config.observability.Path.iterdir',
            return_value=[bad_entry],
        ), self.assertLogs('config.observability', level='DEBUG') as logs:
            result = check_backups_status(backup_dir='/tmp/backups')

        self.assertEqual(result, {'count': 0, 'last_backup_age_sec': None})
        self.assertTrue(any('Failed to stat backup file' in msg for msg in logs.output))

