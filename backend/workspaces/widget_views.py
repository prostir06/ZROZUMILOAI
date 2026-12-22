"""
Public widget API та admin-управління WidgetToken.

Усі публічні endpoints автентифікуються через Widget-Token.
Відповіді — JSON (DRF Response). Помилки обгортаються у try/except
із зрозумілими HTTP-статусами.
"""
import logging

from django.db import DatabaseError
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAdminUser
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.throttling import (
    ClientIPScopedRateThrottle,
    WidgetTokenScopedRateThrottle,
)
from chats.services import extract_prompt_from_messages
from config.http_utils import (
    as_dict_payload,
    as_trimmed_str,
    validate_chat_messages,
    validation_error_message,
)
from llm.chat import run_chat

from .models import WidgetToken
from .serializers import (
    WidgetTokenCreateResponseSerializer,
    WidgetTokenCreateSerializer,
    WidgetTokenSerializer,
)
from .services import get_workspace_or_404
from .widget_auth import (
    WidgetTokenAuthentication,
    WidgetTokenPermission,
    verify_widget_feedback_token,
)

logger = logging.getLogger(__name__)


class WidgetConfigView(APIView):
    """Повернути конфіг workspace для embed-віджета (JSON)."""

    authentication_classes = (WidgetTokenAuthentication,)
    permission_classes = (WidgetTokenPermission,)
    throttle_classes = (WidgetTokenScopedRateThrottle,)
    throttle_scope = 'widget_config'

    def get(self, request):
        try:
            widget_token = request.auth
            workspace = widget_token.workspace
            model = (workspace.model_names or [None])[0]
            faq = workspace.embed_faq_questions or []
            if not isinstance(faq, list):
                faq = []
            faq = [str(item).strip() for item in faq if str(item).strip()][:8]
            greeting = (workspace.embed_greeting or '').strip()
            if not greeting:
                greeting = f'Вітаю! Я Помічник workspace «{workspace.name}».'
            return Response({
                'workspace': {
                    'id': workspace.id,
                    'name': workspace.name,
                    'temperature': workspace.temperature,
                    'model_names': workspace.model_names,
                },
                'model': model,
                'greeting': greeting,
                'faq_questions': faq,
                'openedx_course_id': (
                    widget_token.openedx_course_id
                    or workspace.meilisearch_course_id
                    or ''
                ),
            })
        except Exception:
            logger.exception('WidgetConfigView failed')
            return Response(
                {'error': 'Не вдалося завантажити конфіг віджета'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )


class WidgetChatView(APIView):
    """
    Чат endpoint, обмежений workspace токена.

    Course scope: якщо openedx_course_id заданий на token або workspace,
    клієнт не може його перевизначити (ACL).
    """

    authentication_classes = (WidgetTokenAuthentication,)
    permission_classes = (WidgetTokenPermission,)
    throttle_classes = (WidgetTokenScopedRateThrottle,)
    throttle_scope = 'widget_chat'

    def post(self, request):
        payload = as_dict_payload(request.data)
        if payload is None:
            return Response(
                {'error': 'Некоректний формат запиту'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        widget_token = request.auth
        workspace = widget_token.workspace
        model = (workspace.model_names or [None])[0]
        if model:
            model = str(model).strip()

        if not model:
            return Response(
                {'error': 'Модель не налаштована для workspace'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        messages = payload.get('messages', [])
        stream = payload.get('stream', False) is True

        try:
            validate_chat_messages(messages)
        except ValidationError as exc:
            return Response(
                {'error': validation_error_message(exc)},
                status=status.HTTP_400_BAD_REQUEST,
            )

        now = timezone.now()
        if (
            widget_token.last_used_at is None
            or (now - widget_token.last_used_at).total_seconds() >= 60
        ):
            # Оновлення last_used не повинно валити чат при збої БД.
            try:
                widget_token.last_used_at = now
                widget_token.save(update_fields=['last_used_at'])
            except DatabaseError as exc:
                logger.warning(
                    'Failed to update last_used_at for token %s: %s',
                    getattr(widget_token, 'pk', '?'),
                    exc,
                )

        # Token/workspace course scope має пріоритет над клієнтським override.
        locked_course = (
            (widget_token.openedx_course_id or '').strip()
            or (workspace.meilisearch_course_id or '').strip()
        )
        if locked_course:
            course_id = locked_course
        else:
            raw_course = as_trimmed_str(payload, 'openedx_course_id')
            if raw_course is None:
                return Response(
                    {'error': 'openedx_course_id має бути рядком'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            course_id = raw_course or None

        widget_token = getattr(request, 'auth', None)
        token_label = (
            ((getattr(widget_token, 'label', '') or '').strip() or getattr(widget_token, 'token_prefix', ''))
            if widget_token is not None
            else ''
        )
        widget_sender = f'Widget ({token_label})'[:150] if token_label else 'Widget guest'

        try:
            return run_chat(
                model=model,
                messages=messages,
                stream=stream,
                workspace=workspace,
                user=None,
                sent_by=widget_sender,
                channel='widget',
                prompt=extract_prompt_from_messages(messages),
                meilisearch_course_id=course_id,
            )
        except Exception:
            logger.exception(
                'WidgetChatView failed (workspace=%s)',
                getattr(workspace, 'pk', '?'),
            )
            return Response(
                {'error': 'Помилка обробки чату віджета'},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )


class WidgetTokenListCreateView(APIView):
    """Список / створення widget tokens (лише admin)."""

    permission_classes = (IsAdminUser,)

    def get(self, request, workspace_id):
        workspace = self._get_workspace(workspace_id)
        tokens = workspace.widget_tokens.all()
        serializer = WidgetTokenSerializer(tokens, many=True)
        return Response(serializer.data)

    def post(self, request, workspace_id):
        workspace = self._get_workspace(workspace_id)
        serializer = WidgetTokenCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        try:
            raw_token, token = WidgetToken.create_for_workspace(
                workspace,
                label=serializer.validated_data.get('label', ''),
                openedx_course_id=serializer.validated_data.get(
                    'openedx_course_id',
                    '',
                ),
            )
        except Exception:
            logger.exception(
                'WidgetToken create failed (workspace=%s)',
                workspace_id,
            )
            return Response(
                {'error': 'Не вдалося створити widget token'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        data = WidgetTokenCreateResponseSerializer(token).data
        data['token'] = raw_token
        return Response(data, status=status.HTTP_201_CREATED)

    def _get_workspace(self, workspace_id):
        return get_workspace_or_404(workspace_id)


class WidgetTokenDeleteView(APIView):
    """Відкликати widget token (лише admin)."""

    permission_classes = (IsAdminUser,)

    def delete(self, request, workspace_id, token_id):
        try:
            token = WidgetToken.objects.get(
                pk=token_id,
                workspace_id=workspace_id,
            )
        except WidgetToken.DoesNotExist:
            return Response(
                {'error': 'Token не знайдено'},
                status=status.HTTP_404_NOT_FOUND,
            )

        try:
            token.delete()
        except DatabaseError as exc:
            logger.exception('Failed to delete widget token %s: %s', token_id, exc)
            return Response(
                {'error': 'Не вдалося видалити token'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
        return Response({'deleted': token_id})


class WidgetFeedbackView(APIView):
    """
    Feedback 👍/👎 для запису чату з embed (Widget-Token).

    Доступ лише до логів того ж workspace, що й токен.
    Тіло запиту JSON: {"feedback": "up"|"down"|"", "needs_handoff": bool}.
    """

    authentication_classes = (WidgetTokenAuthentication,)
    permission_classes = (WidgetTokenPermission,)
    throttle_classes = (ClientIPScopedRateThrottle,)
    throttle_scope = 'widget_chat'

    def post(self, request, log_id):
        from chats.feedback import apply_feedback_fields, save_log_feedback
        from chats.models import WorkspaceChatLog

        widget_token = request.auth
        payload = request.data if isinstance(request.data, dict) else None
        feedback_token = payload.get('feedback_token') if payload is not None else None
        if not verify_widget_feedback_token(
            feedback_token,
            log_id,
            widget_token.workspace_id,
        ):
            return Response(
                {'error': 'Недійсний або прострочений токен відгуку'},
                status=status.HTTP_403_FORBIDDEN,
            )

        if 'feedback' not in payload and 'needs_handoff' not in payload:
            return Response(
                {'error': 'Вкажіть feedback або needs_handoff'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            log = WorkspaceChatLog.objects.select_related('workspace').get(
                pk=log_id,
                workspace_id=widget_token.workspace_id,
                channel='widget',
                user__isnull=True,
            )
        except WorkspaceChatLog.DoesNotExist:
            return Response(
                {'error': 'Запис не знайдено'},
                status=status.HTTP_404_NOT_FOUND,
            )
        except DatabaseError as exc:
            logger.exception('Database error retrieving log %s: %s', log_id, exc)
            return Response(
                {'error': 'Помилка бази даних'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        try:
            error = apply_feedback_fields(log, payload)
            if error is not None:
                return error

            error = save_log_feedback(log)
            if error is not None:
                return error

            return Response({
                'id': log.pk,
                'feedback': log.feedback,
                'needs_handoff': log.needs_handoff,
            })
        except Exception:
            logger.exception(
                'WidgetFeedbackView failed (log_id=%s)',
                log_id,
            )
            return Response(
                {'error': 'Не вдалося зберегти відгук'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
