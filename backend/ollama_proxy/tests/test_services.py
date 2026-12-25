"""Unit-тести для OllamaService."""
import json
from unittest.mock import MagicMock, patch

import requests
from django.test import SimpleTestCase, override_settings

from ollama_proxy.services import OllamaService


@override_settings(OLLAMA_BASE_URL='http://ollama:11434')
class OllamaServiceTests(SimpleTestCase):
    """Тести HTTP-клієнта Ollama."""

    def test_base_url_strips_trailing_slash(self):
        """Завершальний слеш у base_url видаляється."""
        service = OllamaService(base_url='http://localhost:11434/')
        self.assertEqual(service.base_url, 'http://localhost:11434')

    @patch.object(requests.Session, 'request')
    def test_list_models_parses_json(self, mock_request):
        """list_models повертає розпарсений JSON."""
        mock_response = MagicMock()
        mock_response.json.return_value = {'models': [{'name': 'llama3'}]}
        mock_response.raise_for_status = MagicMock()
        mock_request.return_value = mock_response

        service = OllamaService()
        data = service.list_models()

        self.assertEqual(data['models'][0]['name'], 'llama3')
        mock_request.assert_called_once()

    @patch.object(requests.Session, 'request')
    def test_health_returns_false_on_network_error(self, mock_request):
        """health() повертає False та логує попередження при мережевій помилці."""
        mock_request.side_effect = requests.ConnectionError('down')
        service = OllamaService()
        with self.assertLogs('ollama_proxy.services', level='WARNING') as captured:
            self.assertFalse(service.health())
        self.assertTrue(any('Ollama health check failed' in msg for msg in captured.output))

    @patch.object(requests.Session, 'request')
    def test_parse_json_raises_on_invalid_body(self, mock_request):
        """parse_json викликає RequestException для некоректного JSON."""
        mock_response = MagicMock()
        mock_response.json.side_effect = json.JSONDecodeError('err', 'doc', 0)
        service = OllamaService()

        with self.assertRaises(requests.RequestException):
            service.parse_json(mock_response)

    @patch.object(requests.Session, 'request')
    def test_embed_batch_posts_to_api_embed(self, mock_request):
        """embed_batch викликає POST /api/embed і повертає список векторів."""
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.json.return_value = {
            'embeddings': [[0.1, 0.2], [0.3, 0.4]],
        }
        mock_request.return_value = mock_response

        service = OllamaService()
        vectors = service.embed_batch('nomic-embed-text', ['перший', 'другий'])

        self.assertEqual(vectors, [[0.1, 0.2], [0.3, 0.4]])
        mock_request.assert_called_once_with(
            'POST',
            'http://ollama:11434/api/embed',
            timeout=(5.0, 180.0),
            json={'model': 'nomic-embed-text', 'input': ['перший', 'другий']},
        )

    @patch.object(requests.Session, 'request')
    def test_embed_batch_falls_back_to_legacy_embeddings_on_404(self, mock_request):
        """При HTTP 404 на /api/embed виконується fallback на /api/embeddings."""
        not_found = MagicMock()
        not_found.status_code = 404

        legacy_ok = MagicMock()
        legacy_ok.status_code = 200
        legacy_ok.json.return_value = {'embedding': [0.5, 0.6]}

        mock_request.side_effect = [not_found, legacy_ok]

        service = OllamaService()
        vectors = service.embed_batch('nomic-embed-text', ['текст'])

        self.assertEqual(vectors, [[0.5, 0.6]])
        self.assertEqual(mock_request.call_count, 2)

    @patch.object(requests.Session, 'request')
    def test_delete_model_handles_empty_200_body(self, mock_request):
        """delete_model повертає статус deleted для порожнього тіла 200 OK від Ollama."""
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.content = b''
        mock_request.return_value = mock_response

        service = OllamaService()
        result = service.delete_model('gemma3')

        self.assertEqual(result, {'status': 'deleted', 'name': 'gemma3'})

    @patch.object(requests.Session, 'request')
    def test_delete_model_parses_json_when_body_present(self, mock_request):
        """delete_model парсить JSON, якщо Ollama повернув непустий payload."""
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.content = b'{"status":"ok"}'
        mock_response.json.return_value = {'status': 'ok'}
        mock_request.return_value = mock_response

        service = OllamaService()
        result = service.delete_model('gemma3')

        self.assertEqual(result, {'status': 'ok'})

    def test_shared_session_configures_gevent_pool_size(self):
        """get_shared_ollama_session монтує HTTPAdapter з pool_maxsize=64."""
        from ollama_proxy.services import get_shared_ollama_session

        session = get_shared_ollama_session()
        adapter = session.get_adapter('http://ollama:11434')
        self.assertEqual(adapter._pool_maxsize, 64)

    @patch.object(requests.Session, 'request')
    def test_stream_methods_close_response_on_http_error(self, mock_request):
        """chat() та pull_model() закривають streaming response при HTTP 500."""
        bad_response = MagicMock()
        bad_response.status_code = 500
        bad_response.ok = False
        bad_response.text = 'server error'
        bad_response.json.return_value = {'error': 'server error'}
        mock_request.return_value = bad_response

        service = OllamaService()
        with self.assertRaises(requests.RequestException):
            service.chat('gemma3', [{'role': 'user', 'content': 'Hi'}], stream=True)
        bad_response.close.assert_called_once()

        bad_response.close.reset_mock()
        with self.assertRaises(requests.RequestException):
            service.pull_model('gemma3')
        bad_response.close.assert_called_once()

    @patch.object(requests.Session, 'request')
    def test_embed_batch_rejects_malformed_vectors(self, mock_request):
        """embed_batch відхиляє не-список або порожні/різні за кількістю вектори."""
        service = OllamaService()
        for bad_payload in (
            {'embeddings': 'not-a-list'},
            {'embeddings': [[0.1, 0.2]]},  # expected 2 vectors for 2 texts
        ):
            mock_resp = MagicMock()
            mock_resp.status_code = 200
            mock_resp.json.return_value = bad_payload
            mock_request.return_value = mock_resp
            with self.assertRaises(requests.RequestException):
                service.embed_batch('nomic-embed-text', ['a', 'b'])

