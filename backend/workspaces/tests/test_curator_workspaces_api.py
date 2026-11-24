"""Тести API керування workspace та RAG-документами для ролі куратора."""
import tempfile
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from workspaces.models import Workspace, WorkspaceDocument

User = get_user_model()


class CuratorWorkspacesApiTests(APITestCase):
    """Матриця прав доступу для admin, curator (свій/чужий), student і аноніма."""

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
        self.admin = User.objects.create_user(
            username='admin',
            password='password123',
            is_staff=True,
        )
        self.curator = User.objects.create_user(
            username='curator',
            password='password123',
        )
        self.student = User.objects.create_user(
            username='student',
            password='password123',
        )
        self.ws_own = Workspace.objects.create(
            name='Алгебра',
            system_prompt='Старий промпт',
            temperature=0.5,
            model_names=['gemma3:latest'],
            meilisearch_api_key='secret-key',
        )
        self.ws_own.curators.add(self.curator)
        self.ws_own.users.add(self.student)

        self.ws_other = Workspace.objects.create(
            name='Історія',
            model_names=['llama3:latest'],
        )

    def test_admin_assigns_curators_on_create_and_update(self):
        self.client.force_authenticate(user=self.admin)
        list_url = reverse('workspace_list_create')
        resp = self.client.post(
            list_url,
            {'name': 'Біологія', 'curator_ids': [self.curator.id]},
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(
            [c['username'] for c in resp.data['curators']],
            ['curator'],
        )

        detail_url = reverse('workspace_detail', kwargs={'workspace_id': resp.data['id']})
        patch_resp = self.client.patch(
            detail_url,
            {'curator_ids': []},
            format='json',
        )
        self.assertEqual(patch_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(patch_resp.data['curators'], [])

    def test_curator_lists_only_own_workspaces_without_admin_secrets(self):
        self.client.force_authenticate(user=self.curator)
        resp = self.client.get(reverse('workspace_list_create'))
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual([w['name'] for w in resp.data], ['Алгебра'])
        self.assertNotIn('meilisearch_api_key_set', resp.data[0])
        self.assertNotIn('users', resp.data[0])
        self.assertNotIn('curators', resp.data[0])
        self.assertNotIn('telegram_bots', resp.data[0])

    def test_curator_cannot_create_or_delete_workspace(self):
        self.client.force_authenticate(user=self.curator)
        create_resp = self.client.post(
            reverse('workspace_list_create'),
            {'name': 'Новий'},
            format='json',
        )
        self.assertEqual(create_resp.status_code, status.HTTP_403_FORBIDDEN)

        del_resp = self.client.delete(
            reverse('workspace_detail', kwargs={'workspace_id': self.ws_own.id}),
        )
        self.assertEqual(del_resp.status_code, status.HTTP_403_FORBIDDEN)

    def test_curator_patches_only_allowed_fields_and_blocks_foreign(self):
        self.client.force_authenticate(user=self.curator)
        own_url = reverse('workspace_detail', kwargs={'workspace_id': self.ws_own.id})
        resp = self.client.patch(
            own_url,
            {
                'system_prompt': 'Новий промпт курсу',
                'temperature': 0.3,
                'embed_greeting': 'Вітаю на курсі!',
                'embed_faq_questions': ['Питання 1', 'Питання 1', 'Питання 2'],
                'name': 'ЗЛАМАНО',
                'model_names': ['evil-model'],
                'user_ids': [],
                'curator_ids': [],
            },
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.ws_own.refresh_from_db()
        self.assertEqual(self.ws_own.system_prompt, 'Новий промпт курсу')
        self.assertEqual(self.ws_own.temperature, 0.3)
        self.assertEqual(self.ws_own.embed_greeting, 'Вітаю на курсі!')
        self.assertEqual(self.ws_own.embed_faq_questions, ['Питання 1', 'Питання 2'])
        self.assertEqual(self.ws_own.name, 'Алгебра')
        self.assertEqual(self.ws_own.model_names, ['gemma3:latest'])
        self.assertEqual(self.ws_own.users.count(), 1)
        self.assertEqual(self.ws_own.curators.count(), 1)

        other_url = reverse('workspace_detail', kwargs={'workspace_id': self.ws_other.id})
        self.assertEqual(self.client.get(other_url).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(
            self.client.patch(other_url, {'temperature': 0.2}, format='json').status_code,
            status.HTTP_403_FORBIDDEN,
        )

        missing_url = reverse('workspace_detail', kwargs={'workspace_id': 999999})
        self.assertEqual(self.client.get(missing_url).status_code, status.HTTP_404_NOT_FOUND)

    def test_student_forbidden_on_workspace_admin_endpoints(self):
        self.client.force_authenticate(user=self.student)
        self.assertEqual(
            self.client.get(reverse('workspace_list_create')).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.get(
                reverse('workspace_detail', kwargs={'workspace_id': self.ws_own.id}),
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.patch(
                reverse('workspace_detail', kwargs={'workspace_id': self.ws_own.id}),
                {'temperature': 0.1},
                format='json',
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )

    @patch('workspaces.document_views._queue_document_ingest', return_value=True)
    def test_curator_rag_documents_scoped_to_own_workspace(self, _mock_ingest):
        self.client.force_authenticate(user=self.curator)
        docs_url = reverse('workspace_documents', kwargs={'workspace_id': self.ws_own.id})
        stats_url = reverse('workspace_rag_stats', kwargs={'workspace_id': self.ws_own.id})

        upload = SimpleUploadedFile('notes.txt', b'Course notes content', content_type='text/plain')
        upload_resp = self.client.post(docs_url, {'file': upload}, format='multipart')
        self.assertEqual(upload_resp.status_code, status.HTTP_201_CREATED)
        doc_id = upload_resp.data['id']

        self.assertEqual(self.client.get(docs_url).status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.get(stats_url).status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.post(stats_url).status_code, status.HTTP_200_OK)

        WorkspaceDocument.objects.filter(pk=doc_id).update(status=WorkspaceDocument.Status.FAILED)
        retry_url = reverse(
            'workspace_document_retry',
            kwargs={'workspace_id': self.ws_own.id, 'document_id': doc_id},
        )
        self.assertEqual(self.client.post(retry_url).status_code, status.HTTP_200_OK)

        del_url = reverse(
            'workspace_document_delete',
            kwargs={'workspace_id': self.ws_own.id, 'document_id': doc_id},
        )
        self.assertEqual(self.client.delete(del_url).status_code, status.HTTP_200_OK)

        foreign_docs = reverse('workspace_documents', kwargs={'workspace_id': self.ws_other.id})
        self.assertEqual(self.client.get(foreign_docs).status_code, status.HTTP_403_FORBIDDEN)

        self.client.force_authenticate(user=self.student)
        self.assertEqual(self.client.get(docs_url).status_code, status.HTTP_403_FORBIDDEN)
