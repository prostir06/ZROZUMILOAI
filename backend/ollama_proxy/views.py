"""Views for Ollama proxy API."""
import json
import logging

import requests
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAdminUser, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.throttling import ClientIPScopedRateThrottle
from chats.services import decode_stream_line, extract_prompt_from_messages
from config.http_utils import (
    as_dict_payload,
    as_trimmed_str,
    release_idle_db_connection,
    validate_chat_messages,
    validation_error_message,
)
from llm.chat import run_chat
from llm.factory import invalidate_models_list_cache, list_all_models
from llm.ollama_provider import OllamaProvider
from workspaces.services import (
    get_allowed_model_names,
    resolve_workspace_for_chat,
)

from .services import OllamaService

logger = logging.getLogger(__name__)


class OllamaHealthView(APIView):
    """Check LLM provider connection status."""

    permission_classes = (IsAuthenticated,)

    def get(self, request):
        ollama = OllamaProvider()
        ollama_ok = ollama.health()
        ollama_data = {'connected': ollama_ok}
        data = {
            'connected': ollama_ok,
            'ollama': ollama_data,
        }
        if request.user.is_staff:
            data['base_url'] = ollama.base_url
            ollama_data['base_url'] = ollama.base_url
        return Response(data)


class ModelListView(APIView):
    """List available models from all configured LLM providers."""

    permission_classes = (IsAuthenticated,)

    def get(self, request):
        try:
            data = list_all_models()
            allowed = get_allowed_model_names(request.user)
            if allowed is not None:
                models = data.get('models', [])
                data['models'] = [
                    model for model in models
                    if model.get('name') in allowed
                ]
            return Response(data)
        except requests.RequestException as exc:
            logger.warning('Failed to fetch Ollama model list: %s', exc)
            return Response(
                {'error': 'Не вдалося підключитися до Ollama'},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )


class ModelPullView(APIView):
    """Pull (download) a new model with streaming progress."""

    permission_classes = (IsAdminUser,)

    def post(self, request):
        payload = as_dict_payload(request.data)
        if payload is None:
            return Response(
                {'error': 'Некоректний формат запиту'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        name = as_trimmed_str(payload, 'name')
        if name is None or not name:
            return Response(
                {'error': 'Параметр name обов\'язковий'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if len(name) > 200:
            return Response(
                {'error': 'Некоректне ім\'я моделі'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        service = OllamaService()
        release_idle_db_connection()

        def event_stream():
            response = None
            try:
                response = service.pull_model(name)
                for line in response.iter_lines():
                    decoded = decode_stream_line(line)
                    if decoded:
                        yield f'data: {decoded}\n\n'
                yield 'data: {"status":"done"}\n\n'
                invalidate_models_list_cache()
            except requests.RequestException as exc:
                logger.warning('Ollama model pull stream failed for %s: %s', name, exc)
                payload = json.dumps({'error': 'Не вдалося завантажити модель з Ollama'})
                yield f'data: {payload}\n\n'
            except Exception as exc:
                logger.exception('Unexpected error in Ollama model pull stream for %s: %s', name, exc)
                payload = json.dumps({'error': 'Неочікувана помилка завантаження моделі'})
                yield f'data: {payload}\n\n'
            finally:
                if response is not None:
                    try:
                        response.close()
                    except Exception as exc:
                        logger.debug('Error closing pull stream response: %s', exc)
                release_idle_db_connection()

        from django.http import StreamingHttpResponse
        response = StreamingHttpResponse(
            event_stream(),
            content_type='text/event-stream',
        )
        response['Cache-Control'] = 'no-cache'
        response['X-Accel-Buffering'] = 'no'
        return response


class ModelDeleteView(APIView):
    """Delete an installed model."""

    permission_classes = (IsAdminUser,)

    def delete(self, request):
        payload = as_dict_payload(request.data)
        if payload is None:
            return Response(
                {'error': 'Некоректний формат запиту'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        name = as_trimmed_str(payload, 'name')
        if name is None or not name:
            return Response(
                {'error': 'Параметр name обов\'язковий'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if len(name) > 200:
            return Response(
                {'error': 'Некоректне ім\'я моделі'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        service = OllamaService()
        try:
            data = service.delete_model(name)
            invalidate_models_list_cache()
            return Response(data)
        except requests.RequestException as exc:
            logger.warning('Failed to delete Ollama model %s: %s', name, exc)
            return Response(
                {'error': 'Не вдалося видалити модель в Ollama'},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )


class ChatView(APIView):
    """Chat with the selected Ollama model."""

    permission_classes = (IsAuthenticated,)
    throttle_classes = (ClientIPScopedRateThrottle,)
    throttle_scope = 'user_chat'

    def post(self, request):
        payload = as_dict_payload(request.data)
        if payload is None:
            return Response(
                {'error': 'Некоректний формат запиту'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        model = as_trimmed_str(payload, 'model')
        messages = payload.get('messages', [])
        stream = payload.get('stream', False) is True
        workspace_id = payload.get('workspace_id')

        if model is None or not model:
            return Response(
                {'error': 'Параметр model обов\'язковий'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if len(model) > 200:
            return Response(
                {'error': 'Некоректне ім\'я моделі'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            validate_chat_messages(messages)
        except ValidationError as exc:
            return Response(
                {'error': validation_error_message(exc)},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # ACL моделі перевіряє resolve_workspace_for_chat (без зайвого M2M).
        try:
            workspace = resolve_workspace_for_chat(
                request.user,
                model,
                workspace_id,
            )
        except ValidationError as exc:
            return Response(
                {'error': validation_error_message(exc)},
                status=status.HTTP_400_BAD_REQUEST,
            )
        except PermissionDenied as exc:
            return Response(
                {'error': str(exc.detail)},
                status=status.HTTP_403_FORBIDDEN,
            )

        # Workspace course scope має пріоритет над клієнтським override.
        locked_course = (
            (workspace.meilisearch_course_id or '').strip() if workspace else ''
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

        return run_chat(
            model=model,
            messages=messages,
            stream=stream,
            workspace=workspace,
            user=request.user,
            channel='web',
            prompt=extract_prompt_from_messages(messages),
            meilisearch_course_id=course_id,
        )
