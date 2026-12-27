"""Пошук у Meilisearch Open edX (Tutor)."""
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

from workspaces.crypto import SecretDecryptionError

from ..models import Workspace
from .text_utils import strip_html, truncate_text

logger = logging.getLogger(__name__)

_MEILI_SESSION_LOCK = threading.Lock()
_SHARED_MEILI_SESSION = None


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
                raise ValueError('Підключення до забороненої IP-адреси Meilisearch заблоковано')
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

OPENEDX_DEFAULT_INDEX_SUFFIXES = ('course_info', 'courseware_content')

OPENEDX_CONTENT_TEXT_KEYS = (
    'display_name',
    'overview',
    'short_description',
    'description',
    'notes',
    'title',
)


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


def normalize_meilisearch_url(url):
    """Додати схему, якщо в URL її немає."""
    value = (url or '').strip()
    if not value:
        return ''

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


def _is_forbidden_ip(ip) -> bool:
    return (
        not ip.is_global
        or ip.is_multicast
        or ip.is_unspecified
    )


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


def resolve_meilisearch_indexes(workspace):
    """
    Повернути список UID індексів Meilisearch.

    meilisearch_indexes може містити суфікси (course_info) або повні UID
    (tutor_course_info).
    """
    configured = workspace.meilisearch_indexes or []
    prefix = (workspace.meilisearch_index_prefix or '').strip()

    if configured:
        uids = []
        for entry in configured:
            name = str(entry).strip()
            if not name:
                continue
            if prefix and not name.startswith(prefix):
                uids.append(f'{prefix}{name}')
            else:
                uids.append(name)
        return uids

    if not prefix:
        prefix = getattr(settings, 'MEILISEARCH_INDEX_PREFIX', 'tutor_')

    return [f'{prefix}{suffix}' for suffix in OPENEDX_DEFAULT_INDEX_SUFFIXES]


def resolve_meilisearch_credentials(workspace):
    """URL і API key: workspace → глобальні settings → порожньо (з runtime SSRF-перевіркою)."""
    from workspaces.crypto import decrypt_secret

    raw_url = (
        workspace.meilisearch_url
        or getattr(settings, 'MEILISEARCH_URL', '')
    )
    try:
        url = validate_meilisearch_url(raw_url)
    except ValueError as exc:
        logger.warning(
            'Blocked unsafe meilisearch_url for workspace %s: %s',
            getattr(workspace, 'pk', None),
            exc,
        )
        return '', ''

    raw_key = (
        workspace.meilisearch_api_key
        or getattr(settings, 'MEILISEARCH_API_KEY', '')
    )
    try:
        api_key = decrypt_secret(raw_key) if raw_key else ''
    except SecretDecryptionError as exc:
        logger.warning(
            'Failed to decrypt meilisearch_api_key for workspace %s: %s',
            getattr(workspace, 'pk', None),
            exc,
        )
        api_key = ''
    return url, api_key


def extract_openedx_hit_text(hit):
    """Витягти читабельний текст з документа Open edX у Meilisearch."""
    if not isinstance(hit, dict):
        return ''

    max_chars = settings.MEILISEARCH_MAX_CHUNK_CHARS
    parts = []
    for key in ('display_name', 'title', 'description', 'overview'):
        value = hit.get(key)
        if isinstance(value, str) and value.strip():
            parts.append(strip_html(value.strip()))

    content = hit.get('content')
    if isinstance(content, str) and content.strip():
        parts.append(strip_html(content.strip()))
    elif isinstance(content, dict):
        for key in OPENEDX_CONTENT_TEXT_KEYS:
            value = content.get(key)
            if isinstance(value, str) and value.strip():
                parts.append(strip_html(value.strip()))

    course = hit.get('course') or hit.get('id')
    if isinstance(course, str) and course.strip():
        parts.insert(0, f'Курс: {course.strip()}')

    if parts:
        return truncate_text('\n'.join(parts), max_chars)

    for key in ('id', 'location'):
        value = hit.get(key)
        if isinstance(value, str) and value.strip():
            return truncate_text(value.strip(), max_chars)

    return 'Фрагмент Open edX'


def extract_openedx_hit_name(hit):
    """Назва джерела для контексту RAG."""
    if not isinstance(hit, dict):
        return 'Open edX'

    for key in ('display_name', 'title'):
        value = hit.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()

    content = hit.get('content')
    if isinstance(content, dict):
        name = content.get('display_name')
        if isinstance(name, str) and name.strip():
            return name.strip()

    course = hit.get('course') or hit.get('id')
    if isinstance(course, str) and course.strip():
        return course.strip()

    return 'Open edX'


def sanitize_meilisearch_course_id(course_id):
    """
    Валідувати course id для Meili filter (без ін'єкції DSL).

    Дозволені: літери, цифри, :, +, _, -, ., / (типовий Open edX course-v1:...).
    Лапки та спецсимволи filter відкидаються.
    """
    import re

    try:
        if not course_id or not isinstance(course_id, str):
            return None
        value = course_id.strip()
        if not value or len(value) > 200:
            return None
        if not re.fullmatch(r'[A-Za-z0-9:_+\-./]+', value):
            logger.warning('Відхилено небезпечний meilisearch course_id')
            return None
        return value
    except (TypeError, ValueError, re.error) as exc:
        logger.warning('sanitize_meilisearch_course_id failed: %s', exc)
        return None


def build_course_filter(course_id, index_uid):
    """
    Побудувати рядок filter для Meilisearch.

    Повертає None, якщо course_id невалідний або порожній —
    тоді пошук іде без course-обмеження.
    """
    try:
        course_id = sanitize_meilisearch_course_id(course_id)
        if not course_id:
            return None
        index_uid = str(index_uid or '')
        if 'courseware' in index_uid:
            return f'course = "{course_id}"'
        return f'id = "{course_id}" OR course = "{course_id}"'
    except (TypeError, ValueError) as exc:
        logger.warning('build_course_filter failed: %s', exc)
        return None



def search_openedx_meilisearch(workspace, query, top_k=None, course_id=None):
    """
    Пошук у Meilisearch Open edX для workspace.

    :return: список dict з content, score, document_name
    """
    if not workspace or not query or not str(query).strip():
        return []

    if workspace.search_source not in (
        Workspace.SearchSource.MEILISEARCH,
        Workspace.SearchSource.HYBRID,
    ):
        return []

    url, api_key = resolve_meilisearch_credentials(workspace)
    if not url:
        logger.warning('Meilisearch URL не налаштовано для workspace %s', workspace.pk)
        return []

    top_k = top_k or settings.RAG_TOP_K
    index_uids = resolve_meilisearch_indexes(workspace)
    if not index_uids:
        return []

    effective_course_id = (
        (course_id or '').strip()
        or (workspace.meilisearch_course_id or '').strip()
    )

    try:
        # Meilisearch Python SDK очікує timeout у секундах.
        timeout_s = max(0.1, float(settings.MEILISEARCH_TIMEOUT_MS) / 1000.0)
        client = _get_meili_client(url, api_key or '', timeout_s)
    except Exception as exc:
        logger.exception('Meilisearch client init failed: %s', exc)
        return []

    scored = []
    for index_uid in index_uids:
        try:
            index = client.index(index_uid)
            params = {'limit': top_k, 'showRankingScore': True}
            course_filter = build_course_filter(effective_course_id, index_uid)
            if course_filter:
                params['filter'] = course_filter

            result = index.search(query.strip(), params)
        except Exception as exc:
            logger.exception('Meilisearch search failed (%s): %s', index_uid, exc)
            continue

        for hit in result.get('hits', []):
            score = hit.get('_rankingScore', 0.0)
            try:
                score = float(score)
            except (TypeError, ValueError):
                score = 0.0

            scored.append({
                'content': extract_openedx_hit_text(hit),
                'score': score,
                'document_name': extract_openedx_hit_name(hit),
            })

    scored.sort(key=lambda item: item['score'], reverse=True)
    return scored[:top_k]
