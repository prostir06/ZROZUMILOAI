"""
HTTP middleware для кореляції запитів у логах.

Додає/прокидає X-Request-ID і робить його доступним у logging.Filter.

Примітка: Django логує 4xx/5xx у BaseHandler ПІСЛЯ повернення з middleware,
тому request_id скидається лише на початку наступного запиту (не в finally).
"""
import json
import logging
import re
import threading
import uuid
from datetime import datetime, timezone

_REQUEST_ID_RE = re.compile(r'^[A-Za-z0-9._-]{1,64}$')

# Thread-local сховище request_id для поточного запиту.
_request_context = threading.local()
logger = logging.getLogger(__name__)


def get_request_id():
    """Повернути request_id поточного потоку або '-' поза HTTP-запитом."""
    return getattr(_request_context, 'request_id', '-')


def set_request_id(request_id):
    """Встановити request_id (HTTP middleware або Celery worker)."""
    _request_context.request_id = (request_id or '-').strip() or '-'


def _get_celery_task_id():
    try:
        from celery import current_task

        req = getattr(current_task, 'request', None) if current_task else None
        task_id = getattr(req, 'id', None) if req else None
        return str(task_id) if task_id else '-'
    except (ImportError, AttributeError, RuntimeError):
        # Логування у фільтрі заборонено (ризик рекурсії)
        return '-'


class RequestIdFilter(logging.Filter):
    """Додає поля request_id і task_id у LogRecord для форматера."""

    def filter(self, record):
        record.request_id = get_request_id()
        record.task_id = _get_celery_task_id()
        return True


class JsonLogFormatter(logging.Formatter):
    """Структуровані JSON-логи з request_id (без сторонніх залежностей)."""

    def format(self, record):
        payload = {
            'ts': datetime.now(timezone.utc).isoformat(),
            'level': record.levelname,
            'logger': record.name,
            'message': record.getMessage(),
            'request_id': getattr(record, 'request_id', '-'),
        }
        task_id = getattr(record, 'task_id', '-')
        if task_id and task_id != '-':
            payload['task_id'] = task_id
        if record.exc_info:
            payload['exc_info'] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False)


class RequestIdMiddleware:
    """
    Middleware: читає X-Request-ID з клієнта або генерує UUID4.

    Відповідь завжди містить заголовок X-Request-ID.
    """

    HEADER = 'HTTP_X_REQUEST_ID'
    RESPONSE_HEADER = 'X-Request-ID'

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        # Скидаємо попередній контекст потоку перед новим запитом.
        _request_context.request_id = '-'

        try:
            incoming = (request.META.get(self.HEADER) or '').strip()
            request_id = incoming if _REQUEST_ID_RE.match(incoming) else str(uuid.uuid4())
        except Exception as exc:
            logger.debug('Failed to extract request ID from header: %s', exc)
            request_id = str(uuid.uuid4())

        _request_context.request_id = request_id
        request.request_id = request_id

        try:
            response = self.get_response(request)
        except Exception:
            # Залишаємо request_id для логування винятку в BaseHandler.
            raise

        try:
            response[self.RESPONSE_HEADER] = request_id
        except Exception as exc:
            # Деякі streaming-відповіді можуть не підтримувати __setitem__.
            logger.debug('Could not attach %s header to response: %s', self.RESPONSE_HEADER, exc)

        if getattr(response, 'status_code', None) in (429, 503):
            from config.observability import record_http_status_counter

            record_http_status_counter(response.status_code)

        return response
