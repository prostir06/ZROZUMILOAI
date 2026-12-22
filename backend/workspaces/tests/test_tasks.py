"""Unit-тести фонового планувальника ingest."""
from unittest.mock import MagicMock, patch

from django.test import SimpleTestCase, override_settings

from llm.admission import AdmissionUnavailable, OllamaBusy
from workspaces.rag.tasks import ingest_document_by_id, schedule_document_ingest


class ScheduleDocumentIngestTests(SimpleTestCase):
    """Перевірка планування через on_commit + Celery/thread fallback."""

    @override_settings(CELERY_TASK_ALWAYS_EAGER=False)
    @patch('workspaces.rag.tasks._enqueue_celery', return_value=False)
    @patch('workspaces.rag.tasks.threading.Thread')
    @patch('workspaces.rag.tasks.transaction.on_commit')
    def test_schedule_falls_back_to_thread(
        self,
        mock_on_commit,
        mock_thread_cls,
        _mock_celery,
    ):
        schedule_document_ingest(42)
        mock_on_commit.assert_called_once()
        callback = mock_on_commit.call_args[0][0]
        callback()
        mock_thread_cls.assert_called_once()
        kwargs = mock_thread_cls.call_args.kwargs
        self.assertEqual(kwargs['args'], (42, '-'))
        self.assertTrue(kwargs['daemon'])
        mock_thread_cls.return_value.start.assert_called_once()

    @override_settings(CELERY_TASK_ALWAYS_EAGER=True)
    @patch('workspaces.rag.tasks._enqueue_thread')
    @patch('workspaces.rag.tasks.transaction.on_commit')
    def test_schedule_eager_uses_thread_not_sync(self, mock_on_commit, mock_thread):
        """Eager Celery не блокує HTTP — daemon thread."""
        schedule_document_ingest(7)
        callback = mock_on_commit.call_args[0][0]
        callback()
        mock_thread.assert_called_once_with(7, request_id='-')

    @override_settings(CELERY_TASK_ALWAYS_EAGER=False)
    @patch('workspaces.rag.tasks.ingest_document_task.delay')
    @patch('workspaces.rag.tasks.transaction.on_commit')
    def test_schedule_uses_celery_when_available(self, mock_on_commit, mock_delay):
        schedule_document_ingest(7)
        callback = mock_on_commit.call_args[0][0]
        callback()
        mock_delay.assert_called_once_with(7, request_id='-')


class IngestDocumentByIdTests(SimpleTestCase):
    """Тести синхронного ingest за id документа."""

    @patch('workspaces.rag.tasks.close_old_connections')
    def test_not_found(self, _mock_close):
        with patch('workspaces.models.WorkspaceDocument') as mock_model:
            mock_model.DoesNotExist = type('DoesNotExist', (Exception,), {})
            mock_model.objects.select_related.return_value.get.side_effect = (
                mock_model.DoesNotExist
            )
            result = ingest_document_by_id(999)
        self.assertEqual(result, {'ok': False, 'error': 'not_found'})

    @patch('workspaces.rag.tasks.close_old_connections')
    def test_ingest_success(self, _mock_close):
        document = MagicMock()
        with patch('workspaces.models.WorkspaceDocument') as mock_model:
            mock_model.DoesNotExist = type('DoesNotExist', (Exception,), {})
            mock_model.objects.select_related.return_value.get.return_value = (
                document
            )
            with patch(
                'workspaces.rag.service.ingest_workspace_document',
            ) as mock_ingest:
                result = ingest_document_by_id(5)
        mock_ingest.assert_called_once_with(document)
        self.assertTrue(result['ok'])
        self.assertEqual(result['document_id'], 5)

    @patch('workspaces.rag.tasks.close_old_connections')
    def test_ingest_exception_returns_error(self, _mock_close):
        document = MagicMock()
        with patch('workspaces.models.WorkspaceDocument') as mock_model:
            mock_model.DoesNotExist = type('DoesNotExist', (Exception,), {})
            mock_model.objects.select_related.return_value.get.return_value = (
                document
            )
            with patch(
                'workspaces.rag.service.ingest_workspace_document',
                side_effect=RuntimeError('boom'),
            ):
                result = ingest_document_by_id(5)
        self.assertFalse(result['ok'])
        self.assertIn('boom', result['error'])

    @patch('workspaces.rag.tasks.close_old_connections')
    def test_ingest_reraises_transient_errors_when_requested(self, _mock_close):
        document = MagicMock()
        with patch('workspaces.models.WorkspaceDocument') as mock_model:
            mock_model.DoesNotExist = type('DoesNotExist', (Exception,), {})
            mock_model.objects.select_related.return_value.get.return_value = (
                document
            )
            for transient_exc in (
                ConnectionError('net'),
                OllamaBusy('busy'),
                AdmissionUnavailable('redis down'),
            ):
                with patch(
                    'workspaces.rag.service.ingest_workspace_document',
                    side_effect=transient_exc,
                ):
                    with self.assertRaises(type(transient_exc)):
                        ingest_document_by_id(5, reraise_transient=True)

            with patch(
                'workspaces.rag.service.ingest_workspace_document',
                side_effect=ValueError('bad pdf'),
            ):
                result = ingest_document_by_id(5, reraise_transient=True)
        self.assertFalse(result['ok'])
        self.assertIn('bad pdf', result['error'])

    def test_is_permanent_http_error_distinguishes_4xx_from_5xx(self):
        import requests

        from workspaces.rag.tasks import _is_permanent_http_error

        err_404 = requests.HTTPError('not found', response=MagicMock(status_code=404))
        err_503 = requests.HTTPError('unavailable', response=MagicMock(status_code=503))
        self.assertTrue(_is_permanent_http_error(err_404))
        self.assertFalse(_is_permanent_http_error(err_503))
        self.assertFalse(_is_permanent_http_error(ConnectionError('down')))
