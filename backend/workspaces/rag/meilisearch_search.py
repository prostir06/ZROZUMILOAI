"""Пошук у Meilisearch Open edX (Tutor) — фасад і оркестрація запиту."""
import logging

from django.conf import settings

from workspaces.crypto import SecretDecryptionError, decrypt_secret

from ..models import Workspace
from .meilisearch_http import (
    _connect_validated_socket,
    _get_meili_client,
    _get_shared_meili_session,
    _is_forbidden_ip,
    _is_local_tutor_host,
    _SSRFSafeHTTPAdapter,
    normalize_meilisearch_url,
    validate_meilisearch_url,
)
from .meilisearch_openedx import (
    OPENEDX_CONTENT_TEXT_KEYS,
    OPENEDX_DEFAULT_INDEX_SUFFIXES,
    build_course_filter,
    extract_openedx_hit_name,
    extract_openedx_hit_text,
    resolve_meilisearch_indexes,
    sanitize_meilisearch_course_id,
)

logger = logging.getLogger(__name__)

__all__ = [
    'OPENEDX_CONTENT_TEXT_KEYS',
    'OPENEDX_DEFAULT_INDEX_SUFFIXES',
    '_SSRFSafeHTTPAdapter',
    '_connect_validated_socket',
    '_get_meili_client',
    '_get_shared_meili_session',
    '_is_forbidden_ip',
    '_is_local_tutor_host',
    'build_course_filter',
    'extract_openedx_hit_name',
    'extract_openedx_hit_text',
    'normalize_meilisearch_url',
    'resolve_meilisearch_credentials',
    'resolve_meilisearch_indexes',
    'sanitize_meilisearch_course_id',
    'search_openedx_meilisearch',
    'validate_meilisearch_url',
]


def resolve_meilisearch_credentials(workspace):
    """URL і API key: workspace → глобальні settings → порожньо (з runtime SSRF-перевіркою)."""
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
    if effective_course_id and sanitize_meilisearch_course_id(effective_course_id) is None:
        logger.warning(
            'Invalid Meilisearch course_id rejected (fail-closed) for workspace %s',
            workspace.pk,
        )
        return []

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
