"""Celery-задача для планового створення резервних копій та ротації старих файлів."""
import logging
import time
from pathlib import Path
import uuid

from celery import shared_task
from django.conf import settings
from django.core.cache import cache

from config.http_utils import release_idle_db_connection
from config.middleware import get_request_id, set_request_id

from .engine.archive import ALLOWED_EXTENSIONS
from .services import BackupService

logger = logging.getLogger(__name__)


def _prune_old_backups(backup_dir: Path, keep_days: int) -> int:
    if keep_days <= 0 or not backup_dir.exists():
        return 0
    cutoff = time.time() - (keep_days * 86400)
    pruned = 0
    for entry in backup_dir.iterdir():
        if not entry.is_file() or entry.name.startswith('.'):
            continue
        if not any(entry.name.endswith(ext) for ext in ALLOWED_EXTENSIONS):
            continue
        try:
            if entry.stat().st_mtime < cutoff:
                entry.unlink()
                pruned += 1
        except OSError as exc:
            logger.warning('Failed to prune old backup %s: %s', entry.name, exc)
    return pruned


_BACKUP_LOCK_KEY = 'backups:active_lock'
BACKUP_TASK_CACHE_PREFIX = 'backup_task:'
BACKUP_TASK_CACHE_TTL = 3600


def _backup_task_key(task_id: str) -> str:
    return f'{BACKUP_TASK_CACHE_PREFIX}{task_id}'


@shared_task(
    bind=True,
    soft_time_limit=600,
    time_limit=660,
)
def create_manual_backup(self, request_id: str = '-') -> dict:
    """Асинхронне створення резервної копії з адмін-панелі."""
    release_idle_db_connection()
    prev_request_id = get_request_id()
    set_request_id(request_id or '-')
    task_id = self.request.id
    lock_token = uuid.uuid4().hex
    acquired = cache.add(_BACKUP_LOCK_KEY, lock_token, timeout=660)
    if not acquired:
        if task_id:
            cache.set(
                _backup_task_key(task_id),
                {
                    'status': 'failed',
                    'result': None,
                    'error': 'Резервне копіювання вже виконується',
                },
                timeout=BACKUP_TASK_CACHE_TTL,
            )
        set_request_id(prev_request_id)
        release_idle_db_connection()
        raise RuntimeError('Резервне копіювання вже виконується')

    try:
        service = BackupService()
        info = service.create_backup()
        payload = {'status': 'completed', 'result': info, 'error': ''}
        if task_id:
            cache.set(_backup_task_key(task_id), payload, timeout=BACKUP_TASK_CACHE_TTL)
        return info
    except Exception as exc:
        logger.exception('Manual backup task %s failed: %s', task_id, exc)
        if task_id:
            cache.set(
                _backup_task_key(task_id),
                {
                    'status': 'failed',
                    'result': None,
                    'error': 'Не вдалося створити резервну копію',
                },
                timeout=BACKUP_TASK_CACHE_TTL,
            )
        raise
    finally:
        if cache.get(_BACKUP_LOCK_KEY) == lock_token:
            cache.delete(_BACKUP_LOCK_KEY)
        set_request_id(prev_request_id)
        release_idle_db_connection()


@shared_task(
    soft_time_limit=600,
    time_limit=660,
)
def create_scheduled_backup() -> dict:
    """Створити плановий backup у Celery та видалити копії старіші за BACKUP_KEEP_DAYS."""
    release_idle_db_connection()
    lock_token = uuid.uuid4().hex
    if not cache.add(_BACKUP_LOCK_KEY, lock_token, timeout=660):
        logger.info('Scheduled backup already running; skipping duplicate trigger')
        return {'status': 'skipped', 'reason': 'already_running'}
    try:
        service = BackupService()
        info = service.create_backup()
        keep_days = max(0, int(getattr(settings, 'BACKUP_KEEP_DAYS', 14) or 0))
        pruned = _prune_old_backups(service.backup_dir, keep_days)
        logger.info(
            'Scheduled backup created: %s (%s bytes), pruned=%s',
            info.get('filename'),
            info.get('size'),
            pruned,
        )
        return {'status': 'ok', 'filename': info.get('filename'), 'pruned': pruned}
    finally:
        if cache.get(_BACKUP_LOCK_KEY) == lock_token:
            cache.delete(_BACKUP_LOCK_KEY)
        release_idle_db_connection()
