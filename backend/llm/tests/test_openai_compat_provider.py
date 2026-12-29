"""Unit-тести для OpenAICompatibleProvider (vLLM / LiteLLM / SSRF-захист)."""
import json
from unittest.mock import MagicMock, patch

import requests
from django.test import SimpleTestCase, override_settings
from urllib3.exceptions import NewConnectionError

from llm.base import LLMProviderError
from llm.openai_compat_provider import (
    OpenAICompatibleProvider,
    _connect_validated_socket,
    _OpenAIToOllamaStreamResponse,
    validate_openai_base_url,
)


class OpenAICompatUrlValidationTests(SimpleTestCase):
    def test_blocks_private_and_internal_urls_by_default(self):
        for bad in (
            'http://127.0.0.1:8000/v1',
            'http://169.254.169.254/latest/meta-data/',
            'http://ollama:11434/v1',
            'ftp://llm.example.com/v1',
        ):
            with self.assertRaises(ValueError):
                validate_openai_base_url(bad)

    @override_settings(OPENAI_COMPAT_ALLOW_PRIVATE_URLS=True)
    def test_allows_private_url_when_explicitly_enabled(self):
        self.assertEqual(
            validate_openai_base_url('http://127.0.0.1:8000/v1/'),
            'http://127.0.0.1:8000/v1',
        )

    def test_blocks_userinfo_query_fragment_and_control_chars_in_url(self):
        for bad in (
            'https://user:secret@llm.example.com/v1',
            'https://llm.example.com/v1?x=1',
            'https://llm.example.com/v1#frag',
            'https://llm.example.com/v1\r\n',
        ):
            with self.assertRaises(ValueError):
                validate_openai_base_url(bad)

    def test_init_rejects_empty_url_and_control_chars_in_key(self):
        with self.assertRaises(LLMProviderError):
            OpenAICompatibleProvider('  ')
        with self.assertRaises(LLMProviderError):
            OpenAICompatibleProvider('https://127.0.0.1:8000/v1')

    @override_settings(OPENAI_COMPAT_ALLOW_PRIVATE_URLS=True)
    def test_init_rejects_crlf_in_api_key(self):
        with self.assertRaises(LLMProviderError):
            OpenAICompatibleProvider('http://vllm:8000/v1', api_key='sk-bad\r\nX-Inject: 1')

    def test_connect_validated_socket_blocks_dns_rebinding_and_pins_public_ip(self):
        conn = MagicMock(
            _dns_host='rebind.example.com',
            host='rebind.example.com',
            port=443,
            timeout=5.0,
            source_address=None,
            socket_options=None,
        )
        with (
            patch(
                'llm.openai_compat_provider.socket.getaddrinfo',
                return_value=[(2, 1, 6, '', ('127.0.0.1', 443))],
            ),
            patch('llm.openai_compat_provider.urllib3_conn.create_connection') as mock_conn,
        ):
            with self.assertRaises(NewConnectionError):
                _connect_validated_socket(conn)
            mock_conn.assert_not_called()

        with (
            patch(
                'llm.openai_compat_provider.socket.getaddrinfo',
                return_value=[(2, 1, 6, '', ('93.184.216.34', 443))],
            ),
            patch('llm.openai_compat_provider.urllib3_conn.create_connection') as mock_conn,
        ):
            _connect_validated_socket(conn)
            mock_conn.assert_called_once_with(
                ('93.184.216.34', 443),
                5.0,
                source_address=None,
                socket_options=None,
            )


class OpenAICompatProviderTests(SimpleTestCase):
    @override_settings(OPENAI_COMPAT_ALLOW_PRIVATE_URLS=True)
    @patch('llm.openai_compat_provider._get_shared_openai_session')
    def test_list_models_parses_openai_data(self, mock_session_fn):
        resp = MagicMock(status_code=200)
        resp.json.return_value = {
            'data': [{'id': 'Qwen/Qwen2.5-7B-Instruct'}, {'id': 'meta-llama/Llama-3.1-8B'}],
        }
        mock_session = MagicMock()
        mock_session.request.return_value = resp
        mock_session_fn.return_value = mock_session

        provider = OpenAICompatibleProvider('http://vllm:8000', api_key='sk-test')
        result = provider.list_models()

        self.assertEqual(
            result,
            {
                'models': [
                    {'name': 'Qwen/Qwen2.5-7B-Instruct', 'provider': 'openai_compat'},
                    {'name': 'meta-llama/Llama-3.1-8B', 'provider': 'openai_compat'},
                ],
            },
        )
        call_kwargs = mock_session.request.call_args.kwargs
        self.assertEqual(call_kwargs['headers']['Authorization'], 'Bearer sk-test')
        self.assertFalse(call_kwargs['allow_redirects'])
        resp.close.assert_called_once()

    @override_settings(OPENAI_COMPAT_ALLOW_PRIVATE_URLS=True)
    @patch('llm.openai_compat_provider._get_shared_openai_session')
    def test_blocks_redirects_and_maps_timeouts(self, mock_session_fn):
        redirect_resp = MagicMock(status_code=302)
        mock_session = MagicMock()
        mock_session.request.return_value = redirect_resp
        mock_session_fn.return_value = mock_session

        provider = OpenAICompatibleProvider('http://vllm:8000/v1')
        with self.assertRaises(LLMProviderError):
            provider.list_models()
        redirect_resp.close.assert_called_once()

        mock_session.request.side_effect = requests.Timeout('read timed out')
        with self.assertRaises(LLMProviderError) as ctx:
            provider.chat('qwen', [{'role': 'user', 'content': 'hi'}], stream=False)
        self.assertIn('Час очікування', str(ctx.exception))

    @override_settings(OPENAI_COMPAT_ALLOW_PRIVATE_URLS=True)
    @patch('llm.openai_compat_provider._get_shared_openai_session')
    def test_non_stream_chat_adapts_to_ollama_shape(self, mock_session_fn):
        resp = MagicMock(status_code=200)
        resp.json.return_value = {
            'choices': [{'message': {'role': 'assistant', 'content': 'Привіт з vLLM!'}}],
        }
        mock_session = MagicMock()
        mock_session.request.return_value = resp
        mock_session_fn.return_value = mock_session

        provider = OpenAICompatibleProvider('http://vllm:8000/v1')
        parsed = provider.chat(
            'Qwen/Qwen2.5-7B-Instruct',
            [{'role': 'user', 'content': 'Привіт'}],
            stream=False,
            options={'temperature': 0.3},
        )

        self.assertEqual(
            parsed,
            {'message': {'role': 'assistant', 'content': 'Привіт з vLLM!'}, 'done': True},
        )
        req_url = mock_session.request.call_args.args[1]
        self.assertEqual(req_url, 'http://vllm:8000/v1/chat/completions')
        self.assertEqual(mock_session.request.call_args.kwargs['json']['temperature'], 0.3)
        resp.close.assert_called_once()

    def test_stream_adapter_translates_openai_sse_to_ollama_lines(self):
        raw_resp = MagicMock()
        raw_resp.iter_lines.return_value = [
            b'',
            b': keepalive',
            b'data: {bad-json',
            b'data: null',
            b'data: {"choices":[]}',
            b'data: {"choices":[{"delta":{"role":"assistant"}}]}',
            b'data: {"choices":[{"delta":{"content":"Hello "}}]}',
            b'data: {"choices":[{"delta":{"content":"world"}}]}',
            b'data: [DONE]',
        ]
        adapter = _OpenAIToOllamaStreamResponse(raw_resp)
        raw_lines = list(adapter.iter_lines())
        adapter.close()

        self.assertTrue(all(isinstance(line, bytes) for line in raw_lines))
        chunks = [json.loads(line.decode('utf-8')) for line in raw_lines]
        self.assertEqual(
            chunks,
            [
                {'message': {'role': 'assistant', 'content': 'Hello '}, 'done': False},
                {'message': {'role': 'assistant', 'content': 'world'}, 'done': False},
                {'message': {'role': 'assistant', 'content': ''}, 'done': True},
            ],
        )
        raw_resp.close.assert_called_once()

    @override_settings(OPENAI_COMPAT_ALLOW_PRIVATE_URLS=True)
    @patch('llm.openai_compat_provider._get_shared_openai_session')
    def test_http_error_and_health_and_stream_error_payload(self, mock_session_fn):
        err_resp = MagicMock(status_code=500)
        ok_resp = MagicMock(status_code=200)
        mock_session = MagicMock()
        mock_session.request.side_effect = [err_resp, ok_resp, err_resp]
        mock_session_fn.return_value = mock_session

        provider = OpenAICompatibleProvider('http://vllm:8000/V1')
        self.assertEqual(provider._endpoint('/chat/completions'), 'http://vllm:8000/V1/chat/completions')

        with self.assertRaises(LLMProviderError):
            provider.list_models()
        err_resp.close.assert_called_once()

        self.assertTrue(provider.health())
        ok_resp.close.assert_called_once()
        with self.assertLogs('llm.openai_compat_provider', level='DEBUG') as logs:
            self.assertFalse(provider.health())
        self.assertTrue(any('health check failed' in msg for msg in logs.output))

        stream_err_resp = MagicMock()
        stream_err_resp.iter_lines.return_value = [
            b'data: {"error":{"message":"context exceeded"}}',
        ]
        adapter = _OpenAIToOllamaStreamResponse(stream_err_resp)
        with self.assertRaises(LLMProviderError):
            list(adapter.iter_lines())
