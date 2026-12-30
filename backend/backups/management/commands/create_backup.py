"""Створити файл резервної копії БД у BACKUP_DIR (для cron / ops)."""
import logging

from django.core.cache import cache
from django.core.management.base import BaseCommand, CommandError

from backups.services import BackupService

logger = logging.getLogger(__name__)
_BACKUP_LOCK_KEY = 'backups:scheduled_lock'


class Command(BaseCommand):
    help = 'Створює SQL/SQLite backup у BACKUP_DIR і друкує ім\'я файлу.'

    def add_arguments(self, parser):
        parser.add_argument(
            '--no-media',
            action='store_true',
            help='Створити бекап без вмісту директорії media',
        )

    def handle(self, *args, **options):
        lock_acquired = False
        try:
            if not cache.add(_BACKUP_LOCK_KEY, '1', timeout=660):
                raise CommandError('Резервне копіювання вже виконується')
            lock_acquired = True
        except CommandError:
            raise
        except Exception as exc:
            logger.warning('Backup lock cache unavailable, proceeding without lock: %s', exc)

        service = BackupService()
        include_media = not options.get('no_media', False)
        try:
            info = service.create_backup(include_media=include_media)
        except Exception as exc:
            raise CommandError(f'Backup failed: {exc}') from exc
        finally:
            if lock_acquired:
                try:
                    cache.delete(_BACKUP_LOCK_KEY)
                except Exception as exc:
                    logger.warning('Failed to release backup lock: %s', exc)

        filename = info.get('filename', '')
        has_media = info.get('has_media', False)
        self.stdout.write(
            self.style.SUCCESS(f'{filename} (has_media={has_media})'),
        )
