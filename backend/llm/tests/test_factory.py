"""Unit-тести для фабрики LLM-провайдерів."""
from unittest.mock import patch

import requests
from django.test import SimpleTestCase, override_settings

from llm.base import LLMProviderError
from llm.factory import list_all_models, resolve_provider
from llm.ollama_provider import OllamaProvider
from llm.openai_compat_provider import OpenAICompatibleProvider
from workspaces.crypto import encrypt_secret
from workspaces.models import Workspace


class ListAllModelsTests(SimpleTestCase):
    @patch('llm.factory.OllamaProvider')
    def test_includes_only_ollama_models_when_openai_not_configured(self, mock_provider_cls):
        mock_provider_cls.provider_id = 'ollama'
        mock_provider_cls.return_value.list_models.return_value = {
            'models': [{'name': 'llama3', 'size': 100}],
        }
        data = list_all_models()
        names = [model['name'] for model in data['models']]
        self.assertEqual(names, ['llama3'])
        self.assertEqual(data['models'][0]['provider'], 'ollama')

    @override_settings(
        OPENAI_COMPAT_BASE_URL='http://vllm:8000/v1',
        OPENAI_COMPAT_ALLOW_PRIVATE_URLS=True,
    )
    @patch('llm.factory.OpenAICompatibleProvider')
    @patch('llm.factory.OllamaProvider')
    def test_merges_global_openai_compat_models(self, mock_ollama_cls, mock_openai_cls):
        mock_ollama_cls.provider_id = 'ollama'
        mock_ollama_cls.return_value.list_models.return_value = {
            'models': [{'name': 'llama3'}],
        }
        mock_openai_cls.return_value.list_models.return_value = {
            'models': [{'name': 'Qwen/Qwen2.5-7B', 'provider': 'openai_compat'}],
        }

        data = list_all_models()

        self.assertEqual(
            [m['name'] for m in data['models']],
            ['llama3', 'Qwen/Qwen2.5-7B'],
        )

    @override_settings(
        OPENAI_COMPAT_BASE_URL='http://vllm:8000/v1',
        OPENAI_COMPAT_ALLOW_PRIVATE_URLS=True,
    )
    @patch('llm.factory.OpenAICompatibleProvider')
    @patch('llm.factory.OllamaProvider')
    def test_openai_compat_outage_does_not_break_ollama_models(
        self, mock_ollama_cls, mock_openai_cls,
    ):
        mock_ollama_cls.provider_id = 'ollama'
        mock_ollama_cls.return_value.list_models.return_value = {
            'models': [{'name': 'llama3'}],
        }
        mock_openai_cls.return_value.list_models.side_effect = LLMProviderError('down')

        data = list_all_models()

        self.assertEqual([m['name'] for m in data['models']], ['llama3'])

    @patch('llm.factory.OllamaProvider')
    def test_ollama_failure_propagates_request_exception(self, mock_provider_cls):
        mock_provider_cls.return_value.list_models.side_effect = (
            requests.RequestException('down')
        )
        with self.assertRaises(requests.RequestException):
            list_all_models()


class ResolveProviderTests(SimpleTestCase):
    def test_default_workspace_uses_ollama(self):
        provider = resolve_provider(model_name='llama3')
        self.assertIsInstance(provider, OllamaProvider)

    @override_settings(OPENAI_COMPAT_ALLOW_PRIVATE_URLS=True)
    def test_openai_compat_workspace_decrypts_key(self):
        ws = Workspace(
            name='vLLM WS',
            llm_provider=Workspace.LLMProvider.OPENAI_COMPAT,
            openai_base_url='http://vllm:8000/v1',
            openai_api_key=encrypt_secret('sk-secret-123'),
        )
        provider = resolve_provider(workspace=ws, model_name='Qwen/Qwen2.5-7B')
        self.assertIsInstance(provider, OpenAICompatibleProvider)
        self.assertEqual(provider.base_url, 'http://vllm:8000/v1')
        self.assertEqual(provider.api_key, 'sk-secret-123')

    @override_settings(
        OPENAI_COMPAT_ALLOW_PRIVATE_URLS=True,
        OPENAI_COMPAT_API_KEY='sk-global-secret',
    )
    def test_custom_workspace_url_does_not_inherit_global_api_key(self):
        ws = Workspace(
            name='Custom vLLM WS',
            llm_provider=Workspace.LLMProvider.OPENAI_COMPAT,
            openai_base_url='http://custom-vllm:8000/v1',
            openai_api_key='',
        )
        provider = resolve_provider(workspace=ws)
        self.assertEqual(provider.api_key, '')

    @override_settings(OPENAI_COMPAT_ALLOW_PRIVATE_URLS=True)
    def test_bad_encrypted_key_raises_llm_provider_error(self):
        ws = Workspace(
            name='Broken Key WS',
            llm_provider=Workspace.LLMProvider.OPENAI_COMPAT,
            openai_base_url='http://vllm:8000/v1',
            openai_api_key='enc:v2:not-valid-cipher',
        )
        with self.assertRaises(LLMProviderError):
            resolve_provider(workspace=ws)

    @override_settings(MODELS_LIST_CACHE_TTL=30)
    @patch('llm.factory.OllamaProvider')
    def test_list_all_models_uses_cache_and_invalidates(self, mock_provider_cls):
        from llm.factory import invalidate_models_list_cache

        invalidate_models_list_cache()
        mock_provider_cls.provider_id = 'ollama'
        mock_provider_cls.return_value.list_models.return_value = {
            'models': [{'name': 'llama3'}],
        }

        first = list_all_models()
        second = list_all_models()
        self.assertEqual(first, second)
        mock_provider_cls.return_value.list_models.assert_called_once()

        invalidate_models_list_cache()
        list_all_models()
        self.assertEqual(mock_provider_cls.return_value.list_models.call_count, 2)
        invalidate_models_list_cache()

    @override_settings(
        MODELS_LIST_CACHE_TTL=30,
        OPENAI_COMPAT_BASE_URL='https://vllm.example.com/v1',
    )
    @patch('llm.factory.OpenAICompatibleProvider')
    @patch('llm.factory.OllamaProvider')
    def test_list_all_models_skips_cache_when_openai_compat_fails(
        self,
        mock_ollama_cls,
        mock_compat_cls,
    ):
        from llm.factory import invalidate_models_list_cache

        invalidate_models_list_cache()
        mock_ollama_cls.provider_id = 'ollama'
        mock_ollama_cls.return_value.list_models.return_value = {
            'models': [{'name': 'llama3'}],
        }
        mock_compat_cls.return_value.list_models.side_effect = [
            LLMProviderError('transient error'),
            {'models': [{'name': 'qwen-2.5', 'provider': 'openai_compat'}]},
        ]

        first = list_all_models()
        self.assertEqual(len(first['models']), 1)

        second = list_all_models()
        self.assertEqual(len(second['models']), 2)
        self.assertEqual(mock_compat_cls.return_value.list_models.call_count, 2)
        invalidate_models_list_cache()
