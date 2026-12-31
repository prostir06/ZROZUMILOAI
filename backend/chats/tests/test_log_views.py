"""API-тести Chats Info (workspace chat logs)."""
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from chats.models import WorkspaceChatLog
from workspaces.models import Workspace

User = get_user_model()


class WorkspaceChatLogApiTests(APITestCase):
    """Тести admin API для Chats Info."""

    def setUp(self):
        """Admin, звичайний user та тестові логи."""
        self.admin = User.objects.create_user(
            username='admin',
            password='pass',
            is_staff=True,
        )
        self.user = User.objects.create_user(username='user', password='pass')
        self.workspace = Workspace.objects.create(
            name='support',
            model_names=['llama3'],
        )
        self.log = WorkspaceChatLog.objects.create(
            sent_by='student',
            workspace=self.workspace,
            prompt='Допоможіть',
            response='З радістю',
        )
        self.list_url = reverse('workspace_chat_logs')
        self.export_url = reverse('workspace_chat_logs_export')
        self.clear_url = reverse('workspace_chat_logs_clear')
        self.detail_url = reverse(
            'workspace_chat_log_detail',
            kwargs={'log_id': self.log.pk},
        )

    def test_list_requires_admin(self):
        """Звичайний користувач не бачить логи."""
        self.client.force_authenticate(user=self.user)
        response = self.client.get(self.list_url)
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_admin_lists_logs(self):
        """Admin отримує пагінований список записів."""
        self.client.force_authenticate(user=self.admin)
        response = self.client.get(self.list_url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['count'], 1)
        self.assertEqual(len(response.data['results']), 1)
        self.assertEqual(response.data['results'][0]['prompt'], 'Допоможіть')
        self.assertIn('limit', response.data)
        self.assertIn('offset', response.data)

    def test_admin_filters_needs_handoff(self):
        """Фільтр needs_handoff=1 повертає лише ескалації."""
        WorkspaceChatLog.objects.create(
            sent_by='student',
            workspace=self.workspace,
            prompt='Handoff',
            response='Escalated',
            needs_handoff=True,
        )
        self.client.force_authenticate(user=self.admin)
        response = self.client.get(f'{self.list_url}?needs_handoff=1')
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['count'], 1)
        self.assertTrue(response.data['results'][0]['needs_handoff'])

    def test_admin_deletes_log(self):
        """Admin видаляє один запис."""
        self.client.force_authenticate(user=self.admin)
        response = self.client.delete(self.detail_url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertFalse(WorkspaceChatLog.objects.filter(pk=self.log.pk).exists())

    def test_delete_missing_log_returns_404(self):
        """Видалення неіснуючого запису → 404."""
        self.client.force_authenticate(user=self.admin)
        url = reverse('workspace_chat_log_detail', kwargs={'log_id': 99999})
        response = self.client.delete(url)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_admin_clears_logs(self):
        """Admin очищає всі записи."""
        self.client.force_authenticate(user=self.admin)
        response = self.client.delete(self.clear_url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(WorkspaceChatLog.objects.count(), 0)

    def test_export_csv(self):
        """Експорт CSV через export_format (не format — конфлікт DRF)."""
        self.client.force_authenticate(user=self.admin)
        response = self.client.get(f'{self.export_url}?export_format=csv')
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn('text/csv', response['Content-Type'])
        content = b''.join(response.streaming_content).decode('utf-8')
        self.assertIn('sent_by', content)
        self.assertIn('student', content)

    def test_export_json_default(self):
        """Експорт JSON за замовчуванням."""
        self.client.force_authenticate(user=self.admin)
        response = self.client.get(self.export_url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn('application/json', response['Content-Type'])

    def test_drf_format_param_causes_not_found(self):
        """
        DRF резервує query «format» — без export_format можливий 404.
        """
        self.client.force_authenticate(user=self.admin)
        response = self.client.get(f'{self.export_url}?format=csv')
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_admin_patch_feedback_and_handoff(self):
        """Admin PATCH оновлює feedback і needs_handoff."""
        self.client.force_authenticate(user=self.admin)
        response = self.client.patch(
            self.detail_url,
            {'feedback': 'down', 'needs_handoff': True},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.log.refresh_from_db()
        self.assertEqual(self.log.feedback, 'down')
        self.assertTrue(self.log.needs_handoff)
        self.assertIn('needs_handoff', response.data)
        self.assertIn('feedback', response.data)

    def test_admin_patch_invalid_feedback(self):
        """Невалідний feedback → 400."""
        self.client.force_authenticate(user=self.admin)
        response = self.client.patch(
            self.detail_url,
            {'feedback': 'maybe'},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_list_includes_feedback_fields(self):
        """Список містить поля feedback/needs_handoff."""
        self.log.feedback = 'up'
        self.log.needs_handoff = True
        self.log.save(update_fields=['feedback', 'needs_handoff'])
        self.client.force_authenticate(user=self.admin)
        response = self.client.get(self.list_url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['results'][0]['feedback'], 'up')
        self.assertTrue(response.data['results'][0]['needs_handoff'])

    def test_filter_by_workspace_id(self):
        """Фільтр workspace_id повертає логи лише вказаного простору."""
        other_ws = Workspace.objects.create(name='other', model_names=['llama3'])
        WorkspaceChatLog.objects.create(
            sent_by='student_2',
            workspace=other_ws,
            prompt='Інший простір',
            response='Відповідь',
        )
        self.client.force_authenticate(user=self.admin)
        response = self.client.get(f'{self.list_url}?workspace_id={other_ws.pk}')
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['count'], 1)
        self.assertEqual(response.data['results'][0]['prompt'], 'Інший простір')

    def test_filter_by_is_resolved(self):
        """Фільтр is_resolved повертає вирішені або невирішені логи."""
        resolved_log = WorkspaceChatLog.objects.create(
            sent_by='student',
            workspace=self.workspace,
            prompt='Вирішено',
            response='Так',
            is_resolved=True,
            resolved_at=timezone.now(),
        )
        self.client.force_authenticate(user=self.admin)

        # Filter is_resolved=true
        resp_true = self.client.get(f'{self.list_url}?is_resolved=true')
        self.assertEqual(resp_true.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_true.data['count'], 1)
        self.assertEqual(resp_true.data['results'][0]['id'], resolved_log.id)

        # Filter is_resolved=false
        resp_false = self.client.get(f'{self.list_url}?is_resolved=false')
        self.assertEqual(resp_false.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_false.data['count'], 1)
        self.assertEqual(resp_false.data['results'][0]['id'], self.log.id)

    def test_filter_by_date_range(self):
        """Фільтр range (today, 7d, 30d) відтинає старі записи."""
        old_log = WorkspaceChatLog.objects.create(
            sent_by='student',
            workspace=self.workspace,
            prompt='40 днів тому',
            response='Старе',
        )
        WorkspaceChatLog.objects.filter(pk=old_log.pk).update(
            created_at=timezone.now() - timedelta(days=40)
        )

        self.client.force_authenticate(user=self.admin)

        # 30d should exclude 40d old log
        resp_30d = self.client.get(f'{self.list_url}?range=30d')
        self.assertEqual(resp_30d.status_code, status.HTTP_200_OK)
        ids = [item['id'] for item in resp_30d.data['results']]
        self.assertNotIn(old_log.id, ids)
        self.assertIn(self.log.id, ids)

    def test_filter_by_channel_and_serializer_exposes_channel(self):
        """Фільтр ?channel= відбирає лише записи відповідного каналу, а API повертає поле channel."""
        tg_log = WorkspaceChatLog.objects.create(
            sent_by='@student (@help_bot)',
            channel='telegram',
            workspace=self.workspace,
            prompt='TG prompt',
            response='TG response',
        )
        widget_log = WorkspaceChatLog.objects.create(
            sent_by='Widget (Site)',
            channel='widget',
            workspace=self.workspace,
            prompt='Widget prompt',
            response='Widget response',
        )
        self.client.force_authenticate(user=self.admin)

        resp_tg = self.client.get(f'{self.list_url}?channel=telegram')
        self.assertEqual(resp_tg.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_tg.data['count'], 1)
        self.assertEqual(resp_tg.data['results'][0]['id'], tg_log.id)
        self.assertEqual(resp_tg.data['results'][0]['channel'], 'telegram')

        resp_widget = self.client.get(f'{self.list_url}?channel=widget')
        self.assertEqual(resp_widget.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_widget.data['count'], 1)
        self.assertEqual(resp_widget.data['results'][0]['id'], widget_log.id)
        self.assertEqual(resp_widget.data['results'][0]['channel'], 'widget')

        resp_web = self.client.get(f'{self.list_url}?channel=web')
        self.assertEqual(resp_web.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_web.data['count'], 1)
        self.assertEqual(resp_web.data['results'][0]['id'], self.log.id)
        self.assertEqual(resp_web.data['results'][0]['channel'], 'web')

        # Невідоме значення channel ігнорується (повертаються всі записи)
        resp_invalid = self.client.get(f'{self.list_url}?channel=sms')
        self.assertEqual(resp_invalid.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_invalid.data['count'], 3)

    def test_analysis_endpoint_accepts_non_dict_json_body(self):
        """Не-dict JSON body у POST /logs/analysis/ не викликає AttributeError."""
        WorkspaceChatLog.objects.all().delete()
        self.client.force_authenticate(user=self.admin)
        url = reverse('workspace_chat_logs_analysis')
        response = self.client.post(url, ['not', 'a', 'dict'], format='json')
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['total'], 0)

    def test_handoff_count_admin_curator_and_student(self):
        """GET /logs/handoff-count/: адмін бачить усі, куратор — свої workspace, студент — 403."""
        curator = User.objects.create_user(username='curator', password='pass')
        self.workspace.curators.add(curator)
        other_ws = Workspace.objects.create(name='other', model_names=['llama3'])

        # Unresolved handoff in curated workspace (counts for admin & curator)
        WorkspaceChatLog.objects.create(
            sent_by='student',
            workspace=self.workspace,
            prompt='Потрібна людина 1',
            response='Ок',
            needs_handoff=True,
            is_resolved=False,
        )
        # Resolved handoff in curated workspace (excluded for both)
        WorkspaceChatLog.objects.create(
            sent_by='student',
            workspace=self.workspace,
            prompt='Вже вирішено',
            response='Ок',
            needs_handoff=True,
            is_resolved=True,
            resolved_at=timezone.now(),
        )
        # Unresolved handoff in other workspace (counts for admin only)
        WorkspaceChatLog.objects.create(
            sent_by='student',
            workspace=other_ws,
            prompt='Потрібна людина 2',
            response='Ок',
            needs_handoff=True,
            is_resolved=False,
        )
        # self.log has needs_handoff=False (excluded for both)

        url = reverse('workspace_chat_logs_handoff_count')

        self.client.force_authenticate(user=self.admin)
        admin_resp = self.client.get(url)
        self.assertEqual(admin_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(admin_resp.data, {'count': 2})

        self.client.force_authenticate(user=curator)
        curator_resp = self.client.get(url)
        self.assertEqual(curator_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(curator_resp.data, {'count': 1})

        self.client.force_authenticate(user=self.user)
        student_resp = self.client.get(url)
        self.assertEqual(student_resp.status_code, status.HTTP_403_FORBIDDEN)

    def test_admin_and_curator_patch_is_resolved(self):
        """Admin і куратор можуть позначати handoff вирішеним і повертати назад."""
        curator = User.objects.create_user(username='curator_resolve', password='pass')
        self.workspace.curators.add(curator)
        self.log.needs_handoff = True
        self.log.save(update_fields=['needs_handoff'])

        # Admin resolves
        self.client.force_authenticate(user=self.admin)
        resolve_resp = self.client.patch(
            self.detail_url,
            {'is_resolved': True},
            format='json',
        )
        self.assertEqual(resolve_resp.status_code, status.HTTP_200_OK)
        self.log.refresh_from_db()
        self.assertTrue(self.log.is_resolved)
        self.assertIsNotNone(self.log.resolved_at)
        self.assertTrue(resolve_resp.data['is_resolved'])
        self.assertIsNotNone(resolve_resp.data['resolved_at'])

        # Curator reopens
        self.client.force_authenticate(user=curator)
        reopen_resp = self.client.patch(
            self.detail_url,
            {'is_resolved': False},
            format='json',
        )
        self.assertEqual(reopen_resp.status_code, status.HTTP_200_OK)
        self.log.refresh_from_db()
        self.assertFalse(self.log.is_resolved)
        self.assertIsNone(self.log.resolved_at)
        self.assertFalse(reopen_resp.data['is_resolved'])
        self.assertIsNone(reopen_resp.data['resolved_at'])

        # Curator resolves
        curator_resolve = self.client.patch(
            self.detail_url,
            {'is_resolved': True},
            format='json',
        )
        self.assertEqual(curator_resolve.status_code, status.HTTP_200_OK)
        self.log.refresh_from_db()
        self.assertTrue(self.log.is_resolved)
        self.assertIsNotNone(self.log.resolved_at)

    def test_patch_invalid_is_resolved_returns_400(self):
        """Невалідне значення is_resolved у PATCH → 400."""
        self.client.force_authenticate(user=self.admin)
        response = self.client.patch(
            self.detail_url,
            {'is_resolved': 'maybe'},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_feedback_endpoint_ignores_is_resolved(self):
        """POST /logs/<id>/feedback/ ігнорує is_resolved."""
        student_log = WorkspaceChatLog.objects.create(
            user=self.user,
            sent_by='user',
            workspace=self.workspace,
            prompt='Питання',
            response='Відповідь',
            needs_handoff=True,
            is_resolved=False,
        )
        feedback_url = reverse(
            'workspace_chat_log_feedback',
            kwargs={'log_id': student_log.pk},
        )
        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            feedback_url,
            {'feedback': 'up', 'is_resolved': True},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        student_log.refresh_from_db()
        self.assertEqual(student_log.feedback, 'up')
        self.assertFalse(student_log.is_resolved)
        self.assertIsNone(student_log.resolved_at)

    def test_huge_pagination_offset_returns_empty_results_without_overflow(self):
        """Величезний offset (> int64 max) не викликає HTTP 500 OverflowError."""
        self.client.force_authenticate(user=self.admin)
        response = self.client.get(
            reverse('workspace_chat_logs'),
            {'limit': 50, 'offset': '99999999999999999999'},
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['results'], [])

    @patch('chats.tasks.acquire_ollama_slot')
    @patch('chats.tasks.analyze_chat_table')
    @patch('chats.tasks.resolve_provider')
    def test_analysis_uses_openai_compat_provider_for_workspace_id_without_ollama_slot(
        self,
        mock_resolve_provider,
        mock_analyze,
        mock_acquire_slot,
    ):
        from django.test import override_settings
        from llm.base import LLMProviderError

        ws = Workspace.objects.create(
            name='OpenAI WS',
            llm_provider=Workspace.LLMProvider.OPENAI_COMPAT,
            openai_base_url='https://api.example.com/v1',
            model_names=['gpt-4o-mini'],
        )
        WorkspaceChatLog.objects.create(
            sent_by='student',
            workspace=ws,
            prompt='Питання про курс',
            response='Відповідь',
        )
        provider = mock_resolve_provider.return_value
        provider.list_models.return_value = {'models': [{'name': 'gpt-4o-mini'}]}
        mock_analyze.return_value = {'total': 1, 'summary': 'ok', 'courses': []}

        self.client.force_authenticate(user=self.admin)
        url = reverse('workspace_chat_logs_analysis')

        with override_settings(CELERY_TASK_ALWAYS_EAGER=True):
            resp_ok = self.client.post(url, {'workspace_id': ws.id}, format='json')
        self.assertEqual(resp_ok.status_code, status.HTTP_202_ACCEPTED)
        self.assertEqual(resp_ok.data['status'], 'completed')
        self.assertEqual(resp_ok.data['result']['summary'], 'ok')
        mock_resolve_provider.assert_called_once_with(ws)
        mock_acquire_slot.assert_not_called()

        provider.list_models.side_effect = LLMProviderError('down')
        with override_settings(CELERY_TASK_ALWAYS_EAGER=True):
            resp_fail = self.client.post(url, {'workspace_id': ws.id}, format='json')
        self.assertEqual(resp_fail.status_code, status.HTTP_202_ACCEPTED)
        self.assertEqual(resp_fail.data['status'], 'failed')
        self.assertEqual(resp_fail.data['error'], 'LLM-сервер недоступний')


