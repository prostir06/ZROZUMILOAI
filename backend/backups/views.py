"""API views for database backups."""
import logging

from django.http import FileResponse
from rest_framework import status
from rest_framework.permissions import IsAdminUser
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.throttling import ClientIPScopedRateThrottle

from .services import BackupService

logger = logging.getLogger(__name__)


def _run_in_native_thread(fn, *args, **kwargs):
    """Виконати CPU/IO-інтенсивну задачу в native threadpool під gevent."""
    try:
        import gevent.monkey

        if gevent.monkey.is_module_patched('socket'):
            from gevent import get_hub

            return get_hub().threadpool.apply(fn, args, kwargs)
    except ImportError:
        pass
    return fn(*args, **kwargs)


class BackupListCreateView(APIView):
    """List backups or create a new one."""

    permission_classes = (IsAdminUser,)
    throttle_scope = 'backup_create'

    def get_throttles(self):
        if self.request.method == 'POST':
            return [ClientIPScopedRateThrottle()]
        return []

    def get(self, request):
        try:
            service = BackupService()
            return Response({'backups': service.list_backups()})
        except (RuntimeError, OSError) as exc:
            logger.exception('Backup list failed: %s', exc)
            return Response(
                {'error': 'Не вдалося отримати список резервних копій'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

    def post(self, request):
        try:
            service = BackupService()
            backup = _run_in_native_thread(service.create_backup)
            return Response(backup, status=status.HTTP_201_CREATED)
        except (RuntimeError, FileNotFoundError, OSError, PermissionError) as exc:
            logger.exception('Backup create failed: %s', exc)
            return Response(
                {'error': 'Не вдалося створити резервну копію'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )


class BackupDownloadView(APIView):
    """Download a backup file."""

    permission_classes = (IsAdminUser,)

    def get(self, request, filename):
        try:
            service = BackupService()
            path = service.get_backup_path(filename)
            return FileResponse(
                path.open('rb'),
                as_attachment=True,
                filename=path.name,
            )
        except ValueError as exc:
            logger.warning(
                'Invalid backup filename or path traversal attempt (%s): %s',
                filename,
                exc,
            )
            return Response(
                {'error': 'Некоректне ім\'я файлу резервної копії'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        except FileNotFoundError:
            return Response(
                {'error': 'Файл резервної копії не знайдено'},
                status=status.HTTP_404_NOT_FOUND,
            )
        except OSError as exc:
            logger.exception('Backup download failed: %s', exc)
            return Response(
                {'error': 'Не вдалося завантажити резервну копію'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )


class BackupDeleteView(APIView):
    """Delete a backup file."""

    permission_classes = (IsAdminUser,)

    def delete(self, request, filename):
        try:
            service = BackupService()
            result = service.delete_backup(filename)
            return Response(result)
        except ValueError as exc:
            logger.warning(
                'Invalid backup filename or path traversal attempt (%s): %s',
                filename,
                exc,
            )
            return Response(
                {'error': 'Некоректне ім\'я файлу резервної копії'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        except FileNotFoundError:
            return Response(
                {'error': 'Файл резервної копії не знайдено'},
                status=status.HTTP_404_NOT_FOUND,
            )
        except OSError as exc:
            logger.exception('Backup delete failed: %s', exc)
            return Response(
                {'error': 'Не вдалося видалити резервну копію'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
