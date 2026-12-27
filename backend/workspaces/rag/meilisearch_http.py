"""HTTP-клієнт, SSRF-захист і валідація URL для Meilisearch."""
import ipaddress
import logging
import socket
import threading
from functools import lru_cache, wraps
from urllib.parse import urlparse

import meilisearch
import requests
from django.conf import settings
from requests.adapters import HTTPAdapter
from urllib3.connection import HTTPConnection, HTTPSConnection
from urllib3.connectionpool import HTTPConnectionPool, HTTPSConnectionPool
from urllib3.exceptions import ConnectTimeoutError, NameResolutionError, NewConnectionError
from urllib3.poolmanager import PoolManager
from urllib3.util import connection as urllib3_conn

logger = logging.getLogger(__name__)

_MEILI_SESSION_LOCK = threading.Lock()
_SHARED_MEILI_SESSION = None

_LOCAL_DEV_DOMAIN_SUFFIXES = (
    '.local.openedx.io',
    '.local.edly.io',
    '.local.overhang.io',
)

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


def _is_local_tutor_host(host: str) -> bool:
    return any(host.endswith(suffix) for suffix in _LOCAL_DEV_DOMAIN_SUFFIXES)


def _is_forbidden_ip(ip) -> bool:
    return (
        not ip.is_global
        or ip.is_multicast
        or ip.is_unspecified
    )


def normalize_meilisearch_url(url):
    """Додати схему, якщо в URL її немає."""
    value = (url or '').strip()
    if not value:
        return ''
    if any(ch in value for ch in ('\r', '\n', '\t', '\x00')):
        raise ValueError('URL Meilisearch містить недопустимі символи')

    if '://' in value:
        parsed = urlparse(value)
        # Локальний Tutor/Open edX зазвичай без TLS на Meilisearch.
        host = (parsed.hostname or '').lower()
        if parsed.scheme == 'https' and _is_local_tutor_host(host):
            port_suffix = f':{parsed.port}' if parsed.port else ''
            path = parsed.path or ''
            query = f'?{parsed.query}' if parsed.query else ''
            return f'http://{host}{port_suffix}{path}{query}'
        return value

    host = value.split('/')[0].split(':')[0].lower()
    if _is_local_tutor_host(host):
        return f'http://{value}'
    return f'https://{value}'


def validate_meilisearch_url(url: str) -> str:
    """
    Перевірити URL Meilisearch на дозволену схему та захист від SSRF.

    Блокує loopback, private, link-local (metadata), reserved IP, внутрішні
    Docker-хости та DNS-імена, що резолвляться у заборонені IP, якщо не
    увімкнено MEILISEARCH_ALLOW_PRIVATE_URLS=True.
    """
    normalized = normalize_meilisearch_url(url)
    if not normalized:
        return ''

    parsed = urlparse(normalized)
    if parsed.scheme not in ('http', 'https'):
        raise ValueError('URL Meilisearch має використовувати http або https')
    if parsed.username or parsed.password:
        raise ValueError('URL Meilisearch не повинен містити облікові дані')

    host = (parsed.hostname or '').strip().lower()
    if not host:
        raise ValueError('Некоректний hostname у URL Meilisearch')

    if getattr(settings, 'MEILISEARCH_ALLOW_PRIVATE_URLS', False):
        return normalized

    if (
        host in _INTERNAL_SERVICE_HOSTS
        or host.endswith('.localhost')
        or host.endswith('.internal')
        or _is_local_tutor_host(host)
    ):
        raise ValueError(
            'Внутрішні або loopback адреси заборонені для URL Meilisearch',
        )

    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = None

    if ip is not None:
        if _is_forbidden_ip(ip):
            raise ValueError(
                'Приватні або link-local IP-адреси заборонені для URL Meilisearch',
            )
        return normalized

    port = parsed.port or (443 if parsed.scheme == 'https' else 80)
    try:
        addr_infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise ValueError(
            'Не вдалося визначити IP-адресу хоста Meilisearch',
        ) from exc

    if not addr_infos:
        raise ValueError('Не вдалося визначити IP-адресу хоста Meilisearch')

    for info in addr_infos:
        addr = info[4][0].split('%', 1)[0]
        resolved_ip = ipaddress.ip_address(addr)
        if _is_forbidden_ip(resolved_ip):
            raise ValueError(
                'Приватні або link-local IP-адреси заборонені для URL Meilisearch',
            )

    return normalized


def _connect_validated_socket(conn):
    """Резолвити DNS один раз, перевірити всі IP і підключитись до валідованого IP (без DNS rebinding)."""
    host = conn._dns_host
    if not getattr(settings, 'MEILISEARCH_ALLOW_PRIVATE_URLS', False):
        try:
            addr_infos = socket.getaddrinfo(host, conn.port, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise NameResolutionError(conn.host, conn, exc) from exc
        if not addr_infos:
            raise NewConnectionError(conn, f'Cannot resolve Meilisearch host: {host}')

        validated_ips = []
        for info in addr_infos:
            ip_str = info[4][0].split('%', 1)[0]
            if _is_forbidden_ip(ipaddress.ip_address(ip_str)):
                raise NewConnectionError(
                    conn,
                    'Підключення до забороненої IP-адреси Meilisearch заблоковано',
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


def _get_shared_meili_session():
    """Спільний pooled requests.Session для Meilisearch (без витоку при cache eviction)."""
    global _SHARED_MEILI_SESSION
    if _SHARED_MEILI_SESSION is None:
        with _MEILI_SESSION_LOCK:
            if _SHARED_MEILI_SESSION is None:
                session = requests.Session()
                session.trust_env = False
                adapter = _SSRFSafeHTTPAdapter(pool_connections=16, pool_maxsize=64)
                session.mount('http://', adapter)
                session.mount('https://', adapter)
                _SHARED_MEILI_SESSION = session
    return _SHARED_MEILI_SESSION


@lru_cache(maxsize=8)
def _get_meili_client(url, api_key, timeout_s):
    """Кешований Meilisearch client на (url, key, timeout) без редиректів."""
    client = meilisearch.Client(
        url,
        api_key or None,
        timeout=timeout_s,
    )
    session = _get_shared_meili_session()
    http_client = getattr(client, 'http', None)
    orig_send = getattr(http_client, 'send_request', None)
    if callable(orig_send):
        @wraps(orig_send)
        def _send_no_redirects(http_method, path, *args, **kwargs):
            method_name = getattr(http_method, '__name__', 'get').upper()

            def _no_redirect_call(request_url, **req_kwargs):
                req_kwargs['allow_redirects'] = False
                resp = session.request(method_name, request_url, **req_kwargs)
                if 300 <= resp.status_code < 400:
                    resp.close()
                    raise requests.exceptions.TooManyRedirects(
                        'Meilisearch redirects are forbidden',
                        response=resp,
                    )
                return resp

            _no_redirect_call.__name__ = getattr(http_method, '__name__', 'get')
            return orig_send(_no_redirect_call, path, *args, **kwargs)

        http_client.send_request = _send_no_redirects
    else:
        logger.warning(
            'Meilisearch client http.send_request is not callable; redirect protection unavailable',
        )

    client._no_redirect_session = session
    return client
