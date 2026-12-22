"""Експорт записів Chats Info у CSV, JSON, JSONL та Alpaca."""
import csv
import json
import logging
import re

from django.http import StreamingHttpResponse
from django.utils import timezone

logger = logging.getLogger(__name__)

# Допустимі формати (не використовуємо query-параметр «format» — конфлікт з DRF).
SUPPORTED_EXPORT_FORMATS = frozenset({
    'csv',
    'json',
    'jsonl',
    'alpaca',
    'json_alpaca',
    'json-alpaca',
})

EXPORT_FIELDNAMES = ('id', 'sent_by', 'channel', 'workspace', 'prompt', 'response', 'sent_at')
CSV_FORMULA_PREFIXES = ('=', '+', '-', '@')
CSV_LEADING_CONTROL_CHARS = ('\t', '\r', '\n')


def sanitize_csv_cell(value):
    """Захист від CSV/Excel formula injection (включно з leading whitespace/newline)."""
    if not isinstance(value, str):
        return value
    if value.startswith(CSV_LEADING_CONTROL_CHARS) or value.lstrip().startswith(
        CSV_FORMULA_PREFIXES,
    ):
        return f"'{value}"
    return value


class _Echo:
    """Мінімальний псевдо-буфер для потокового csv.writer."""

    def write(self, value):
        return value


def _get_query_param(request, key):
    """Отримати query-параметр (DRF Request або Django HttpRequest)."""
    if hasattr(request, 'query_params'):
        return request.query_params.get(key)
    return request.GET.get(key)


def parse_export_format(request):
    """
    Отримати формат експорту з query-параметрів запиту.

    Параметри: export_format або type. За замовчуванням — json.
    """
    raw_value = (
        _get_query_param(request, 'export_format')
        or _get_query_param(request, 'type')
        or 'json'
    )
    return str(raw_value).strip().lower() or 'json'


def serialize_log_row(log):
    """
    Перетворити модель WorkspaceChatLog у словник для експорту.

    Безпечно обробляє відсутній workspace.
    """
    workspace_name = ''
    try:
        workspace_name = log.workspace.name if log.workspace_id else ''
    except AttributeError:
        workspace_name = ''

    return {
        'id': log.id,
        'sent_by': log.sent_by,
        'channel': getattr(log, 'channel', '') or 'web',
        'workspace': workspace_name,
        'prompt': log.prompt,
        'response': log.response,
        'sent_at': log.created_at.isoformat() if log.created_at else '',
    }


def iter_serialized_logs(logs):
    """Лінивий ітератор серіалізованих логів без матеріалізації всього queryset у RAM."""
    if hasattr(logs, 'iterator'):
        iterable = logs.select_related(None).select_related('workspace').only(
            'id',
            'sent_by',
            'channel',
            'workspace_id',
            'workspace__name',
            'prompt',
            'response',
            'created_at',
        ).iterator(chunk_size=500)
    else:
        iterable = logs
    for log in iterable:
        yield serialize_log_row(log)


def serialize_logs(logs):
    """Серіалізувати queryset або список логів у список словників."""
    return list(iter_serialized_logs(logs))


def build_export_timestamp(logs):
    """Ім'я файлу: timestamp останнього запису або «empty»."""
    try:
        first_log = logs.first() if hasattr(logs, 'first') else None
        if first_log and first_log.created_at:
            return first_log.created_at.strftime('%Y%m%d_%H%M%S')
    except (AttributeError, TypeError) as exc:
        logger.warning('Не вдалося сформувати timestamp експорту: %s', exc)
    return 'empty'


def build_export_filename(export_format, timestamp):
    """Побудувати ім'я файлу для Content-Disposition."""
    if export_format in ('alpaca', 'json_alpaca', 'json-alpaca'):
        return f'workspace_chats_{timestamp}.alpaca.json'
    if export_format == 'jsonl':
        return f'workspace_chats_{timestamp}.jsonl'
    if export_format == 'csv':
        return f'workspace_chats_{timestamp}.csv'
    return f'workspace_chats_{timestamp}.json'


def rows_to_alpaca(rows):
    """Конвертувати рядки логів у формат Alpaca (instruction/input/output)."""
    return [
        {
            'instruction': row['prompt'],
            'input': '',
            'output': row['response'],
        }
        for row in rows
    ]


def _iter_csv(rows):
    writer = csv.DictWriter(_Echo(), fieldnames=EXPORT_FIELDNAMES)
    yield writer.writeheader()
    for row in rows:
        safe_row = {
            key: sanitize_csv_cell(row.get(key, ''))
            for key in EXPORT_FIELDNAMES
        }
        yield writer.writerow(safe_row)


def _iter_jsonl(rows):
    first = True
    for row in rows:
        prefix = '' if first else '\n'
        first = False
        yield prefix + json.dumps(row, ensure_ascii=False)


def _iter_json_array(rows, transform=None):
    yield '[\n'
    first = True
    for row in rows:
        item = transform(row) if transform else row
        prefix = '  ' if first else ',\n  '
        first = False
        yield prefix + json.dumps(item, ensure_ascii=False, indent=2).replace('\n', '\n  ')
    if not first:
        yield '\n'
    yield ']'


_EXPORT_FORMAT_WHITELIST = {
    'csv': 'csv',
    'json': 'json',
    'jsonl': 'jsonl',
    'alpaca': 'alpaca',
    'json_alpaca': 'alpaca',
    'json-alpaca': 'alpaca',
}


def build_export_response(rows, export_format, timestamp=None):
    """
    Побудувати StreamingHttpResponse з файлом експорту без накопичення в RAM.

    :raises ValueError: якщо формат не підтримується або помилка серіалізації
    """
    normalized_format = _EXPORT_FORMAT_WHITELIST.get(
        str(export_format or 'json').strip().lower(),
        'json',
    )
    raw_ts = timestamp or timezone.now().strftime('%Y%m%d_%H%M%S')
    safe_ts = re.sub(r'[^0-9A-Za-z_-]', '', str(raw_ts)) or 'export'
    filename = build_export_filename(normalized_format, safe_ts)

    if normalized_format == 'csv':
        response = StreamingHttpResponse(
            _iter_csv(rows),
            content_type='text/csv; charset=utf-8',
        )
    elif normalized_format == 'jsonl':
        response = StreamingHttpResponse(
            _iter_jsonl(rows),
            content_type='application/x-ndjson; charset=utf-8',
        )
    elif normalized_format == 'alpaca':
        response = StreamingHttpResponse(
            _iter_json_array(
                rows,
                transform=lambda row: {
                    'instruction': row['prompt'],
                    'input': '',
                    'output': row['response'],
                },
            ),
            content_type='application/json; charset=utf-8',
        )
    else:
        response = StreamingHttpResponse(
            _iter_json_array(rows),
            content_type='application/json; charset=utf-8',
        )

    response['Content-Disposition'] = f'attachment; filename="{filename}"'
    response['X-Content-Type-Options'] = 'nosniff'
    return response
