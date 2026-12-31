"""Абстракція провайдерів ембедінгів для RAG (Ollama та OpenAI-сумісний /v1/embeddings)."""
from abc import ABC, abstractmethod
import math

import requests
from django.conf import settings

from llm.base import LLMConnectionError, LLMProviderError, LLMTimeoutError
from llm.openai_compat_provider import _get_shared_openai_session, validate_openai_base_url
from ollama_proxy.services import OllamaService

from ..models import Workspace


class BaseEmbeddingProvider(ABC):
    """Інтерфейс отримання векторних ембедінгів для RAG."""

    @abstractmethod
    def embed(self, model: str, text: str) -> list[float]:
        """Повернути вектор ембедінгу для одного тексту."""

    def embed_batch(self, model: str, texts: list[str]) -> list[list[float]]:
        """Повернути вектори ембедінгів для списку текстів."""
        return [self.embed(model, text) for text in texts]


class OllamaEmbeddingProvider(BaseEmbeddingProvider):
    """Провайдер ембедінгів через локальний OllamaService."""

    def __init__(self, service=None):
        self._service = service

    @property
    def service(self) -> OllamaService:
        if self._service is None:
            self._service = OllamaService()
        return self._service

    def embed(self, model: str, text: str) -> list[float]:
        return self.service.embed(model, text)

    def embed_batch(self, model: str, texts: list[str]) -> list[list[float]]:
        if hasattr(self.service, 'embed_batch'):
            return self.service.embed_batch(model, texts)
        return [self.service.embed(model, text) for text in texts]


class OpenAICompatibleEmbeddingProvider(BaseEmbeddingProvider):
    """Провайдер ембедінгів через OpenAI-сумісний HTTP API (/embeddings)."""

    def __init__(self, base_url: str, api_key: str = '', timeout: float = 30.0):
        self.base_url = validate_openai_base_url(base_url)
        if not self.base_url:
            raise ValueError('OpenAI-сумісний Base URL не задано')
        cleaned_key = (api_key or '').strip()
        if any(ch in cleaned_key for ch in ('\r', '\n', '\x00')):
            raise ValueError('Некоректний формат API-ключа')
        self.api_key = cleaned_key
        self.timeout = timeout

    def _headers(self) -> dict[str, str]:
        headers = {'Content-Type': 'application/json'}
        if self.api_key:
            headers['Authorization'] = f'Bearer {self.api_key}'
        return headers

    def embed(self, model: str, text: str) -> list[float]:
        vectors = self.embed_batch(model, [text])
        return vectors[0] if vectors else []

    def embed_batch(self, model: str, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        url = f'{self.base_url}/embeddings'
        payload = {'model': model, 'input': list(texts)}
        timeout_val = float(self.timeout)
        req_timeout = (min(5.0, timeout_val), timeout_val)
        session = _get_shared_openai_session()
        try:
            with session.post(
                url,
                json=payload,
                headers=self._headers(),
                timeout=req_timeout,
                allow_redirects=False,
            ) as resp:
                if 300 <= resp.status_code < 400:
                    raise LLMProviderError('Редирект від /embeddings заборонено')
                if resp.status_code >= 400:
                    raise LLMProviderError(f'Помилка /embeddings (HTTP {resp.status_code})')
                try:
                    data = resp.json()
                except ValueError as exc:
                    raise ValueError('Некоректний JSON від /embeddings') from exc
        except requests.exceptions.Timeout as exc:
            raise LLMTimeoutError('Таймаут запиту до /embeddings') from exc
        except requests.exceptions.RequestException as exc:
            raise LLMConnectionError('Помилка з\'єднання з /embeddings') from exc

        items = data.get('data') if isinstance(data, dict) else None
        if not isinstance(items, list):
            raise ValueError('Некоректна відповідь /embeddings від LLM-сервера')
        for item in items:
            if not isinstance(item, dict):
                raise ValueError('Некоректний елемент відповіді /embeddings')
            idx = item.get('index')
            if not isinstance(idx, int) or isinstance(idx, bool):
                raise ValueError('Некоректний індекс у відповіді /embeddings')
        sorted_items = sorted(items, key=lambda item: item['index'])
        vectors = [item.get('embedding') for item in sorted_items]
        expected_dim = getattr(settings, 'RAG_EMBED_DIMENSIONS', None)
        if len(vectors) != len(texts):
            raise ValueError('Порожній або неповний вектор ембедінгу від /embeddings')
        for vec in vectors:
            if not isinstance(vec, list) or not vec:
                raise ValueError('Порожній або неповний вектор ембедінгу від /embeddings')
            if expected_dim is not None and len(vec) != expected_dim:
                raise ValueError('Невідповідна розмірність вектора ембедінгу від /embeddings')
            if not all(
                isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)
                for x in vec
            ):
                raise ValueError('Некоректне значення координати у векторі /embeddings')
        return vectors


def resolve_embedding_provider(workspace) -> tuple[BaseEmbeddingProvider, str, bool]:
    """
    Визначити провайдер і модель ембедінгів для workspace.

    Повертає `(provider, embed_model, is_ollama)`.
    """
    openai_embed_model = (getattr(settings, 'RAG_OPENAI_EMBED_MODEL', '') or '').strip()
    if (
        workspace is not None
        and getattr(workspace, 'llm_provider', '') == Workspace.LLMProvider.OPENAI_COMPAT
        and (getattr(workspace, 'openai_base_url', '') or '').strip()
        and openai_embed_model
    ):
        api_key = ''
        if hasattr(workspace, 'get_openai_api_key'):
            api_key = workspace.get_openai_api_key()
        provider = OpenAICompatibleEmbeddingProvider(
            base_url=workspace.openai_base_url,
            api_key=api_key,
        )
        return provider, openai_embed_model, False

    return OllamaEmbeddingProvider(), settings.RAG_EMBED_MODEL, True
