"""Клієнт HTTP API Ollama."""
import logging
import threading

import requests
from django.conf import settings
from requests.adapters import HTTPAdapter

from config.http_utils import safe_response_json

from .ollama_utils import (
    normalize_model_name,
    normalize_ollama_options,
    raise_for_ollama_status,
    sanitize_messages_for_ollama,
)

logger = logging.getLogger(__name__)

_DEFAULT_CONNECT_TIMEOUT = 5.0
_session_lock = threading.Lock()
_shared_session = None


def get_shared_ollama_session():
    """Process-wide Session для keep-alive до Ollama з пулом під gevent."""
    global _shared_session
    if _shared_session is None:
        with _session_lock:
            if _shared_session is None:
                session = requests.Session()
                adapter = HTTPAdapter(pool_connections=16, pool_maxsize=64)
                session.mount('http://', adapter)
                session.mount('https://', adapter)
                _shared_session = session
    return _shared_session


class OllamaService:
    """Обгортка над HTTP API Ollama з переіспользовуванням Session (P1)."""

    def __init__(self, base_url=None, session=None):
        # Базова URL без завершального слеша для коректної конкатенації шляхів.
        self.base_url = (base_url or settings.OLLAMA_BASE_URL).rstrip('/')
        self._session = session or get_shared_ollama_session()

    def _request(self, method, path, **kwargs):
        """Виконати HTTP-запит до Ollama з connect/read таймаутом та логуванням помилок мережі."""
        url = f'{self.base_url}{path}'
        raw_timeout = kwargs.pop('timeout', 30)
        timeout = (
            raw_timeout
            if isinstance(raw_timeout, tuple)
            else (_DEFAULT_CONNECT_TIMEOUT, float(raw_timeout))
        )
        try:
            response = self._session.request(method, url, timeout=timeout, **kwargs)
            return response
        except requests.RequestException as exc:
            logger.debug('Ollama request failed: %s', exc)
            raise

    def parse_json(self, response):
        """Розпарсити JSON-відповідь Ollama з обробкою некоректного тіла."""
        return safe_response_json(response, service_name='Ollama')

    def list_models(self):
        """Повернути список встановлених моделей."""
        response = self._request('GET', '/api/tags')
        try:
            raise_for_ollama_status(response)
            return self.parse_json(response)
        finally:
            response.close()

    def pull_model(self, name):
        """Pull a model from registry (streaming)."""
        name = normalize_model_name(name)
        response = self._request(
            'POST',
            '/api/pull',
            json={'name': name, 'stream': True},
            stream=True,
            timeout=(_DEFAULT_CONNECT_TIMEOUT, 600.0),
        )
        try:
            raise_for_ollama_status(response)
        except Exception:
            response.close()
            raise
        return response

    def delete_model(self, name):
        """Delete a model."""
        name = normalize_model_name(name)
        response = self._request(
            'DELETE',
            '/api/delete',
            json={'name': name},
        )
        try:
            raise_for_ollama_status(response)
            if not (response.content or b'').strip():
                return {'status': 'deleted', 'name': name}
            return self.parse_json(response)
        finally:
            response.close()

    def chat(self, model, messages, stream=False, options=None):
        """Send chat completion request."""
        model = normalize_model_name(model)
        messages = sanitize_messages_for_ollama(messages)
        options = normalize_ollama_options(options)

        payload = {
            'model': model,
            'messages': messages,
            'stream': stream,
        }
        if options:
            payload['options'] = options
        response = self._request(
            'POST',
            '/api/chat',
            json=payload,
            stream=stream,
            timeout=(_DEFAULT_CONNECT_TIMEOUT, 300.0),
        )
        try:
            raise_for_ollama_status(response)
        except Exception:
            response.close()
            raise
        return response

    def health(self):
        """Check Ollama availability."""
        try:
            response = self._request('GET', '/api/tags', timeout=(2.0, 5.0))
            try:
                return response.status_code == 200
            finally:
                response.close()
        except requests.RequestException as exc:
            logger.warning('Ollama health check failed: %s', exc)
            return False

    def _embed_single_legacy(self, model, text):
        """Отримати один embedding через legacy /api/embeddings."""
        model = normalize_model_name(model)
        response = self._request(
            'POST',
            '/api/embeddings',
            json={'model': model, 'prompt': text},
            timeout=(_DEFAULT_CONNECT_TIMEOUT, 120.0),
        )
        try:
            raise_for_ollama_status(response)
            data = self.parse_json(response)
        finally:
            response.close()
        embedding = data.get('embedding')
        if not isinstance(embedding, list) or not embedding:
            raise requests.RequestException('Ollama не повернув embedding')
        return embedding

    def embed_batch(self, model, texts):
        """Отримати список embedding-векторів пачкою через /api/embed."""
        if not texts:
            return []
        model = normalize_model_name(model)
        items = [str(item) for item in texts]
        response = self._request(
            'POST',
            '/api/embed',
            json={'model': model, 'input': items},
            timeout=(_DEFAULT_CONNECT_TIMEOUT, 180.0),
        )
        if response.status_code == 404:
            response.close()
            return [self._embed_single_legacy(model, item) for item in items]
        try:
            raise_for_ollama_status(response)
            data = self.parse_json(response)
        finally:
            response.close()
        embeddings = data.get('embeddings')
        if (
            not isinstance(embeddings, list)
            or len(embeddings) != len(items)
            or any(not isinstance(vec, list) or not vec for vec in embeddings)
        ):
            raise requests.RequestException('Ollama не повернув коректні embeddings')
        return embeddings

    def embed(self, model, text):
        """Отримати embedding-вектор для одного тексту."""
        return self.embed_batch(model, [text])[0]
