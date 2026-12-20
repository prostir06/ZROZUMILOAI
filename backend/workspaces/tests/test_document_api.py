"""API-тести документів workspace: upload schedule, retry, rag-stats."""
import tempfile
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework import status
from rest_framework.test import APIClient

from workspaces.models import Workspace, WorkspaceDocument

User = get_user_model()


class WorkspaceDocumentApiTests(TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls._temp_media = tempfile.TemporaryDirectory()
        cls._media_override = override_settings(MEDIA_ROOT=cls._temp_media.name)
        cls._media_override.enable()

    @classmethod
    def tearDownClass(cls):
        cls._media_override.disable()
        cls._temp_media.cleanup()
        super().tearDownClass()

    def setUp(self):
        self.admin = User.objects.create_superuser(
            username='admin_docs',
            email='admin@example.com',
            password='pass',
        )
        self.user = User.objects.create_user(username='user_docs', password='pass')
        self.workspace = Workspace.objects.create(
            name='Docs WS',
            model_names=['llama3'],
        )
        self.client = APIClient()

    @patch('workspaces.document_views.schedule_document_ingest')
    def test_upload_schedules_ingest(self, mock_schedule):
        self.client.force_authenticate(user=self.admin)
        uploaded = SimpleUploadedFile(
            'faq.txt',
            b'Hello RAG document',
            content_type='text/plain',
        )
        response = self.client.post(
            f'/api/workspaces/{self.workspace.pk}/documents/',
            {'file': uploaded},
            format='multipart',
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data['status'], 'processing')
        mock_schedule.assert_called_once()

    @patch(
        'workspaces.document_views.schedule_document_ingest',
        side_effect=RuntimeError('broker down'),
    )
    def test_upload_marks_failed_when_schedule_raises(self, _mock_schedule):
        self.client.force_authenticate(user=self.admin)
        uploaded = SimpleUploadedFile(
            'faq.txt',
            b'Hello',
            content_type='text/plain',
        )
        response = self.client.post(
            f'/api/workspaces/{self.workspace.pk}/documents/',
            {'file': uploaded},
            format='multipart',
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data['status'], 'failed')
        self.assertIn('індексацію', response.data['error_message'])

    @patch('workspaces.document_views.schedule_document_ingest')
    def test_reindex_failed_documents(self, mock_schedule):
        self.client.force_authenticate(user=self.admin)
        doc = WorkspaceDocument.objects.create(
            workspace=self.workspace,
            original_filename='fail.txt',
            file=SimpleUploadedFile('fail.txt', b'data'),
            file_size=4,
            status=WorkspaceDocument.Status.FAILED,
            error_message='boom',
        )
        response = self.client.post(
            f'/api/workspaces/{self.workspace.pk}/rag-stats/',
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['count'], 1)
        self.assertIn(doc.pk, response.data['queued'])
        mock_schedule.assert_called_once_with(doc.pk)

    def test_upload_forbidden_for_non_admin(self):
        self.client.force_authenticate(user=self.user)
        uploaded = SimpleUploadedFile('faq.txt', b'x', content_type='text/plain')
        response = self.client.post(
            f'/api/workspaces/{self.workspace.pk}/documents/',
            {'file': uploaded},
            format='multipart',
        )
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    @patch('workspaces.document_views.schedule_document_ingest')
    def test_retry_failed_document(self, mock_schedule):
        self.client.force_authenticate(user=self.admin)
        document = WorkspaceDocument.objects.create(
            workspace=self.workspace,
            original_filename='fail.txt',
            file=SimpleUploadedFile('fail.txt', b'data'),
            file_size=4,
            status=WorkspaceDocument.Status.FAILED,
            error_message='boom',
        )
        response = self.client.post(
            f'/api/workspaces/{self.workspace.pk}/documents/{document.pk}/retry/',
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        document.refresh_from_db()
        self.assertEqual(document.status, WorkspaceDocument.Status.PROCESSING)
        mock_schedule.assert_called_once_with(document.pk)

    @patch('workspaces.document_views.schedule_document_ingest')
    def test_retry_processing_document_rejected(self, mock_schedule):
        """Повторний retry під час PROCESSING → 400 (ідемпотентність)."""
        self.client.force_authenticate(user=self.admin)
        document = WorkspaceDocument.objects.create(
            workspace=self.workspace,
            original_filename='busy.txt',
            file=SimpleUploadedFile('busy.txt', b'data'),
            file_size=4,
            status=WorkspaceDocument.Status.PROCESSING,
        )
        response = self.client.post(
            f'/api/workspaces/{self.workspace.pk}/documents/{document.pk}/retry/',
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        mock_schedule.assert_not_called()
        document.refresh_from_db()
        self.assertEqual(document.status, WorkspaceDocument.Status.PROCESSING)

    def test_rag_stats(self):
        self.client.force_authenticate(user=self.admin)
        WorkspaceDocument.objects.create(
            workspace=self.workspace,
            original_filename='ok.txt',
            file=SimpleUploadedFile('ok.txt', b'data'),
            file_size=4,
            status=WorkspaceDocument.Status.READY,
            chunk_count=3,
        )
        response = self.client.get(
            f'/api/workspaces/{self.workspace.pk}/rag-stats/',
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['documents_ready'], 1)
        self.assertEqual(response.data['chunks_total'], 3)

    def test_delete_document_succeeds_even_if_storage_file_delete_fails(self):
        """Видалення документа завершується успішно, навіть якщо файл не вдалося видалити з диску."""
        self.client.force_authenticate(user=self.admin)
        document = WorkspaceDocument.objects.create(
            workspace=self.workspace,
            original_filename='error_file.txt',
            file=SimpleUploadedFile('error_file.txt', b'data'),
            file_size=4,
            status=WorkspaceDocument.Status.READY,
        )

        with patch.object(document.file, 'delete', side_effect=Exception('Storage unavailable')):
            with patch('workspaces.models.WorkspaceDocument.objects.get', return_value=document):
                with self.captureOnCommitCallbacks(execute=True):
                    response = self.client.delete(
                        f'/api/workspaces/{self.workspace.pk}/documents/{document.pk}/',
                    )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertFalse(WorkspaceDocument.objects.filter(pk=document.pk).exists())

    def test_delete_document_does_not_delete_file_if_db_delete_fails(self):
        """Якщо document.delete() падає, файл у сховищі не видаляється."""
        self.client.force_authenticate(user=self.admin)
        document = WorkspaceDocument.objects.create(
            workspace=self.workspace,
            original_filename='keep_file.txt',
            file=SimpleUploadedFile('keep_file.txt', b'data'),
            file_size=4,
            status=WorkspaceDocument.Status.READY,
        )

        with patch.object(document.file, 'delete') as mock_file_delete:
            with patch.object(document, 'delete', side_effect=RuntimeError('DB failure')):
                with patch('workspaces.models.WorkspaceDocument.objects.get', return_value=document):
                    with self.captureOnCommitCallbacks(execute=True):
                        response = self.client.delete(
                            f'/api/workspaces/{self.workspace.pk}/documents/{document.pk}/',
                        )
        self.assertEqual(response.status_code, status.HTTP_500_INTERNAL_SERVER_ERROR)
        mock_file_delete.assert_not_called()

    def test_list_documents_supports_optional_limit_offset_pagination(self):
        self.client.force_authenticate(user=self.admin)
        for idx in range(2):
            WorkspaceDocument.objects.create(
                workspace=self.workspace,
                original_filename=f'doc_{idx}.txt',
                file=SimpleUploadedFile(f'doc_{idx}.txt', b'data'),
                file_size=4,
                status=WorkspaceDocument.Status.READY,
            )

        plain = self.client.get(f'/api/workspaces/{self.workspace.pk}/documents/')
        self.assertEqual(plain.status_code, status.HTTP_200_OK)
        self.assertIsInstance(plain.data, list)
        self.assertEqual(len(plain.data), 2)

        paginated = self.client.get(f'/api/workspaces/{self.workspace.pk}/documents/?limit=1')
        self.assertEqual(paginated.status_code, status.HTTP_200_OK)
        self.assertEqual(paginated.data['count'], 2)
        self.assertEqual(len(paginated.data['results']), 1)
