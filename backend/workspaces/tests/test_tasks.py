"""Unit-тести фонового планувальника ingest."""
from unittest.mock import MagicMock, patch

from django.test import SimpleTestCase, override_settings

from llm.admission import AdmissionUnavailable, OllamaBusy
from workspaces.rag.tasks import _run_fallback_ingest, ingest_document_by_id, schedule_document_ingest


class ScheduleDocumentIngestTests(SimpleTestCase):
    """Перевірка планування через on_commit + Celery/thread fallback."""

    @override_settings(CELERY_TASK_ALWAYS_EAGER=False)
    @patch('workspaces.rag.tasks._enqueue_celery', return_value=False)
    @patch('workspaces.rag.tasks._get_fallback_ingest_pool')
    @patch('workspaces.rag.tasks.transaction.on_commit')
    def test_schedule_falls_back_to_thread(
        self,
        mock_on_commit,
        mock_get_pool,
        _mock_celery,
    ):
        schedule_document_ingest(42)
        mock_on_commit.assert_called_once()
        callback = mock_on_commit.call_args[0][0]
        callback()
        mock_get_pool.return_value.submit.assert_called_once_with(
            _run_fallback_ingest,
            42,
            '-',
        )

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


from django.test import TestCase  # noqa: E402

from workspaces.models import DocumentChunk, Workspace, WorkspaceDocument  # noqa: E402
from workspaces.rag.tasks import ingest_document_task  # noqa: E402


class IngestDocumentTaskFailurePurgeTests(TestCase):
    """DB-тести: permanent 404 або вичерпання retry позначає документ FAILED і очищує чанки."""

    def setUp(self):
        self.ws = Workspace.objects.create(name='Task Purge WS', model_names=['llama3'])
        self.doc = WorkspaceDocument.objects.create(
            workspace=self.ws,
            original_filename='doc.txt',
            status=WorkspaceDocument.Status.PROCESSING,
        )
        DocumentChunk.objects.create(
            workspace=self.ws,
            document=self.doc,
            chunk_index=0,
            content='stale chunk',
            embedding=[0.0] * 768,
        )

    def test_permanent_http_404_marks_failed_and_purges_chunks(self):
        import requests

        resp = MagicMock(status_code=404)
        err = requests.HTTPError('404 Not Found', response=resp)

        with (
            patch('workspaces.rag.tasks.close_old_connections'),
            patch('workspaces.rag.service.ingest_workspace_document', side_effect=err),
        ):
            result = ingest_document_task.apply(args=[self.doc.pk]).get()

        self.assertFalse(result['ok'])
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.status, WorkspaceDocument.Status.FAILED)
        self.assertFalse(DocumentChunk.objects.filter(document=self.doc).exists())

    def test_max_retries_exhausted_marks_failed_and_purges_chunks(self):
        import tempfile

        from django.core.files.uploadedfile import SimpleUploadedFile
        from django.test import override_settings

        with tempfile.TemporaryDirectory() as tmp_media:
            with override_settings(MEDIA_ROOT=tmp_media):
                self.doc.file = SimpleUploadedFile('doc.txt', b'hello rag')
                self.doc.save(update_fields=['file'])
                with (
                    patch('workspaces.rag.tasks.close_old_connections'),
                    patch(
                        'workspaces.rag.ingest.extract_text_from_file',
                        side_effect=ConnectionError('ollama down'),
                    ),
                ):
                    with patch.object(ingest_document_task, 'max_retries', 0):
                        result = ingest_document_task.apply(args=[self.doc.pk]).get()

        self.assertFalse(result['ok'])
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.status, WorkspaceDocument.Status.FAILED)
        self.assertFalse(DocumentChunk.objects.filter(document=self.doc).exists())

    def test_is_permanent_http_error_distinguishes_4xx_from_5xx(self):
        import requests

        from workspaces.rag.tasks import _is_permanent_http_error

        err_404 = requests.HTTPError('not found', response=MagicMock(status_code=404))
        err_503 = requests.HTTPError('unavailable', response=MagicMock(status_code=503))
        self.assertTrue(_is_permanent_http_error(err_404))
        self.assertFalse(_is_permanent_http_error(err_503))
        self.assertFalse(_is_permanent_http_error(ConnectionError('down')))

    def test_run_fallback_ingest_closes_connections_on_error(self):
        with (
            patch(
                'workspaces.rag.tasks.ingest_document_by_id',
                side_effect=RuntimeError('boom'),
            ),
            patch('workspaces.rag.tasks.connections.close_all') as mock_close_all,
        ):
            with self.assertRaises(RuntimeError):
                _run_fallback_ingest(42, 'req-1')
        mock_close_all.assert_called_once()

    def test_get_fallback_ingest_pool_recreates_on_pid_change(self):
        import workspaces.rag.tasks as tasks_mod

        orig_pool = tasks_mod._FALLBACK_INGEST_POOL
        orig_pid = tasks_mod._FALLBACK_POOL_PID
        tasks_mod._FALLBACK_INGEST_POOL = None
        tasks_mod._FALLBACK_POOL_PID = None
        created = []
        try:
            with patch('workspaces.rag.tasks.os.getpid', side_effect=[1001, 1001, 1002]):
                p1 = tasks_mod._get_fallback_ingest_pool()
                created.append(p1)
                p2 = tasks_mod._get_fallback_ingest_pool()
                self.assertIs(p1, p2)
                p3 = tasks_mod._get_fallback_ingest_pool()
                created.append(p3)
                self.assertIsNot(p1, p3)
        finally:
            for pool in created:
                pool.shutdown(wait=False)
            tasks_mod._FALLBACK_INGEST_POOL = orig_pool
            tasks_mod._FALLBACK_POOL_PID = orig_pid
