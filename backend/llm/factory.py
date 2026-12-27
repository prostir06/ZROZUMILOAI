"""Фабрика LLM-провайдерів: Ollama та OpenAI-сумісні сервери (vLLM / LiteLLM)."""
import logging

import requests
from django.conf import settings

from workspaces.crypto import SecretDecryptionError, decrypt_secret
from workspaces.models import Workspace

from .base import LLMProviderError
from .ollama_provider import OllamaProvider
from .openai_compat_provider import OpenAICompatibleProvider

logger = logging.getLogger(__name__)


def resolve_provider(workspace=None, model_name=''):
    """Обрати LLM-провайдера згідно з налаштуваннями workspace (за замовчуванням Ollama)."""
    del model_name
    if (
        workspace is not None
        and getattr(workspace, 'llm_provider', Workspace.LLMProvider.OLLAMA)
        == Workspace.LLMProvider.OPENAI_COMPAT
    ):
        ws_url = (getattr(workspace, 'openai_base_url', '') or '').strip()
        base_url = ws_url or getattr(settings, 'OPENAI_COMPAT_BASE_URL', '')
        ws_key = (getattr(workspace, 'openai_api_key', '') or '').strip()
        # Глобальний ключ використовуємо лише коли workspace не задає власний URL.
        raw_key = ws_key or ('' if ws_url else getattr(settings, 'OPENAI_COMPAT_API_KEY', ''))
        try:
            api_key = decrypt_secret(raw_key) if raw_key else ''
        except SecretDecryptionError as exc:
            logger.warning(
                'Failed to decrypt openai_api_key for workspace %s: %s',
                getattr(workspace, 'pk', None),
                exc,
            )
            raise LLMProviderError('Не вдалося розшифрувати API-ключ LLM-провайдера') from exc
        return OpenAICompatibleProvider(base_url=base_url, api_key=api_key)

    return OllamaProvider()


def list_all_models():
    """Зібрати моделі Ollama (+ глобальний OpenAI-сумісний провайдер, якщо налаштований)."""
    models = []
    data = OllamaProvider().list_models()
    for model in data.get('models', []):
        entry = dict(model)
        entry['provider'] = OllamaProvider.provider_id
        models.append(entry)

    compat_url = getattr(settings, 'OPENAI_COMPAT_BASE_URL', '')
    if compat_url:
        raw_key = getattr(settings, 'OPENAI_COMPAT_API_KEY', '')
        try:
            api_key = decrypt_secret(raw_key) if raw_key else ''
            compat_data = OpenAICompatibleProvider(
                base_url=compat_url,
                api_key=api_key,
            ).list_models()
            models.extend(compat_data.get('models', []))
        except (LLMProviderError, SecretDecryptionError, requests.RequestException) as exc:
            logger.warning('Failed to list OpenAI-compatible models: %s', exc)

    return {'models': models}
