from unittest.mock import patch

import requests
from django.contrib.auth import get_user_model
from django.test import TestCase
from django.urls import reverse
from rest_framework.test import APIClient

User = get_user_model()


class OllamaHealthTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='health_user', password='pass')
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    @patch('ollama_proxy.views.OllamaProvider')
    def test_health_has_no_gemini(self, mock_provider_cls):
        mock_provider_cls.return_value.health.return_value = True
        mock_provider_cls.return_value.base_url = 'http://ollama:11434'
        response = self.client.get(reverse('ollama_health'))
        self.assertEqual(response.status_code, 200)
        self.assertNotIn('gemini', response.data)
        self.assertTrue(response.data['ollama']['connected'])
        self.assertNotIn('base_url', response.data)
        self.assertNotIn('base_url', response.data['ollama'])

    @patch('ollama_proxy.views.OllamaProvider')
    def test_health_includes_base_url_for_staff(self, mock_provider_cls):
        mock_provider_cls.return_value.health.return_value = True
        mock_provider_cls.return_value.base_url = 'http://ollama:11434'
        staff = User.objects.create_user(
            username='health_staff',
            password='pass',
            is_staff=True,
        )
        self.client.force_authenticate(staff)
        response = self.client.get(reverse('ollama_health'))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['base_url'], 'http://ollama:11434')
        self.assertEqual(response.data['ollama']['base_url'], 'http://ollama:11434')


class OllamaProxyErrorLoggingTests(TestCase):
    """Перевірка логування помилок Ollama у proxy views."""

    def setUp(self):
        self.admin = User.objects.create_superuser(
            username='ollama_admin',
            email='ollama_admin@example.com',
            password='pass',
        )
        self.client = APIClient()
        self.client.force_authenticate(self.admin)

    @patch('ollama_proxy.views.list_all_models')
    def test_model_list_logs_warning_and_returns_503(self, mock_list_models):
        mock_list_models.side_effect = requests.RequestException('ollama unreachable')
        with self.assertLogs('ollama_proxy.views', level='WARNING') as captured:
            response = self.client.get(reverse('ollama_models'))
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.data['error'], 'Не вдалося підключитися до Ollama')
        self.assertNotIn('ollama unreachable', response.data['error'])
        self.assertTrue(
            any('Failed to fetch Ollama model list' in msg for msg in captured.output),
        )

    @patch('ollama_proxy.views.OllamaService')
    def test_model_delete_logs_warning_and_returns_503(self, mock_service_cls):
        mock_service_cls.return_value.delete_model.side_effect = requests.RequestException(
            'delete timeout',
        )
        with self.assertLogs('ollama_proxy.views', level='WARNING') as captured:
            response = self.client.delete(
                reverse('ollama_delete'),
                {'name': 'llama3'},
                format='json',
            )
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.data['error'], 'Не вдалося видалити модель в Ollama')
        self.assertNotIn('delete timeout', response.data['error'])
        self.assertTrue(
            any('Failed to delete Ollama model llama3' in msg for msg in captured.output),
        )

    @patch('ollama_proxy.views.OllamaService')
    def test_model_pull_stream_logs_warning_and_yields_error(self, mock_service_cls):
        mock_service_cls.return_value.pull_model.side_effect = requests.RequestException(
            'pull connection reset',
        )
        response = self.client.post(
            reverse('ollama_pull'),
            {'name': 'llama3'},
            format='json',
        )
        with self.assertLogs('ollama_proxy.views', level='WARNING') as captured:
            body = b''.join(response.streaming_content).decode('utf-8')
        import json
        payload = json.loads(body.split('data: ', 1)[1].strip())
        self.assertEqual(payload['error'], 'Не вдалося завантажити модель з Ollama')
        self.assertNotIn('pull connection reset', body)
        self.assertTrue(
            any('Ollama model pull stream failed for llama3' in msg for msg in captured.output),
        )

    @patch('ollama_proxy.views.OllamaService')
    def test_model_pull_stream_skips_invalid_utf8_chunk(self, mock_service_cls):
        mock_resp = mock_service_cls.return_value.pull_model.return_value
        mock_resp.iter_lines.return_value = [
            b'\xff\xfeinvalid',
            b'{"status":"pulling"}',
        ]
        response = self.client.post(
            reverse('ollama_pull'),
            {'name': 'llama3'},
            format='json',
        )
        self.assertEqual(response['Cache-Control'], 'no-cache')
        self.assertEqual(response['X-Accel-Buffering'], 'no')
        body = b''.join(response.streaming_content).decode('utf-8')
        self.assertIn('{"status":"pulling"}', body)
        self.assertIn('{"status":"done"}', body)
        mock_resp.close.assert_called_once()

    @patch('ollama_proxy.views.OllamaService')
    def test_model_pull_stream_unexpected_error_yields_sse_error(self, mock_service_cls):
        def broken_iter():
            yield b'{"status":"starting"}'
            raise RuntimeError('stream corrupted')

        mock_resp = mock_service_cls.return_value.pull_model.return_value
        mock_resp.iter_lines.return_value = broken_iter()
        response = self.client.post(
            reverse('ollama_pull'),
            {'name': 'llama3'},
            format='json',
        )
        with self.assertLogs('ollama_proxy.views', level='ERROR') as captured:
            body = b''.join(response.streaming_content).decode('utf-8')
        self.assertIn('"error"', body)
        self.assertTrue(
            any('Unexpected error in Ollama model pull stream for llama3' in msg for msg in captured.output),
        )
        mock_resp.close.assert_called_once()

    @patch('ollama_proxy.views.resolve_workspace_for_chat', return_value=None)
    @patch('ollama_proxy.views.run_chat')
    def test_chat_view_treats_string_false_stream_as_false(self, mock_run_chat, _mock_ws):
        from rest_framework.response import Response as DrfResponse
        mock_run_chat.return_value = DrfResponse({'ok': True})

        response = self.client.post(
            reverse('ollama_chat'),
            {
                'model': 'llama3',
                'messages': [{'role': 'user', 'content': 'Hi'}],
                'stream': 'false',
            },
            format='json',
        )

        self.assertEqual(response.status_code, 200)
        self.assertFalse(mock_run_chat.call_args.kwargs['stream'])
