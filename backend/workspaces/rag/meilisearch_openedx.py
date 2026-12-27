"""Open edX індекси, фільтри та форматування результатів Meilisearch."""
import logging
import re

from django.conf import settings

from .text_utils import strip_html, truncate_text

logger = logging.getLogger(__name__)

OPENEDX_DEFAULT_INDEX_SUFFIXES = ('course_info', 'courseware_content')

OPENEDX_CONTENT_TEXT_KEYS = (
    'display_name',
    'overview',
    'short_description',
    'description',
    'notes',
    'title',
)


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
