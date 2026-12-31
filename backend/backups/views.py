"""API views for database backups."""
import logging

from django.core.cache import cache
from django.http import FileResponse
from rest_framework import status
from rest_framework.permissions import IsAdminUser
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.throttling import ClientIPScopedRateThrottle
from config.middleware import get_request_id

from .services import BackupService
from .tasks import BACKUP_TASK_CACHE_TTL, _backup_task_key, create_manual_backup

logger = logging.getLogger(__name__)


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
            async_res = create_manual_backup.delay(request_id=get_request_id())
            task_id = str(async_res.id)
            initial = {'status': 'pending', 'result': None, 'error': ''}
            cache.add(
                _backup_task_key(task_id),
                initial,
                timeout=BACKUP_TASK_CACHE_TTL,
            )
            state = cache.get(_backup_task_key(task_id))
            if not isinstance(state, dict):
                state = initial
            return Response(
                {
                    'task_id': task_id,
                    'status': state.get('status', 'pending'),
                    'result': state.get('result'),
                    'error': state.get('error', ''),
                },
                status=status.HTTP_202_ACCEPTED,
            )
        except Exception as exc:
            logger.exception('Backup enqueue failed: %s', exc)
            return Response(
                {'error': 'Не вдалося запустити створення резервної копії'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )


class BackupTaskStatusView(APIView):
    """Poll status of an async manual backup task."""

    permission_classes = (IsAdminUser,)

    def get(self, request, task_id):
        state = cache.get(_backup_task_key(task_id))
        if not isinstance(state, dict):
            return Response(
                {'error': 'Задачу резервного копіювання не знайдено'},
                status=status.HTTP_404_NOT_FOUND,
            )
        return Response({
            'task_id': str(task_id),
            'status': state.get('status', 'pending'),
            'result': state.get('result'),
            'error': state.get('error', ''),
        })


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
