"""Тести обмеження Chats Info API для ролі куратора."""
import json
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from chats.models import WorkspaceChatLog
from workspaces.models import Workspace

User = get_user_model()


class CuratorChatLogsApiTests(APITestCase):
    """Куратор працює з логами лише призначених йому workspace."""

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
        self.ws_own = Workspace.objects.create(name='Курс Python')
        self.ws_own.curators.add(self.curator)
        self.ws_own.users.add(self.student)

        self.ws_other = Workspace.objects.create(name='Курс SQL')

        self.log_own = WorkspaceChatLog.objects.create(
            workspace=self.ws_own,
            user=self.student,
            sent_by='student',
            prompt='Своє питання',
            response='Своя відповідь',
            needs_handoff=True,
        )
        self.log_other = WorkspaceChatLog.objects.create(
            workspace=self.ws_other,
            sent_by='other_user',
            prompt='Чуже питання',
            response='Чужа відповідь',
        )

    def test_curator_list_and_export_scoped_to_own_workspaces(self):
        self.client.force_authenticate(user=self.curator)
        list_url = reverse('workspace_chat_logs')

        resp = self.client.get(list_url)
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data['count'], 1)
        self.assertEqual(resp.data['results'][0]['id'], self.log_own.id)

        # Підміна workspace_id не дає чужих логів
        spoof_resp = self.client.get(f'{list_url}?workspace_id={self.ws_other.id}')
        self.assertEqual(spoof_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(spoof_resp.data['count'], 0)

        export_resp = self.client.get(
            f"{reverse('workspace_chat_logs_export')}?export_format=json",
        )
        self.assertEqual(export_resp.status_code, status.HTTP_200_OK)
        body = b''.join(export_resp.streaming_content).decode('utf-8')
        self.assertIn('Своє питання', body)
        self.assertNotIn('Чуже питання', body)

        spoof_export = self.client.get(
            f"{reverse('workspace_chat_logs_export')}?export_format=json&workspace_id={self.ws_other.id}",
        )
        self.assertEqual(spoof_export.status_code, status.HTTP_200_OK)
        self.assertEqual(
            json.loads(b''.join(spoof_export.streaming_content).decode('utf-8')),
            [],
        )

    @patch('chats.tasks.release_ollama_slot')
    @patch('chats.tasks.acquire_ollama_slot', return_value='token-1')
    @patch('chats.tasks.OllamaProvider')
    def test_curator_analysis_scoped_to_own_workspaces(self, provider_cls, _acquire, release):
        from django.test import override_settings

        provider = MagicMock()
        provider.list_models.return_value = {'models': [{'name': 'qwen3:latest'}]}
        provider.chat.return_value = {
            'message': {
                'content': '{"summary":"Аналіз курсу","topics":[],"problems":[],"recommendations":[]}',
            },
        }
        provider_cls.return_value = provider

        self.client.force_authenticate(user=self.curator)
        analysis_url = reverse('workspace_chat_logs_analysis')

        # Аналіз без фільтра включає лише лог власного workspace
        with override_settings(CELERY_TASK_ALWAYS_EAGER=True):
            resp = self.client.post(analysis_url, {}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_202_ACCEPTED)
        self.assertEqual(resp.data['status'], 'completed')
        self.assertEqual(resp.data['result']['total'], 1)
        prompt_msg = provider.chat.call_args.args[1][1]['content']
        self.assertIn('Своє питання', prompt_msg)
        self.assertNotIn('Чуже питання', prompt_msg)
        release.assert_called_once_with('token-1')

        # Підміна workspace_id повертає порожній аналіз без виклику моделі
        provider.chat.reset_mock()
        spoof_resp = self.client.post(
            analysis_url,
            {'workspace_id': self.ws_other.id},
            format='json',
        )
        self.assertEqual(spoof_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(spoof_resp.data['total'], 0)
        provider.chat.assert_not_called()

    def test_curator_patch_own_log_allowed_but_foreign_orphan_and_delete_forbidden(self):
        self.client.force_authenticate(user=self.curator)
        own_url = reverse('workspace_chat_log_detail', kwargs={'log_id': self.log_own.id})
        other_url = reverse('workspace_chat_log_detail', kwargs={'log_id': self.log_other.id})
        orphan_url = reverse('workspace_chat_log_detail', kwargs={'log_id': 999999})

        patch_own = self.client.patch(
            own_url,
            {'feedback': 'up', 'needs_handoff': False},
            format='json',
        )
        self.assertEqual(patch_own.status_code, status.HTTP_200_OK)
        self.assertEqual(patch_own.data['feedback'], 'up')
        self.assertFalse(patch_own.data['needs_handoff'])

        self.assertEqual(
            self.client.patch(other_url, {'feedback': 'down'}, format='json').status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # Запис без workspace (orphan) недоступний для куратора
        orphan_qs = MagicMock()
        orphan_qs.get.return_value = SimpleNamespace(pk=999999, workspace=None)
        with patch('chats.log_views.WorkspaceChatLog.objects.select_related', return_value=orphan_qs):
            orphan_resp = self.client.patch(orphan_url, {'feedback': 'down'}, format='json')
        self.assertEqual(orphan_resp.status_code, status.HTTP_403_FORBIDDEN)

        self.assertEqual(self.client.delete(own_url).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(
            self.client.delete(reverse('workspace_chat_logs_clear')).status_code,
            status.HTTP_403_FORBIDDEN,
        )

    def test_student_forbidden_on_chat_logs_endpoints(self):
        self.client.force_authenticate(user=self.student)
        own_url = reverse('workspace_chat_log_detail', kwargs={'log_id': self.log_own.id})
        self.assertEqual(
            self.client.get(reverse('workspace_chat_logs')).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.get(reverse('workspace_chat_logs_export')).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.post(reverse('workspace_chat_logs_analysis'), {}, format='json').status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.patch(own_url, {'feedback': 'up'}, format='json').status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.delete(own_url).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.delete(reverse('workspace_chat_logs_clear')).status_code,
            status.HTTP_403_FORBIDDEN,
        )
