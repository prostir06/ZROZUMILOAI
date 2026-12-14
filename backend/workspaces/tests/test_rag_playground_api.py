"""Тести API тестового RAG-пошуку (RAG Playground) для workspace."""
from unittest.mock import patch

from django.conf import settings
from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from workspaces.models import Workspace

User = get_user_model()


class WorkspaceRagSearchApiTests(APITestCase):
    """Перевірка POST /api/workspaces/<id>/rag-search/."""

    def setUp(self):
        self.admin = User.objects.create_user(
            username='rag_admin',
            password='password123',
            is_staff=True,
        )
        self.curator = User.objects.create_user(
            username='rag_curator',
            password='password123',
        )
        self.student = User.objects.create_user(
            username='rag_student',
            password='password123',
        )
        self.ws_own = Workspace.objects.create(
            name='Курс Python',
            model_names=['gemma3:latest'],
            search_source=Workspace.SearchSource.INTERNAL,
        )
        self.ws_own.curators.add(self.curator)
        self.ws_own.users.add(self.student)

        self.ws_other = Workspace.objects.create(
            name='Чужий курс',
            model_names=['gemma3:latest'],
            search_source=Workspace.SearchSource.HYBRID,
        )

    def _url(self, workspace_id):
        return reverse('workspace_rag_search', kwargs={'workspace_id': workspace_id})

    @patch('workspaces.document_views.search_workspace_context')
    def test_admin_rag_search_returns_normalized_results(self, mock_search):
        mock_search.return_value = [
            {
                'document_name': 'syllabus.pdf',
                'chunk_index': 2,
                'score': 0.87654321,
                'content': 'Основи Python та типи даних.',
            },
            {
                'source': 'Open edX Module 1',
                'chunk_index': None,
                'score': 0.5,
                'content': 'Вступ до курсу.',
            },
            {
                'score': None,
                'content': '',
            },
            {
                'document_name': 'bad-score.txt',
                'score': 'not-a-number',
                'content': 'Текст',
            },
            {
                'document_name': 'nan-score.txt',
                'score': float('nan'),
                'content': 'Текст 2',
            },
        ]

        self.client.force_authenticate(user=self.admin)
        resp = self.client.post(
            self._url(self.ws_other.id),
            {'query': '  типи даних  ', 'top_k': 5},
            format='json',
        )

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        mock_search.assert_called_once_with(self.ws_other, 'типи даних', top_k=5)
        self.assertEqual(resp.data['query'], 'типи даних')
        self.assertEqual(resp.data['top_k'], 5)
        self.assertEqual(resp.data['search_source'], Workspace.SearchSource.HYBRID)
        self.assertIsInstance(resp.data['elapsed_ms'], int)
        self.assertGreaterEqual(resp.data['elapsed_ms'], 0)
        self.assertEqual(
            resp.data['results'],
            [
                {
                    'document_name': 'syllabus.pdf',
                    'chunk_index': 2,
                    'score': 0.8765,
                    'content': 'Основи Python та типи даних.',
                },
                {
                    'document_name': 'Open edX Module 1',
                    'chunk_index': None,
                    'score': 0.5,
                    'content': 'Вступ до курсу.',
                },
                {
                    'document_name': 'Джерело',
                    'chunk_index': None,
                    'score': 0.0,
                    'content': '',
                },
                {
                    'document_name': 'bad-score.txt',
                    'chunk_index': None,
                    'score': 0.0,
                    'content': 'Текст',
                },
                {
                    'document_name': 'nan-score.txt',
                    'chunk_index': None,
                    'score': 0.0,
                    'content': 'Текст 2',
                },
            ],
        )

    @patch('workspaces.document_views.search_workspace_context', return_value=[])
    def test_curator_can_search_assigned_workspace(self, mock_search):
        self.client.force_authenticate(user=self.curator)
        resp = self.client.post(
            self._url(self.ws_own.id),
            {'query': 'Дедлайн іспиту'},
            format='json',
        )

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        expected_top_k = max(1, min(int(settings.RAG_TOP_K), 20))
        mock_search.assert_called_once_with(
            self.ws_own,
            'Дедлайн іспиту',
            top_k=expected_top_k,
        )
        self.assertEqual(resp.data['top_k'], expected_top_k)
        self.assertEqual(resp.data['search_source'], Workspace.SearchSource.INTERNAL)
        self.assertEqual(resp.data['results'], [])

    def test_curator_blocked_on_unassigned_workspace_and_404_on_missing(self):
        self.client.force_authenticate(user=self.curator)
        foreign_resp = self.client.post(
            self._url(self.ws_other.id),
            {'query': 'Тест'},
            format='json',
        )
        self.assertEqual(foreign_resp.status_code, status.HTTP_403_FORBIDDEN)

        missing_resp = self.client.post(
            self._url(999999),
            {'query': 'Тест'},
            format='json',
        )
        self.assertEqual(missing_resp.status_code, status.HTTP_404_NOT_FOUND)

    def test_student_forbidden_and_unauthenticated_unauthorized(self):
        unauth_resp = self.client.post(
            self._url(self.ws_own.id),
            {'query': 'Тест'},
            format='json',
        )
        self.assertEqual(unauth_resp.status_code, status.HTTP_401_UNAUTHORIZED)

        self.client.force_authenticate(user=self.student)
        student_resp = self.client.post(
            self._url(self.ws_own.id),
            {'query': 'Тест'},
            format='json',
        )
        self.assertEqual(student_resp.status_code, status.HTTP_403_FORBIDDEN)

    def test_validation_rejects_empty_long_query_and_non_dict_body(self):
        self.client.force_authenticate(user=self.admin)
        url = self._url(self.ws_own.id)

        for payload in (
            {},
            {'query': ''},
            {'query': '   '},
            {'query': 123},
            {'query': 'a' * 1001},
        ):
            resp = self.client.post(url, payload, format='json')
            self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
            self.assertIn('error', resp.data)

        non_dict_resp = self.client.post(url, ['not', 'a', 'dict'], format='json')
        self.assertEqual(non_dict_resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('error', non_dict_resp.data)

    @patch('workspaces.document_views.search_workspace_context', return_value=[])
    def test_validation_top_k_invalid_boolean_and_clamping(self, mock_search):
        self.client.force_authenticate(user=self.admin)
        url = self._url(self.ws_own.id)

        for invalid_top_k in ('abc', True, False, 3.5, []):
            resp = self.client.post(
                url,
                {'query': 'Запит', 'top_k': invalid_top_k},
                format='json',
            )
            self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
            self.assertIn('error', resp.data)
        mock_search.assert_not_called()

        low_resp = self.client.post(
            url,
            {'query': 'Запит', 'top_k': 0},
            format='json',
        )
        self.assertEqual(low_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(low_resp.data['top_k'], 1)

        high_resp = self.client.post(
            url,
            {'query': 'Запит', 'top_k': 50},
            format='json',
        )
        self.assertEqual(high_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(high_resp.data['top_k'], 20)

    @patch(
        'workspaces.document_views.search_workspace_context',
        side_effect=RuntimeError('Vector DB down'),
    )
    def test_unexpected_search_error_returns_500(self, _mock_search):
        self.client.force_authenticate(user=self.admin)
        resp = self.client.post(
            self._url(self.ws_own.id),
            {'query': 'Запит'},
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_500_INTERNAL_SERVER_ERROR)
        self.assertIn('error', resp.data)
