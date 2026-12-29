"""
Системні колектори стану компонентів та Prometheus-метрик.
"""
import logging
import time
from pathlib import Path

from django.conf import settings
from django.core.cache import cache
from django.db import DatabaseError, connection
from django.db.models import Count, Q

from backups.engine.archive import ALLOWED_EXTENSIONS
from chats.models import WorkspaceChatLog
from config.celery import app as celery_app
from llm.admission import _safe_positive_int, _slot_keys
from ollama_proxy.services import OllamaService
from workspaces.models import TelegramBot, WorkspaceDocument
from workspaces.telegram.poller import TELEGRAM_POLLER_HEARTBEAT_CACHE_KEY

logger = logging.getLogger(__name__)

OLLAMA_HEALTH_CACHE_KEY = 'health:ollama_status'
OLLAMA_HEALTH_CACHE_TTL = 10

CELERY_HEALTH_CACHE_KEY = 'health:celery_status'
CELERY_HEALTH_CACHE_TTL = 15

METRICS_CHAT_STATS_CACHE_KEY = 'obs:metrics:chat_stats'

POLLER_STALE_AFTER_SECONDS = 45.0

HTTP_429_COUNTER_KEY = 'metrics:http_429_total'
HTTP_503_COUNTER_KEY = 'metrics:http_503_total'


def check_database_status(db_connection=connection) -> str:
    """Перевірити доступність підключення до БД."""
    try:
        db_connection.ensure_connection()
        return 'ok'
    except DatabaseError as exc:
        logger.warning('Health DB check failed: %s', exc)
        return 'error'
    except Exception as exc:
        logger.exception('Unexpected health DB error: %s', exc)
        return 'error'


def check_cache_status(cache_backend=cache) -> str:
    """Перевірити запис та читання у Django cache (Redis / LocMem)."""
    try:
        cache_backend.set('healthcheck', '1', timeout=5)
        cached = cache_backend.get('healthcheck')
        return 'ok' if cached == '1' else 'miss'
    except Exception as exc:
        logger.warning('Health cache check failed: %s', exc)
        return 'error'


def check_ollama_status(
    service_cls=OllamaService,
    cache_backend=cache,
) -> str:
    """Перевірити доступність Ollama з коротким кешем (10 с)."""
    try:
        cached = cache_backend.get(OLLAMA_HEALTH_CACHE_KEY)
        if cached in ('ok', 'error'):
            return cached
    except Exception as exc:
        logger.debug('Health Ollama cache read failed: %s', exc)

    status_val = 'error'
    try:
        if service_cls().health():
            status_val = 'ok'
    except Exception as exc:
        logger.warning('Health Ollama check failed: %s', exc)

    try:
        cache_backend.set(
            OLLAMA_HEALTH_CACHE_KEY,
            status_val,
            timeout=OLLAMA_HEALTH_CACHE_TTL,
        )
    except Exception as exc:
        logger.debug('Health Ollama cache write failed: %s', exc)

    return status_val


def check_celery_status(
    celery=None,
    cache_backend=cache,
    *,
    cache_ok=True,
) -> dict:
    """Перевірити доступність Celery worker через control.ping з кешем (15 с)."""
    if getattr(settings, 'CELERY_TASK_ALWAYS_EAGER', False):
        return {'status': 'eager', 'workers': 0}
    if not cache_ok:
        return {'status': 'error', 'workers': 0}

    active_celery = celery_app if celery is None else celery

    try:
        cached = cache_backend.get(CELERY_HEALTH_CACHE_KEY)
        if isinstance(cached, dict) and cached.get('status') in ('ok', 'error'):
            return cached
    except Exception as exc:
        logger.debug('Health Celery cache read failed: %s', exc)

    result = {'status': 'error', 'workers': 0}
    try:
        responses = active_celery.control.ping(timeout=1.5) or []
        worker_count = len(responses)
        if worker_count > 0:
            result = {'status': 'ok', 'workers': worker_count}
    except Exception as exc:
        logger.warning('Health Celery ping failed: %s', exc)

    try:
        cache_backend.set(
            CELERY_HEALTH_CACHE_KEY,
            result,
            timeout=CELERY_HEALTH_CACHE_TTL,
        )
    except Exception as exc:
        logger.debug('Health Celery cache write failed: %s', exc)

    return result


def check_telegram_poller_status(
    cache_backend=cache,
    now_fn=time.time,
) -> dict:
    """Перевірити heartbeat telegram_poller у Redis та агрегати стану ботів."""
    poller_status = 'offline'
    age_sec = None
    try:
        raw_ts = cache_backend.get(TELEGRAM_POLLER_HEARTBEAT_CACHE_KEY)
        if raw_ts is not None:
            age_sec = round(max(0.0, float(now_fn()) - float(raw_ts)), 1)
            poller_status = 'ok' if age_sec <= POLLER_STALE_AFTER_SECONDS else 'stale'
    except (TypeError, ValueError) as exc:
        logger.debug('Invalid poller heartbeat timestamp in cache: %s', exc)
    except Exception as exc:
        logger.warning('Health Telegram poller cache read failed: %s', exc)

    active_bots = 0
    bots_with_errors = 0
    try:
        bot_stats = TelegramBot.objects.aggregate(
            active_bots=Count(
                'id',
                filter=Q(is_active=True, workspace__isnull=False),
            ),
            bots_with_errors=Count(
                'id',
                filter=Q(is_active=True) & ~Q(last_error=''),
            ),
        )
        active_bots = bot_stats['active_bots'] or 0
        bots_with_errors = bot_stats['bots_with_errors'] or 0
    except DatabaseError as exc:
        logger.warning('Health Telegram bot stats query failed: %s', exc)

    return {
        'status': poller_status,
        'last_heartbeat_age_sec': age_sec,
        'active_bots': active_bots,
        'bots_with_errors': bots_with_errors,
    }


def check_rag_documents_status() -> dict:
    """Агрегація статусів RAG-документів у базі знань."""
    try:
        stats = WorkspaceDocument.objects.aggregate(
            total_documents=Count('id'),
            processing=Count(
                'id',
                filter=Q(status=WorkspaceDocument.Status.PROCESSING),
            ),
            ready=Count(
                'id',
                filter=Q(status=WorkspaceDocument.Status.READY),
            ),
            failed=Count(
                'id',
                filter=Q(status=WorkspaceDocument.Status.FAILED),
            ),
        )
        return {
            'total_documents': stats['total_documents'] or 0,
            'processing': stats['processing'] or 0,
            'ready': stats['ready'] or 0,
            'failed': stats['failed'] or 0,
        }
    except DatabaseError as exc:
        logger.warning('Health RAG documents query failed: %s', exc)
        return {
            'total_documents': 0,
            'processing': 0,
            'ready': 0,
            'failed': 0,
        }


def record_http_status_counter(status_code: int, cache_backend=cache) -> None:
    """Інкрементувати лічильник HTTP 429/503 у кеші (best-effort, без винятків)."""
    key_map = {
        429: HTTP_429_COUNTER_KEY,
        503: HTTP_503_COUNTER_KEY,
    }
    key = key_map.get(status_code)
    if not key:
        return
    try:
        try:
            cache_backend.incr(key)
        except ValueError:
            if not cache_backend.add(key, 1, timeout=None):
                try:
                    cache_backend.incr(key)
                except ValueError as exc:
                    logger.debug(
                        'Failed to increment HTTP %s counter after add race: %s',
                        status_code,
                        exc,
                    )
    except Exception as exc:
        logger.debug('Failed to record HTTP %s counter: %s', status_code, exc)


def get_http_error_counters(cache_backend=cache) -> dict:
    """Прочитати лічильники HTTP 429 та 503 із кешу."""
    result = {'http_429_total': 0, 'http_503_total': 0}
    for field, key in (
        ('http_429_total', HTTP_429_COUNTER_KEY),
        ('http_503_total', HTTP_503_COUNTER_KEY),
    ):
        try:
            raw = cache_backend.get(key)
            result[field] = int(raw or 0)
        except Exception as exc:
            logger.debug('Failed to read %s counter: %s', field, exc)
    return result


def check_ollama_admission_status(redis_client=None) -> dict:
    """Перевірити зайнятість слотів допуску Ollama у Redis."""
    limit = _safe_positive_int(getattr(settings, 'OLLAMA_ADMISSION_LIMIT', 1), default=1)
    slot_keys = _slot_keys(limit)
    active_slots = 0

    is_redis_configured = bool((getattr(settings, 'REDIS_URL', '') or '').strip())
    if redis_client is not None or is_redis_configured:
        try:
            client = redis_client
            if client is None:
                from django_redis import get_redis_connection

                client = get_redis_connection('default')
            active_slots = int(client.exists(*slot_keys))
        except Exception as exc:
            logger.debug('Failed to read Ollama admission slots: %s', exc)

    return {'limit': limit, 'active_slots': active_slots}


def check_backups_status(backup_dir=None, now_fn=time.time) -> dict:
    """Підрахувати кількість бекапів та вік останнього файлу без відкриття архівів."""
    raw_dir = (
        str(backup_dir if backup_dir is not None else getattr(settings, 'BACKUP_DIR', ''))
        .strip()
    )
    if not raw_dir:
        return {'count': 0, 'last_backup_age_sec': None}
    target_dir = Path(raw_dir)
    if not target_dir.is_dir():
        return {'count': 0, 'last_backup_age_sec': None}

    count = 0
    latest_mtime = None
    try:
        for entry in target_dir.iterdir():
            if not entry.is_file():
                continue
            if not any(entry.name.endswith(ext) for ext in ALLOWED_EXTENSIONS):
                continue
            try:
                mtime = entry.stat().st_mtime
            except OSError as exc:
                logger.debug('Failed to stat backup file %s: %s', entry, exc)
                continue
            count += 1
            if latest_mtime is None or mtime > latest_mtime:
                latest_mtime = mtime
    except OSError as exc:
        logger.warning('Failed to scan backup directory %s: %s', target_dir, exc)
        return {'count': 0, 'last_backup_age_sec': None}

    age_sec = (
        round(max(0.0, float(now_fn()) - latest_mtime), 1)
        if latest_mtime is not None
        else None
    )
    return {'count': count, 'last_backup_age_sec': age_sec}


def collect_system_health_details(
    *,
    service_cls=OllamaService,
    db_connection=connection,
    cache_backend=cache,
    celery=None,
    now_fn=time.time,
) -> dict:
    """Зібрати розширену діагностику всіх сервісів для адмін-панелі."""
    database = check_database_status(db_connection=db_connection)
    cache_state = check_cache_status(cache_backend=cache_backend)
    ollama = check_ollama_status(
        service_cls=service_cls,
        cache_backend=cache_backend,
    )
    celery_info = check_celery_status(
        celery=celery,
        cache_backend=cache_backend,
        cache_ok=(cache_state == 'ok'),
    )
    poller_info = check_telegram_poller_status(
        cache_backend=cache_backend,
        now_fn=now_fn,
    )
    rag_info = check_rag_documents_status()
    admission_info = check_ollama_admission_status()
    backups_info = check_backups_status(now_fn=now_fn)
    http_errors = get_http_error_counters(cache_backend=cache_backend)

    is_degraded = (
        database != 'ok'
        or cache_state != 'ok'
        or ollama != 'ok'
        or celery_info['status'] == 'error'
        or (poller_info['active_bots'] > 0 and poller_info['status'] != 'ok')
    )

    return {
        'status': 'degraded' if is_degraded else 'ok',
        'database': database,
        'cache': cache_state,
        'ollama': ollama,
        'celery': celery_info,
        'telegram_poller': poller_info,
        'rag': rag_info,
        'ollama_admission': admission_info,
        'backups': backups_info,
        'http_errors': http_errors,
    }


def render_prometheus_metrics(
    *,
    service_cls=OllamaService,
    db_connection=connection,
    cache_backend=cache,
    celery=None,
    now_fn=time.time,
) -> str:
    """Згенерувати метрики у текстовому форматі Prometheus exposition."""
    details = collect_system_health_details(
        service_cls=service_cls,
        db_connection=db_connection,
        cache_backend=cache_backend,
        celery=celery,
        now_fn=now_fn,
    )

    chat_stats = None
    metrics_ttl = max(0, int(getattr(settings, 'METRICS_CACHE_TTL', 0) or 0))
    if metrics_ttl > 0:
        try:
            cached_stats = cache_backend.get(METRICS_CHAT_STATS_CACHE_KEY)
            if isinstance(cached_stats, dict):
                chat_stats = cached_stats
        except Exception as exc:
            logger.debug('Metrics cache read failed: %s', exc)

    if chat_stats is None:
        chat_stats = {'web': 0, 'telegram': 0, 'widget': 0, 'handoffs': 0}
        try:
            agg = WorkspaceChatLog.objects.aggregate(
                web=Count('id', filter=Q(channel=WorkspaceChatLog.Channel.WEB)),
                telegram=Count('id', filter=Q(channel=WorkspaceChatLog.Channel.TELEGRAM)),
                widget=Count('id', filter=Q(channel=WorkspaceChatLog.Channel.WIDGET)),
                handoffs=Count('id', filter=Q(needs_handoff=True)),
            )
            chat_stats = {
                'web': agg['web'] or 0,
                'telegram': agg['telegram'] or 0,
                'widget': agg['widget'] or 0,
                'handoffs': agg['handoffs'] or 0,
            }
            if metrics_ttl > 0:
                try:
                    cache_backend.set(METRICS_CHAT_STATS_CACHE_KEY, chat_stats, timeout=metrics_ttl)
                except Exception as exc:
                    logger.debug('Metrics cache write failed: %s', exc)
        except DatabaseError as exc:
            logger.warning('Metrics chat log query failed: %s', exc)

    celery_up = 1 if details['celery']['status'] in ('ok', 'eager') else 0
    poller_up = 1 if details['telegram_poller']['status'] == 'ok' else 0
    backup_age = details['backups']['last_backup_age_sec']
    backup_age_val = backup_age if backup_age is not None else -1

    lines = [
        '# HELP zrozumiloai_component_up Component health status (1 = up/healthy, 0 = down/degraded).',
        '# TYPE zrozumiloai_component_up gauge',
        f'zrozumiloai_component_up{{component="database"}} {1 if details["database"] == "ok" else 0}',
        f'zrozumiloai_component_up{{component="cache"}} {1 if details["cache"] == "ok" else 0}',
        f'zrozumiloai_component_up{{component="ollama"}} {1 if details["ollama"] == "ok" else 0}',
        f'zrozumiloai_component_up{{component="celery"}} {celery_up}',
        f'zrozumiloai_component_up{{component="telegram_poller"}} {poller_up}',
        '# HELP zrozumiloai_celery_workers Number of active Celery workers responding to ping.',
        '# TYPE zrozumiloai_celery_workers gauge',
        f'zrozumiloai_celery_workers {details["celery"]["workers"]}',
        '# HELP zrozumiloai_telegram_bots_active Number of active configured Telegram bots.',
        '# TYPE zrozumiloai_telegram_bots_active gauge',
        f'zrozumiloai_telegram_bots_active {details["telegram_poller"]["active_bots"]}',
        '# HELP zrozumiloai_telegram_bots_with_errors Number of active Telegram bots reporting errors.',
        '# TYPE zrozumiloai_telegram_bots_with_errors gauge',
        f'zrozumiloai_telegram_bots_with_errors {details["telegram_poller"]["bots_with_errors"]}',
        '# HELP zrozumiloai_rag_documents_total Total RAG documents grouped by status.',
        '# TYPE zrozumiloai_rag_documents_total gauge',
        f'zrozumiloai_rag_documents_total{{status="processing"}} {details["rag"]["processing"]}',
        f'zrozumiloai_rag_documents_total{{status="ready"}} {details["rag"]["ready"]}',
        f'zrozumiloai_rag_documents_total{{status="failed"}} {details["rag"]["failed"]}',
        '# HELP zrozumiloai_chat_logs_total Total recorded chat exchanges grouped by channel.',
        '# TYPE zrozumiloai_chat_logs_total gauge',
        f'zrozumiloai_chat_logs_total{{channel="web"}} {chat_stats.get("web", 0)}',
        f'zrozumiloai_chat_logs_total{{channel="telegram"}} {chat_stats.get("telegram", 0)}',
        f'zrozumiloai_chat_logs_total{{channel="widget"}} {chat_stats.get("widget", 0)}',
        '# HELP zrozumiloai_chat_logs_handoff_total Total chat logs marked for teacher handoff.',
        '# TYPE zrozumiloai_chat_logs_handoff_total gauge',
        f'zrozumiloai_chat_logs_handoff_total {chat_stats.get("handoffs", 0)}',
        '# HELP zrozumiloai_ollama_admission_limit Configured Ollama concurrent admission slots.',
        '# TYPE zrozumiloai_ollama_admission_limit gauge',
        f'zrozumiloai_ollama_admission_limit {details["ollama_admission"]["limit"]}',
        '# HELP zrozumiloai_ollama_admission_active_slots Currently occupied Ollama admission slots.',
        '# TYPE zrozumiloai_ollama_admission_active_slots gauge',
        f'zrozumiloai_ollama_admission_active_slots {details["ollama_admission"]["active_slots"]}',
        '# HELP zrozumiloai_backups_total Total backup files present in BACKUP_DIR.',
        '# TYPE zrozumiloai_backups_total gauge',
        f'zrozumiloai_backups_total {details["backups"]["count"]}',
        '# HELP zrozumiloai_last_backup_age_seconds Age in seconds of the newest backup (-1 if none).',
        '# TYPE zrozumiloai_last_backup_age_seconds gauge',
        f'zrozumiloai_last_backup_age_seconds {backup_age_val}',
        '# HELP zrozumiloai_http_errors_total HTTP 429 and 503 responses observed since cache start.',
        '# TYPE zrozumiloai_http_errors_total counter',
        f'zrozumiloai_http_errors_total{{status="429"}} {details["http_errors"]["http_429_total"]}',
        f'zrozumiloai_http_errors_total{{status="503"}} {details["http_errors"]["http_503_total"]}',
    ]
    return '\n'.join(lines) + '\n'
