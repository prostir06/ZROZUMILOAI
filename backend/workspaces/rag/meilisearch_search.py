"""Пошук у Meilisearch Open edX (Tutor)."""
import ipaddress
import logging
from functools import lru_cache
from urllib.parse import urlparse

import meilisearch
from django.conf import settings

from ..models import Workspace
from .text_utils import strip_html, truncate_text

logger = logging.getLogger(__name__)


@lru_cache(maxsize=8)
def _get_meili_client(url, api_key, timeout_s):
    """Кешований Meilisearch client на (url, key, timeout)."""
    return meilisearch.Client(
        url,
        api_key or None,
        timeout=timeout_s,
    )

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

    parsed = urlparse(value)
    if parsed.scheme:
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

    Блокує loopback, private, link-local (metadata), reserved IP та внутрішні
    Docker-хости, якщо не увімкнено MEILISEARCH_ALLOW_PRIVATE_URLS=True.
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
    ):
        raise ValueError(
            'Внутрішні або loopback адреси заборонені для URL Meilisearch',
        )

    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return normalized

    if (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_reserved
        or ip.is_multicast
        or ip.is_unspecified
    ):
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
    """URL і API key: workspace → глобальні settings → порожньо."""
    from workspaces.crypto import decrypt_secret

    url = normalize_meilisearch_url(
        workspace.meilisearch_url
        or getattr(settings, 'MEILISEARCH_URL', ''),
    )
    raw_key = (
        workspace.meilisearch_api_key
        or getattr(settings, 'MEILISEARCH_API_KEY', '')
    )
    try:
        api_key = decrypt_secret(raw_key) if raw_key else ''
    except Exception as exc:
        logger.warning(
            'Failed to decrypt meilisearch_api_key for workspace %s: %s',
            getattr(workspace, 'pk', None),
            exc,
        )
        api_key = raw_key or ''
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
        logger.error('Meilisearch client init failed: %s', exc)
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
            logger.error('Meilisearch search failed (%s): %s', index_uid, exc)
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
