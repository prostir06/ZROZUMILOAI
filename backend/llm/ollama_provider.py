"""Адаптер Ollama до спільного інтерфейсу LLM."""
import logging

import requests
from rest_framework.exceptions import ValidationError

from config.http_utils import validation_error_message
from ollama_proxy.services import OllamaService

from .base import BaseLLMProvider, LLMConnectionError, LLMProviderError, LLMTimeoutError

logger = logging.getLogger(__name__)


class OllamaProvider(BaseLLMProvider):
    """
    Обгортка над OllamaService.

    Усі помилки мапляться в LLMProviderError, щоб run_chat мав єдиний контракт
    відповіді провайдера Ollama.
    """

    provider_id = 'ollama'

    def __init__(self, base_url=None):
        self._service = OllamaService(base_url=base_url)

    @property
    def base_url(self):
        return self._service.base_url

    def list_models(self):
        """Список моделей Ollama; мережеві помилки повертаються як RequestException."""
        return self._service.list_models()

    def chat(self, model, messages, stream=False, options=None):
        """
        Чат через Ollama API.

        ValidationError та RequestException → LLMProviderError.
        """
        try:
            response = self._service.chat(
                model,
                messages,
                stream=stream,
                options=options,
            )
        except ValidationError as exc:
            raise LLMProviderError(validation_error_message(exc)) from exc
        except requests.RequestException as exc:
            logger.debug('Ollama request failed: %s', exc)
            if isinstance(exc, requests.Timeout):
                raise LLMTimeoutError('Час очікування відповіді LLM вичерпано') from exc
            raise LLMConnectionError('Помилка з’єднання з LLM-сервером') from exc

        if stream:
            return response

        try:
            return self._service.parse_json(response)
        except requests.RequestException as exc:
            logger.debug('Ollama request failed: %s', exc)
            if isinstance(exc, requests.Timeout):
                raise LLMTimeoutError('Час очікування відповіді LLM вичерпано') from exc
            raise LLMConnectionError('Помилка з’єднання з LLM-сервером') from exc
        finally:
            response.close()

    def health(self):
        return self._service.health()
