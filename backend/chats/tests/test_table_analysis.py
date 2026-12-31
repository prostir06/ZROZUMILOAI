"""Аналіз таблиці Chats Info локальною моделлю."""
from unittest.mock import MagicMock, patch

import requests
from django.contrib.auth import get_user_model
from django.test import override_settings
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from chats.models import WorkspaceChatLog
from chats.table_analysis import analyze_chat_table, parse_model_analysis, pick_chat_model
from llm.admission import AdmissionUnavailable, OllamaBusy
from llm.base import LLMProviderError
from workspaces.models import Workspace

User = get_user_model()


class TableAnalysisParseTests(APITestCase):
    """Розбір відповіді моделі без виклику Ollama."""

    def test_pick_prefers_gemma3(self):
        name = pick_chat_model([
            {'name': 'ayushshah/qwen3-1.7b-chat:q4_k_m'},
            {'name': 'gemma3:latest'},
        ])
        self.assertEqual(name, 'gemma3:latest')

    def test_pick_skips_embedding_model(self):
        name = pick_chat_model([
            {'name': 'nomic-embed-text:latest'},
            {'name': 'gemma3:latest'},
        ])
        self.assertEqual(name, 'gemma3:latest')

    def test_parse_fenced_json(self):
        parsed = parse_model_analysis(
            '```json\n{"summary":"Коротко","topics":[{"title":"Сертифікат","detail":"Часто"}],'
            '"problems":["Немає матеріалу"],"recommendations":["Додати FAQ"]}\n```',
        )
        self.assertEqual(parsed['summary'], 'Коротко')
        self.assertEqual(parsed['topics'][0]['title'], 'Сертифікат')
        self.assertEqual(parsed['problems'], ['Немає матеріалу'])

    def test_parse_labeled_text(self):
        parsed = parse_model_analysis(
            'Висновок: Питають про сертифікат.\n'
            'Теми: Сертифікат — як його отримати\n'
            'Проблеми: Мало оцінок\n'
            'Рекомендації: Додати FAQ\n',
        )
        self.assertEqual(parsed['summary'], 'Питають про сертифікат.')
        self.assertEqual(parsed['topics'][0]['title'], 'Сертифікат')
        self.assertEqual(parsed['topics'][0]['detail'], 'як його отримати')
        self.assertEqual(parsed['recommendations'], ['Додати FAQ'])

    def test_echoed_table_json_is_not_the_summary(self):
        parsed = parse_model_analysis('{"total": 11, "rows": []}')
        self.assertEqual(parsed['summary'], '')

    def test_parse_plain_text_becomes_summary(self):
        parsed = parse_model_analysis('Студенти питають про реєстрацію.')
        self.assertIn('реєстрацію', parsed['summary'])
        self.assertEqual(parsed['topics'], [])


@override_settings(CELERY_TASK_ALWAYS_EAGER=True)
class WorkspaceChatLogAnalysisApiTests(APITestCase):
    """POST /api/chats/logs/analysis/ лише для admin."""

    def setUp(self):
        self.admin = User.objects.create_user(
            username='admin',
            password='pass',
            is_staff=True,
        )
        self.user = User.objects.create_user(username='user', password='pass')
        self.workspace = Workspace.objects.create(name='support', model_names=['llama3'])
        WorkspaceChatLog.objects.create(
            sent_by='student',
            workspace=self.workspace,
            prompt='Як отримати сертифікат?',
            response='У розділі Прогрес',
            feedback='up',
        )
        self.url = reverse('workspace_chat_logs_analysis')

    def test_requires_admin(self):
        self.client.force_authenticate(user=self.user)
        response = self.client.post(self.url, {}, format='json')
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_empty_table_does_not_call_model(self):
        WorkspaceChatLog.objects.all().delete()
        self.client.force_authenticate(user=self.admin)
        with patch('chats.tasks.OllamaProvider') as provider_cls:
            response = self.client.post(self.url, {}, format='json')
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['total'], 0)
        self.assertEqual(response.data['channels'], {'web': 0, 'telegram': 0, 'widget': 0})
        provider_cls.assert_not_called()

    @patch('chats.tasks.release_ollama_slot')
    @patch('chats.tasks.acquire_ollama_slot', return_value='token-1')
    @patch('chats.tasks.OllamaProvider')
    def test_returns_dashboard_from_local_model(self, provider_cls, _acquire, release):
        provider = MagicMock()
        provider.list_models.return_value = {'models': [{'name': 'qwen3:latest'}]}
        provider.chat.return_value = {
            'message': {
                'content': '{"summary":"Багато питань про сертифікат","topics":[],"problems":[],"recommendations":[]}',
            },
        }
        provider_cls.return_value = provider
        self.client.force_authenticate(user=self.admin)

        response = self.client.post(self.url, {}, format='json')

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED)
        self.assertEqual(response.data['status'], 'completed')
        result = response.data['result']
        self.assertEqual(result['model'], 'qwen3:latest')
        self.assertEqual(result['total'], 1)
        self.assertEqual(result['channels'], {'web': 1, 'telegram': 0, 'widget': 0})
        self.assertIn('сертифікат', result['summary'])
        provider.chat.assert_called_once()
        prompt_msg = provider.chat.call_args.args[1][1]['content']
        self.assertIn('Канали: Web=1, Telegram=0, Widget=0', prompt_msg)
        self.assertIn('- [web] Як отримати сертифікат?', prompt_msg)
        self.assertEqual(provider.chat.call_args.kwargs['options']['num_ctx'], 2048)
        release.assert_called_once_with('token-1')

        status_url = reverse(
            'workspace_chat_logs_analysis_status',
            kwargs={'task_id': response.data['task_id']},
        )
        poll_resp = self.client.get(status_url)
        self.assertEqual(poll_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(poll_resp.data['status'], 'completed')

    @patch('chats.tasks.acquire_ollama_slot', side_effect=OllamaBusy)
    @patch('chats.tasks.OllamaProvider')
    def test_busy_model_sets_failed_ollama_busy(self, provider_cls, _acquire):
        provider_cls.return_value.list_models.return_value = {
            'models': [{'name': 'qwen3:latest'}],
        }
        self.client.force_authenticate(user=self.admin)
        response = self.client.post(self.url, {}, format='json')
        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED)
        self.assertEqual(response.data['status'], 'failed')
        self.assertEqual(response.data['code'], 'ollama_busy')
        provider_cls.return_value.chat.assert_not_called()

    @patch('chats.tasks.release_ollama_slot')
    @patch('chats.tasks.acquire_ollama_slot', return_value='token-1')
    @patch('chats.tasks.OllamaProvider')
    def test_provider_error_sets_failed_and_releases_slot(self, provider_cls, _acquire, release):
        provider = MagicMock()
        provider.list_models.return_value = {'models': [{'name': 'qwen3:latest'}]}
        provider.chat.side_effect = LLMProviderError('down')
        provider_cls.return_value = provider
        self.client.force_authenticate(user=self.admin)

        response = self.client.post(self.url, {}, format='json')

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED)
        self.assertEqual(response.data['status'], 'failed')
        release.assert_called_once_with('token-1')

    @patch('chats.tasks.release_ollama_slot')
    @patch('chats.tasks.acquire_ollama_slot', side_effect=AdmissionUnavailable('redis down'))
    @patch('chats.tasks.OllamaProvider')
    def test_admission_unavailable_sets_failed(self, provider_cls, _acquire, release):
        provider_cls.return_value.list_models.return_value = {
            'models': [{'name': 'qwen3:latest'}],
        }
        self.client.force_authenticate(user=self.admin)

        response = self.client.post(self.url, {}, format='json')

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED)
        self.assertEqual(response.data['status'], 'failed')
        provider_cls.return_value.chat.assert_not_called()
        release.assert_called_once_with(None)

    @patch('chats.tasks.release_ollama_slot')
    @patch('chats.tasks.acquire_ollama_slot', return_value='token-1')
    @patch('chats.tasks.OllamaProvider')
    def test_request_exception_sets_failed_and_releases_slot(self, provider_cls, _acquire, release):
        provider = MagicMock()
        provider.list_models.return_value = {'models': [{'name': 'qwen3:latest'}]}
        provider.chat.side_effect = requests.RequestException('timeout')
        provider_cls.return_value = provider
        self.client.force_authenticate(user=self.admin)

        response = self.client.post(self.url, {}, format='json')

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED)
        self.assertEqual(response.data['status'], 'failed')
        release.assert_called_once_with('token-1')

    def test_status_endpoint_enforces_owner_for_curator_and_404_missing(self):
        from django.core.cache import cache

        curator_a = User.objects.create_user(username='cur_a', password='pw')
        curator_b = User.objects.create_user(username='cur_b', password='pw')
        ws_b = Workspace.objects.create(name='CurWS_B')
        self.workspace.curators.add(curator_a)
        ws_b.curators.add(curator_b)
        task_a_id = '11111111-1111-4111-8111-111111111111'
        missing_id = '22222222-2222-4222-8222-222222222222'
        cache.set(
            f'chat_analysis_task:{task_a_id}',
            {'status': 'pending', 'user_id': curator_a.id, 'result': None, 'error': '', 'code': ''},
            timeout=60,
        )
        url = reverse('workspace_chat_logs_analysis_status', kwargs={'task_id': task_a_id})

        self.client.force_authenticate(user=curator_b)
        self.assertEqual(self.client.get(url).status_code, status.HTTP_404_NOT_FOUND)

        self.client.force_authenticate(user=curator_a)
        self.assertEqual(self.client.get(url).status_code, status.HTTP_200_OK)

        missing_url = reverse(
            'workspace_chat_logs_analysis_status',
            kwargs={'task_id': missing_id},
        )
        self.assertEqual(self.client.get(missing_url).status_code, status.HTTP_404_NOT_FOUND)

        invalid_resp = self.client.get('/api/chats/logs/analysis/not-a-uuid/')
        self.assertEqual(invalid_resp.status_code, status.HTTP_404_NOT_FOUND)

    def test_filtered_chat_logs_supports_workspace_alias_and_rejects_bool(self):
        from chats.log_views import filtered_chat_logs

        self.assertEqual(
            filtered_chat_logs({'workspace': self.workspace.id}, user=self.admin).count(),
            1,
        )
        # bool не повинен інтерпретуватися як workspace_id=1
        ws_other = Workspace.objects.create(name='other', model_names=['llama3'])
        WorkspaceChatLog.objects.create(
            sent_by='student2',
            workspace=ws_other,
            prompt='Питання 2',
            response='Відповідь 2',
        )
        self.assertEqual(
            filtered_chat_logs({'workspace_id': True}, user=self.admin).count(),
            2,
        )

    def test_analysis_post_whitelists_filter_keys_before_delay(self):
        self.client.force_authenticate(user=self.admin)
        fake_res = MagicMock()
        fake_res.id = '33333333-3333-4333-8333-333333333333'
        with patch('chats.log_views.analyze_chat_table_task.delay', return_value=fake_res) as mock_delay:
            resp = self.client.post(
                self.url,
                {'workspace_id': self.workspace.id, 'evil_extra': 'drop_table'},
                format='json',
            )
        self.assertEqual(resp.status_code, status.HTTP_202_ACCEPTED)
        passed_params = mock_delay.call_args.args[0]
        self.assertEqual(passed_params, {'workspace_id': self.workspace.id})

    def test_analyze_chat_table_handles_non_dict_message_payload(self):
        provider = MagicMock()
        provider.chat.return_value = {'message': 'unexpected string payload'}
        logs = WorkspaceChatLog.objects.all()

        result = analyze_chat_table(logs, provider, 'qwen3:latest')

        self.assertEqual(result['total'], 1)
        self.assertEqual(result['summary'], '')
