"""Адаптер OpenAI-сумісного API (vLLM / LiteLLM / GPU-кластер) до інтерфейсу LLM."""
import ipaddress
import json
import logging
import socket
import threading
from urllib.parse import urlparse

import requests
from django.conf import settings
from requests.adapters import HTTPAdapter
from urllib3.connection import HTTPConnection, HTTPSConnection
from urllib3.connectionpool import HTTPConnectionPool, HTTPSConnectionPool
from urllib3.exceptions import ConnectTimeoutError, NameResolutionError, NewConnectionError
from urllib3.poolmanager import PoolManager
from urllib3.util import connection as urllib3_conn

from .base import BaseLLMProvider, LLMProviderError

logger = logging.getLogger(__name__)

_OPENAI_SESSION_LOCK = threading.Lock()
_SHARED_OPENAI_SESSION = None

_INTERNAL_SERVICE_HOSTS = frozenset({
    'localhost',
    'backend',
    'db',
    'postgres',
    'redis',
    'ollama',
    'worker',
    'telegram_poller',
    'frontend',
    'caddy',
})


def _is_forbidden_ip(ip) -> bool:
    return (
        not ip.is_global
        or ip.is_multicast
        or ip.is_unspecified
    )


def validate_openai_base_url(url: str) -> str:
    """
    Перевірити базовий URL OpenAI-сумісного провайдера на дозволену схему та захист від SSRF.

    Блокує loopback, private, link-local (metadata), reserved IP, внутрішні
    Docker-хости та DNS-імена, що резолвляться у заборонені IP, якщо не
    увімкнено OPENAI_COMPAT_ALLOW_PRIVATE_URLS=True.
    """
    cleaned = (url or '').strip().rstrip('/')
    if not cleaned:
        return ''
    if any(ch in cleaned for ch in ('\r', '\n', '\t', '\x00')):
        raise ValueError('URL LLM-провайдера містить недопустимі символи')

    parsed = urlparse(cleaned)
    if parsed.scheme not in ('http', 'https'):
        raise ValueError('URL LLM-провайдера має використовувати http або https')
    if parsed.username or parsed.password:
        raise ValueError('URL LLM-провайдера не повинен містити облікові дані')
    if parsed.query or parsed.fragment:
        raise ValueError('URL LLM-провайдера не повинен містити query або fragment')

    host = (parsed.hostname or '').strip().lower()
    if not host:
        raise ValueError('Некоректний hostname у URL LLM-провайдера')
    normalized = f'{parsed.scheme}://{parsed.netloc}{parsed.path}'.rstrip('/')

    if getattr(settings, 'OPENAI_COMPAT_ALLOW_PRIVATE_URLS', False):
        return normalized

    if (
        host in _INTERNAL_SERVICE_HOSTS
        or host.endswith('.localhost')
        or host.endswith('.internal')
    ):
        raise ValueError(
            'Внутрішні або loopback адреси заборонені для URL LLM-провайдера',
        )

    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = None

    if ip is not None:
        if _is_forbidden_ip(ip):
            raise ValueError(
                'Приватні або link-local IP-адреси заборонені для URL LLM-провайдера',
            )
        return normalized

    port = parsed.port or (443 if parsed.scheme == 'https' else 80)
    try:
        addr_infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise ValueError(
            'Не вдалося визначити IP-адресу хоста LLM-провайдера',
        ) from exc

    if not addr_infos:
        raise ValueError('Не вдалося визначити IP-адресу хоста LLM-провайдера')

    for info in addr_infos:
        addr = info[4][0].split('%', 1)[0]
        resolved_ip = ipaddress.ip_address(addr)
        if _is_forbidden_ip(resolved_ip):
            raise ValueError(
                'Приватні або link-local IP-адреси заборонені для URL LLM-провайдера',
            )

    return normalized


def _connect_validated_socket(conn):
    """Резолвити DNS один раз, перевірити всі IP і підключитись до валідованого IP (без DNS rebinding)."""
    host = conn._dns_host
    if not getattr(settings, 'OPENAI_COMPAT_ALLOW_PRIVATE_URLS', False):
        try:
            addr_infos = socket.getaddrinfo(host, conn.port, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise NameResolutionError(conn.host, conn, exc) from exc
        if not addr_infos:
            raise NewConnectionError(conn, f'Cannot resolve LLM host: {host}')

        validated_ips = []
        for info in addr_infos:
            ip_str = info[4][0].split('%', 1)[0]
            if _is_forbidden_ip(ipaddress.ip_address(ip_str)):
                raise NewConnectionError(
                    conn,
                    'Підключення до забороненої IP-адреси LLM заблоковано',
                )
            validated_ips.append(ip_str)
        target_host = validated_ips[0]
    else:
        target_host = host

    try:
        return urllib3_conn.create_connection(
            (target_host, conn.port),
            conn.timeout,
            source_address=conn.source_address,
            socket_options=conn.socket_options,
        )
    except socket.gaierror as exc:
        raise NameResolutionError(conn.host, conn, exc) from exc
    except TimeoutError as exc:
        raise ConnectTimeoutError(
            conn,
            f'Connection to {conn.host} timed out. (connect timeout={conn.timeout})',
        ) from exc
    except OSError as exc:
        raise NewConnectionError(conn, f'Failed to establish a new connection: {exc}') from exc


class _SSRFSafeHTTPConnection(HTTPConnection):
    def _new_conn(self) -> socket.socket:
        return _connect_validated_socket(self)


class _SSRFSafeHTTPSConnection(HTTPSConnection):
    def _new_conn(self) -> socket.socket:
        return _connect_validated_socket(self)


class _SSRFSafeHTTPPool(HTTPConnectionPool):
    ConnectionCls = _SSRFSafeHTTPConnection


class _SSRFSafeHTTPSPool(HTTPSConnectionPool):
    ConnectionCls = _SSRFSafeHTTPSConnection


class _SSRFSafeHTTPAdapter(HTTPAdapter):
    """HTTPAdapter з connect-time SSRF-перевіркою та pinning валідованого IP."""

    def init_poolmanager(self, connections, maxsize, block=False, **pool_kwargs):
        self.poolmanager = PoolManager(
            num_pools=connections,
            maxsize=maxsize,
            block=block,
            **pool_kwargs,
        )
        self.poolmanager.pool_classes_by_scheme = {
            'http': _SSRFSafeHTTPPool,
            'https': _SSRFSafeHTTPSPool,
        }


def _get_shared_openai_session():
    """Спільний pooled requests.Session для OpenAI-сумісних запитів."""
    global _SHARED_OPENAI_SESSION
    if _SHARED_OPENAI_SESSION is None:
        with _OPENAI_SESSION_LOCK:
            if _SHARED_OPENAI_SESSION is None:
                session = requests.Session()
                session.trust_env = False
                adapter = _SSRFSafeHTTPAdapter(pool_connections=16, pool_maxsize=64)
                session.mount('http://', adapter)
                session.mount('https://', adapter)
                _SHARED_OPENAI_SESSION = session
    return _SHARED_OPENAI_SESSION


class _OpenAIToOllamaStreamResponse:
    """Адаптер SSE-потоку OpenAI /v1/chat/completions у формат рядків Ollama."""

    def __init__(self, response):
        self._response = response

    def iter_lines(self):
        for raw_line in self._response.iter_lines():
            if not raw_line:
                continue
            text = (
                raw_line.decode('utf-8', errors='replace')
                if isinstance(raw_line, bytes)
                else str(raw_line)
            ).strip()
            if not text or not text.startswith('data:'):
                continue

            payload_str = text[5:].strip()
            if not payload_str:
                continue
            if payload_str == '[DONE]':
                yield json.dumps(
                    {'message': {'role': 'assistant', 'content': ''}, 'done': True},
                ).encode('utf-8')
                return

            try:
                chunk = json.loads(payload_str)
            except json.JSONDecodeError:
                logger.debug('Skipping malformed OpenAI SSE chunk')
                continue

            if not isinstance(chunk, dict):
                continue
            if chunk.get('error'):
                raise LLMProviderError('Помилка зовнішнього LLM-сервера')

            choices = chunk.get('choices')
            if not isinstance(choices, list) or not choices:
                continue
            first_choice = choices[0]
            if not isinstance(first_choice, dict):
                continue
            delta = first_choice.get('delta')
            if not isinstance(delta, dict):
                continue
            content = delta.get('content')
            if isinstance(content, str) and content:
                yield json.dumps(
                    {'message': {'role': 'assistant', 'content': content}, 'done': False},
                ).encode('utf-8')

    def close(self):
        if hasattr(self._response, 'close'):
            self._response.close()


class OpenAICompatibleProvider(BaseLLMProvider):
    """Провайдер для OpenAI-сумісних серверів (vLLM, LiteLLM, OpenAI API)."""

    provider_id = 'openai_compat'

    def __init__(self, base_url, api_key='', timeout=None):
        try:
            validated = validate_openai_base_url(base_url)
        except ValueError as exc:
            raise LLMProviderError(str(exc)) from exc
        if not validated:
            raise LLMProviderError('Не вказано базовий URL OpenAI-сумісного провайдера')

        self.base_url = validated
        raw_key = (api_key or '').strip()
        if any(ch in raw_key for ch in ('\r', '\n', '\x00')):
            raise LLMProviderError('API-ключ містить недопустимі символи')
        self.api_key = raw_key
        default_timeout = float(getattr(settings, 'OPENAI_COMPAT_TIMEOUT_SECONDS', 120.0))
        self.timeout = (10.0, timeout if timeout is not None else default_timeout)

    def _endpoint(self, path: str) -> str:
        if self.base_url.lower().endswith('/v1'):
            return f'{self.base_url}{path}'
        return f'{self.base_url}/v1{path}'

    def _headers(self) -> dict:
        headers = {'Content-Type': 'application/json'}
        if self.api_key:
            headers['Authorization'] = f'Bearer {self.api_key}'
        return headers

    def _request(self, method, path, *, json_body=None, stream=False, timeout=None):
        session = _get_shared_openai_session()
        url = self._endpoint(path)
        try:
            response = session.request(
                method,
                url,
                headers=self._headers(),
                json=json_body,
                stream=stream,
                timeout=timeout or self.timeout,
                allow_redirects=False,
            )
        except requests.Timeout as exc:
            logger.warning('OpenAI-compat request timed out (%s)', path)
            raise LLMProviderError('Час очікування відповіді LLM вичерпано') from exc
        except requests.RequestException as exc:
            logger.warning('OpenAI-compat transport error (%s): %s', path, type(exc).__name__)
            raise LLMProviderError('Помилка з’єднання з LLM-сервером') from exc

        if 300 <= response.status_code < 400:
            response.close()
            logger.warning('OpenAI-compat redirect blocked (%s): status=%s', path, response.status_code)
            raise LLMProviderError('Редиректи для LLM-провайдера заборонені')

        if response.status_code >= 400:
            status_code = response.status_code
            response.close()
            logger.warning('OpenAI-compat HTTP error (%s): status=%s', path, status_code)
            raise LLMProviderError(f'LLM-сервер повернув помилку HTTP {status_code}')

        return response

    def list_models(self):
        """Отримати список моделей через GET /models."""
        response = self._request('GET', '/models', timeout=(5.0, 15.0))
        try:
            data = response.json()
        except ValueError as exc:
            raise LLMProviderError('Некоректна відповідь /models від LLM-сервера') from exc
        finally:
            response.close()

        raw_models = data.get('data') if isinstance(data, dict) else []
        models = []
        for item in raw_models or []:
            if isinstance(item, dict) and item.get('id'):
                models.append({
                    'name': str(item['id']),
                    'provider': self.provider_id,
                })
        return {'models': models}

    def health(self) -> bool:
        """Перевірити доступність OpenAI-сумісного сервера."""
        try:
            response = self._request('GET', '/models', timeout=(5.0, 5.0))
            response.close()
            return True
        except LLMProviderError:
            return False

    def chat(self, model, messages, stream=False, options=None):
        """Надіслати чат-запит у /chat/completions та адаптувати відповідь під контракт Ollama."""
        payload = {
            'model': model,
            'messages': messages,
            'stream': bool(stream),
        }
        if isinstance(options, dict) and options.get('temperature') is not None:
            payload['temperature'] = options['temperature']

        response = self._request(
            'POST',
            '/chat/completions',
            json_body=payload,
            stream=bool(stream),
        )
        if stream:
            return _OpenAIToOllamaStreamResponse(response)

        try:
            data = response.json()
        except ValueError as exc:
            raise LLMProviderError('Некоректна JSON-відповідь LLM-сервера') from exc
        finally:
            response.close()

        if not isinstance(data, dict):
            raise LLMProviderError('Некоректна JSON-відповідь LLM-сервера')
        if data.get('error'):
            raise LLMProviderError('LLM-сервер повернув помилку генерації')
        choices = data.get('choices')
        if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
            raise LLMProviderError('LLM-сервер повернув порожню або некоректну відповідь')
        message = choices[0].get('message')
        if not isinstance(message, dict):
            raise LLMProviderError('LLM-сервер повернув некоректний формат повідомлення')
        raw_content = message.get('content')
        content = raw_content if isinstance(raw_content, str) else ''

        return {
            'message': {
                'role': 'assistant',
                'content': content,
            },
            'done': True,
        }
