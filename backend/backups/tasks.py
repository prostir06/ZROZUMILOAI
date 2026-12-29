"""Celery-задача для планового створення резервних копій та ротації старих файлів."""
import logging
import time
from pathlib import Path

from celery import shared_task
from django.conf import settings

from config.http_utils import release_idle_db_connection

from .engine.archive import ALLOWED_EXTENSIONS
from .services import BackupService

logger = logging.getLogger(__name__)


def _prune_old_backups(backup_dir: Path, keep_days: int) -> int:
    if keep_days <= 0 or not backup_dir.exists():
        return 0
    cutoff = time.time() - (keep_days * 86400)
    pruned = 0
    for entry in backup_dir.iterdir():
        if not entry.is_file():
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


@shared_task(
    soft_time_limit=600,
    time_limit=660,
)
def create_scheduled_backup() -> dict:
    """Створити плановий backup у Celery та видалити копії старіші за BACKUP_KEEP_DAYS."""
    release_idle_db_connection()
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
        release_idle_db_connection()
