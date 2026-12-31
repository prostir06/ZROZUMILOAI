"""Admin API for workspace chat logs (Chats Info dashboard)."""
import logging

from django.core.cache import cache
from rest_framework import status
from rest_framework.permissions import IsAdminUser, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from config.middleware import get_request_id
from workspaces.permissions import (
    IsAdminOrCurator,
    can_manage_workspace,
    get_manageable_workspaces,
    is_admin,
)

from .analytics_service import filter_logs_by_date_range
from .export_service import (
    build_export_response,
    build_export_timestamp,
    iter_serialized_logs,
    parse_export_format,
)
from .feedback import ALLOWED_FEEDBACK, apply_feedback_fields, save_log_feedback
from .models import WorkspaceChatLog
from .serializers import WorkspaceChatLogSerializer
from .services import ALLOWED_CHANNELS
from .tasks import (
    CHAT_ANALYSIS_TASK_TTL,
    _analysis_task_key,
    analyze_chat_table_task,
)

logger = logging.getLogger(__name__)


def filtered_chat_logs(params, user=None, *, with_workspace=True):
    """Та сама вибірка, що в таблиці Chats Info (обмежена для куратора)."""
    logs = WorkspaceChatLog.objects.all()
    if with_workspace:
        logs = logs.select_related('workspace')
    if user is not None and not is_admin(user):
        logs = logs.filter(workspace__in=get_manageable_workspaces(user))
    needs_handoff = params.get('needs_handoff')
    if needs_handoff in (True, '1', 'true', 'yes'):
        logs = logs.filter(needs_handoff=True)
    elif needs_handoff in (False, '0', 'false', 'no'):
        logs = logs.filter(needs_handoff=False)

    feedback = params.get('feedback')
    if feedback is not None and feedback in ALLOWED_FEEDBACK:
        logs = logs.filter(feedback=feedback)

    workspace_id = params.get('workspace_id')
    if workspace_id in (None, ''):
        workspace_id = params.get('workspace')
    if workspace_id not in (None, '') and not isinstance(workspace_id, bool):
        try:
            logs = logs.filter(workspace_id=int(workspace_id))
        except (ValueError, TypeError) as exc:
            logger.debug('Ignoring invalid workspace_id filter %r: %s', workspace_id, exc)

    is_resolved = params.get('is_resolved')
    if is_resolved in (True, '1', 'true', 'yes'):
        logs = logs.filter(is_resolved=True)
    elif is_resolved in (False, '0', 'false', 'no'):
        logs = logs.filter(is_resolved=False)

    date_range = params.get('range')
    if date_range in ('today', '7d', '30d'):
        logs = filter_logs_by_date_range(logs, date_range)

    channel = params.get('channel')
    if channel in ALLOWED_CHANNELS:
        logs = logs.filter(channel=channel)

    return logs


class WorkspaceChatLogListView(APIView):
    """Список записаних чатів workspace (admin і куратор) з фільтрами і пагінацією."""

    permission_classes = (IsAdminOrCurator,)

    def get(self, request):
        try:
            logs = filtered_chat_logs(request.query_params, user=request.user)

            try:
                limit = min(max(int(request.query_params.get('limit', 50)), 1), 200)
                offset = max(int(request.query_params.get('offset', 0)), 0)
            except (TypeError, ValueError) as exc:
                logger.debug('Invalid pagination params, using defaults: %s', exc)
                limit, offset = 50, 0

            total = logs.count()
            if total == 0 or offset >= total:
                return Response({
                    'count': total,
                    'limit': limit,
                    'offset': offset,
                    'results': [],
                })
            page = logs[offset:offset + limit]
            serializer = WorkspaceChatLogSerializer(page, many=True)
            return Response({
                'count': total,
                'limit': limit,
                'offset': offset,
                'results': serializer.data,
            })
        except Exception as exc:
            logger.exception('Помилка отримання списку chat logs: %s', exc)
            return Response(
                {'error': 'Не вдалося завантажити записи чатів'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )


class WorkspaceChatLogHandoffCountView(APIView):
    """Кількість нерозглянутих handoff-звернень для адміна або куратора."""

    permission_classes = (IsAdminOrCurator,)

    def get(self, request):
        try:
            count = filtered_chat_logs(
                {'needs_handoff': True, 'is_resolved': False},
                user=request.user,
                with_workspace=False,
            ).count()
            return Response({'count': count})
        except Exception as exc:  # noqa: BLE001
            logger.exception('Помилка підрахунку handoff-звернень: %s', exc)
            return Response(
                {'error': 'Не вдалося отримати кількість handoff-звернень'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )


class WorkspaceChatLogDetailView(APIView):
    """Оновити feedback/handoff/is_resolved (admin/куратор) або видалити запис (admin)."""

    def get_permissions(self):
        if self.request.method == 'DELETE':
            return [IsAdminUser()]
        return [IsAdminOrCurator()]

    def patch(self, request, log_id):
        try:
            log = WorkspaceChatLog.objects.select_related('workspace').get(
                pk=log_id,
            )
        except WorkspaceChatLog.DoesNotExist:
            return Response(
                {'error': 'Запис не знайдено'},
                status=status.HTTP_404_NOT_FOUND,
            )

        if log.workspace is None or not can_manage_workspace(request.user, log.workspace):
            return Response(
                {'error': 'Доступ заборонено'},
                status=status.HTTP_403_FORBIDDEN,
            )

        error = apply_feedback_fields(log, request.data, allow_resolved=True)
        if error is not None:
            return error

        error = save_log_feedback(log, include_resolved=True)
        if error is not None:
            return error

        return Response(WorkspaceChatLogSerializer(log).data)

    def delete(self, request, log_id):
        try:
            deleted, _ = WorkspaceChatLog.objects.filter(pk=log_id).delete()
        except Exception as exc:
            logger.exception('Помилка видалення chat log %s: %s', log_id, exc)
            return Response(
                {'error': 'Помилка видалення запису'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        if not deleted:
            return Response(
                {'error': 'Запис не знайдено'},
                status=status.HTTP_404_NOT_FOUND,
            )
        return Response({'deleted': log_id})


class WorkspaceChatLogFeedbackView(APIView):
    """
    Feedback 👍/👎 та handoff для запису чату.

    Власник log або staff. Логи віджета (user_id is None) — лише staff;
    embed feedback йде через Widget-Token API.
    """

    permission_classes = (IsAuthenticated,)

    def post(self, request, log_id):
        try:
            log = WorkspaceChatLog.objects.select_related('workspace').get(
                pk=log_id,
            )
        except WorkspaceChatLog.DoesNotExist:
            return Response(
                {'error': 'Запис не знайдено'},
                status=status.HTTP_404_NOT_FOUND,
            )

        if not request.user.is_staff:
            if log.user_id is None or log.user_id != request.user.pk:
                return Response(
                    {'error': 'Запис не знайдено'},
                    status=status.HTTP_404_NOT_FOUND,
                )

        error = apply_feedback_fields(log, request.data)
        if error is not None:
            return error

        error = save_log_feedback(log)
        if error is not None:
            return error

        return Response(WorkspaceChatLogSerializer(log).data)


_ANALYSIS_ALLOWED_KEYS = frozenset({
    'needs_handoff',
    'feedback',
    'workspace_id',
    'workspace',
    'is_resolved',
    'range',
    'channel',
})


class WorkspaceChatLogAnalysisView(APIView):
    """Дашборд: локальна модель аналізує поточну таблицю чатів."""

    permission_classes = (IsAdminOrCurator,)
    throttle_scope = 'log_analysis'

    def get_throttles(self):
        from accounts.throttling import ClientIPScopedRateThrottle

        return [ClientIPScopedRateThrottle()]

    def post(self, request):
        raw_params = request.data if isinstance(request.data, dict) else {}
        params = {k: raw_params[k] for k in _ANALYSIS_ALLOWED_KEYS if k in raw_params}
        logs = filtered_chat_logs(params, user=request.user)
        if logs.count() == 0:
            from .table_analysis import analyze_chat_table

            return Response(analyze_chat_table(logs, provider=None, model=''))

        try:
            async_res = analyze_chat_table_task.delay(
                params,
                request.user.id,
                request_id=get_request_id(),
            )
            task_id = str(async_res.id)
            initial = {
                'status': 'pending',
                'user_id': request.user.id,
                'result': None,
                'error': '',
                'code': '',
            }
            cache.add(
                _analysis_task_key(task_id),
                initial,
                timeout=CHAT_ANALYSIS_TASK_TTL,
            )
            state = cache.get(_analysis_task_key(task_id))
            if not isinstance(state, dict):
                state = initial
            return Response(
                {
                    'task_id': task_id,
                    'status': state.get('status', 'pending'),
                    'result': state.get('result'),
                    'error': state.get('error', ''),
                    'code': state.get('code', ''),
                },
                status=status.HTTP_202_ACCEPTED,
            )
        except Exception as exc:
            logger.exception('Failed to enqueue chat table analysis: %s', exc)
            return Response(
                {'error': 'Не вдалося запустити аналіз таблиці'},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )


class WorkspaceChatLogAnalysisStatusView(APIView):
    """Отримати статус фонової задачі AI-аналізу таблиці чатів."""

    permission_classes = (IsAdminOrCurator,)

    def get(self, request, task_id):
        state = cache.get(_analysis_task_key(task_id))
        if not isinstance(state, dict):
            return Response(
                {'error': 'Задачу аналізу не знайдено'},
                status=status.HTTP_404_NOT_FOUND,
            )
        owner_id = state.get('user_id')
        if not is_admin(request.user) and owner_id != request.user.id:
            return Response(
                {'error': 'Задачу аналізу не знайдено'},
                status=status.HTTP_404_NOT_FOUND,
            )
        return Response({
            'task_id': str(task_id),
            'status': state.get('status', 'pending'),
            'result': state.get('result'),
            'error': state.get('error', ''),
            'code': state.get('code', ''),
        })


class WorkspaceChatLogClearView(APIView):
    """Очистити всі записи Chats Info (лише admin)."""

    permission_classes = (IsAdminUser,)

    def delete(self, request):
        try:
            deleted, _ = WorkspaceChatLog.objects.all().delete()
            return Response({'deleted': deleted})
        except Exception as exc:
            logger.exception('Помилка очищення chat logs: %s', exc)
            return Response(
                {'error': 'Помилка очищення записів'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )


class WorkspaceChatLogExportView(APIView):
    """Експорт записів Chats Info (admin і куратор)."""

    permission_classes = (IsAdminOrCurator,)

    def get(self, request):
        export_format = parse_export_format(request)

        try:
            logs = filtered_chat_logs(
                request.query_params,
                user=request.user,
            ).order_by('-created_at')
            timestamp = build_export_timestamp(logs)
            rows = iter_serialized_logs(logs)
            return build_export_response(rows, export_format, timestamp=timestamp)
        except ValueError as exc:
            logger.warning('Некоректні параметри експорту chat logs: %s', exc)
            return Response(
                {'error': 'Некоректні параметри експорту'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        except Exception as exc:
            logger.exception('Помилка експорту chat logs: %s', exc)
            return Response(
                {'error': 'Не вдалося виконати експорт'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
