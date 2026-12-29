"""
Спільна логіка чату для різних LLM-провайдерів.

Точка входу для ChatView та WidgetChatView: підготовка повідомлень (RAG),
вибір провайдера, streaming/non-streaming відповідь у форматі Ollama SSE.
Sources (citations) відправляються окремим SSE-події `sources` або полем JSON.
"""
import json
import logging

import requests
from django.conf import settings
from django.http import StreamingHttpResponse
from rest_framework import status
from rest_framework.response import Response

from chats.services import (
    content_from_ollama_chunk,
    decode_stream_line,
    extract_response_from_ollama_payload,
    log_workspace_chat_exchange,
)
from config.http_utils import release_idle_db_connection
from workspaces.rag.service import extract_last_user_message
from workspaces.services import (
    get_ollama_options,
    prepare_chat_messages,
)
from workspaces.widget_auth import sign_widget_feedback_token

from .admission import (
    OLLAMA_BUSY_CODE,
    OLLAMA_BUSY_MESSAGE,
    RETRY_AFTER_SECONDS,
    AdmissionUnavailable,
    OllamaBusy,
    acquire_ollama_slot,
    mark_ollama_admitted,
    release_ollama_slot,
)
from .base import LLMConnectionError, LLMProviderError, LLMTimeoutError
from .factory import resolve_provider

logger = logging.getLogger(__name__)


def _ollama_busy_response():
    response = Response(
        {'error': OLLAMA_BUSY_MESSAGE, 'code': OLLAMA_BUSY_CODE},
        status=status.HTTP_429_TOO_MANY_REQUESTS,
    )
    response['Retry-After'] = RETRY_AFTER_SECONDS
    return response


def _provider_error_response(exc, *, stream=False):
    """Уніфікована відповідь API при помилці LLM-провайдера (без витоку деталей винятку)."""
    if (
        isinstance(exc, AdmissionUnavailable)
        or exc == 'Сервіс тимчасово недоступний через збій черги запитів.'
    ):
        message = 'Сервіс тимчасово недоступний через збій черги запитів.'
    elif isinstance(exc, LLMTimeoutError):
        message = 'Час очікування відповіді LLM вичерпано'
    elif isinstance(exc, LLMConnectionError):
        message = 'Помилка звернення до LLM-сервісу'
    elif isinstance(exc, LLMProviderError):
        raw_message = str(exc)
        if 'Час очікування відповіді LLM вичерпано' in raw_message:
            message = 'Час очікування відповіді LLM вичерпано'
        elif 'Ollama недоступний' in raw_message:
            message = 'Ollama недоступний'
        else:
            message = 'Помилка звернення до LLM-сервісу'
    else:
        message = 'Помилка звернення до LLM-сервісу'
    if stream:
        payload = json.dumps({'error': message})
        return f'data: {payload}\n\n'
    return Response(
        {'error': message},
        status=status.HTTP_503_SERVICE_UNAVAILABLE,
    )


def _stream_error_http_response(exc):
    """StreamingHttpResponse з одиничним SSE-фреймом помилки до старту потоку."""
    # DRF APIView вимагає HttpResponse/StreamingHttpResponse, а не голий SSE-рядок.
    return StreamingHttpResponse(
        iter((_provider_error_response(exc, stream=True),)),
        content_type='text/event-stream',
    )


class _SlotReleasingStreamingHttpResponse(StreamingHttpResponse):
    """StreamingHttpResponse, який звільняє admission-слот при ранньому close()."""

    def __init__(self, *args, on_close=None, **kwargs):
        self._on_close = on_close
        super().__init__(*args, **kwargs)

    def close(self):
        if self._on_close is not None:
            callback = self._on_close
            self._on_close = None
            callback()
        super().close()


def _safe_log_exchange(**kwargs):
    """Безпечний запис у chat log: збій логування не повинен губити відповідь LLM."""
    try:
        return log_workspace_chat_exchange(**kwargs)
    except Exception as exc:
        logger.exception('Unexpected error logging chat exchange: %s', exc)
        return None


def _safe_score(value):
    """Перетворити score у float; некоректні значення → 0.0."""
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _needs_handoff_from_sources(sources, *, workspace=None):
    """
    True, якщо найкращий RAG score нижчий за поріг (ескалація до людини)
    або у workspace з проіндексованими документами знайдено 0 релевантних чанків.
    """
    if not sources:
        if workspace is not None and getattr(workspace, 'pk', None) is not None:
            from workspaces.models import WorkspaceDocument

            return WorkspaceDocument.objects.filter(
                workspace_id=workspace.pk,
                status=WorkspaceDocument.Status.READY,
            ).exists()
        return False
    try:
        min_score = float(getattr(settings, 'RAG_MIN_SCORE', 0.25))
    except (TypeError, ValueError):
        min_score = 0.25
    best = max(_safe_score(item.get('score')) for item in sources)
    return best < min_score


def _prepare_chat_context(messages, workspace, meilisearch_course_id):
    """
    Підготувати messages + sources для провайдера.

    Помилки RAG/Meili не повинні валити весь чат — працюємо без контексту.
    """
    try:
        return prepare_chat_messages(
            messages,
            workspace,
            rag_query=extract_last_user_message(messages),
            meilisearch_course_id=meilisearch_course_id,
        )
    except Exception:
        logger.exception('RAG/chat prep failed; continuing without context')
        safe_messages = [m for m in messages if m.get('role') != 'system']
        system_prompt = (getattr(workspace, 'system_prompt', '') or '').strip() if workspace else ''
        if system_prompt:
            safe_messages.insert(0, {'role': 'system', 'content': system_prompt})
        return safe_messages, []


def run_chat(
    *,
    model,
    messages,
    stream,
    workspace,
    user,
    prompt,
    sent_by='',
    channel='web',
    meilisearch_course_id=None,
    slot_wait_seconds=None,
):
    """
    Виконати чат-запит і повернути DRF Response або StreamingHttpResponse.

    Streaming: спочатку data: {"sources":[...]}, далі Ollama SSE-чанки,
    наприкінці data: {"log_id":..., "needs_handoff":...}.
    Non-streaming: JSON з message + sources + log_id.
    """
    try:
        provider = resolve_provider(workspace=workspace, model_name=model)
    except Exception as exc:
        logger.exception('Failed to resolve LLM provider')
        err = LLMProviderError(str(exc) or 'Провайдер недоступний')
        if stream:
            return _stream_error_http_response(err)
        return _provider_error_response(err, stream=False)
    log_prompt = prompt if prompt is not None else ''

    use_ollama_slot = getattr(provider, 'provider_id', None) != 'openai_compat'
    slot_token = None
    if use_ollama_slot:
        try:
            slot_token = (
                acquire_ollama_slot(wait_seconds=slot_wait_seconds)
                if slot_wait_seconds is not None
                else acquire_ollama_slot()
            )
        except OllamaBusy:
            logger.warning(
                'Ollama busy (workspace=%s)',
                getattr(workspace, 'pk', None),
            )
            return _ollama_busy_response()
        except AdmissionUnavailable as exc:
            logger.error('Admission infrastructure unavailable: %s', exc)
            if stream:
                return _stream_error_http_response(
                    'Сервіс тимчасово недоступний через збій черги запитів.',
                )
            return Response(
                {'error': 'Сервіс тимчасово недоступний. Спробуйте пізніше.'},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

    try:
        if use_ollama_slot:
            with mark_ollama_admitted():
                prepared_messages, sources = _prepare_chat_context(
                    messages,
                    workspace,
                    meilisearch_course_id,
                )
        else:
            prepared_messages, sources = _prepare_chat_context(
                messages,
                workspace,
                meilisearch_course_id,
            )
        needs_handoff = _needs_handoff_from_sources(sources, workspace=workspace)
        options = get_ollama_options(workspace)
    except Exception:
        if slot_token is not None:
            release_ollama_slot(slot_token)
        raise

    if stream:
        slot_released = slot_token is None

        def release_once():
            nonlocal slot_released
            if not slot_released and slot_token is not None:
                slot_released = True
                release_ollama_slot(slot_token)

        def event_stream():
            accumulated = []
            response = None

            try:
                if sources:
                    yield f'data: {json.dumps({"sources": sources})}\n\n'

                try:
                    response = provider.chat(
                        model,
                        prepared_messages,
                        stream=True,
                        options=options,
                    )
                except (LLMProviderError, requests.RequestException) as exc:
                    logger.warning(
                        'Streaming LLM error (workspace=%s, model=%s): %s',
                        getattr(workspace, 'pk', None),
                        model,
                        exc,
                        exc_info=True,
                    )
                    yield _provider_error_response(exc, stream=True)
                    return
                except Exception:
                    logger.exception('Unexpected streaming chat error')
                    yield _provider_error_response(
                        LLMProviderError('Внутрішня помилка чату'),
                        stream=True,
                    )
                    return

                try:
                    for line in response.iter_lines():
                        if not line:
                            continue
                        decoded = decode_stream_line(line)
                        if not decoded:
                            continue
                        yield f'data: {decoded}\n\n'
                        chunk_content = content_from_ollama_chunk(decoded)
                        if chunk_content:
                            accumulated.append(chunk_content)
                except (LLMProviderError, requests.RequestException) as exc:
                    logger.warning(
                        'Streaming LLM error (workspace=%s, model=%s): %s',
                        getattr(workspace, 'pk', None),
                        model,
                        exc,
                        exc_info=True,
                    )
                    yield _provider_error_response(exc, stream=True)
                except Exception:
                    logger.exception('Unexpected streaming chat error')
                    yield _provider_error_response(
                        LLMProviderError('Внутрішня помилка чату'),
                        stream=True,
                    )
                else:
                    log = _safe_log_exchange(
                        workspace=workspace,
                        user=user,
                        sent_by=sent_by,
                        channel=channel,
                        prompt=log_prompt,
                        response=''.join(accumulated),
                        needs_handoff=needs_handoff,
                    )
                    meta = {'needs_handoff': needs_handoff}
                    if log:
                        meta['log_id'] = log.pk
                        if channel == 'widget' and workspace is not None:
                            meta['feedback_token'] = sign_widget_feedback_token(
                                log.pk,
                                workspace.pk,
                            )
                    yield f'data: {json.dumps(meta)}\n\n'
            finally:
                release_once()
                if response is not None and hasattr(response, 'close'):
                    try:
                        response.close()
                    except Exception as exc:
                        logger.warning(
                            'Error closing stream response: %s',
                            exc,
                            exc_info=True,
                        )
                release_idle_db_connection()

        release_idle_db_connection()
        streaming_response = _SlotReleasingStreamingHttpResponse(
            event_stream(),
            content_type='text/event-stream',
            on_close=release_once,
        )
        streaming_response['Cache-Control'] = 'no-cache'
        streaming_response['X-Accel-Buffering'] = 'no'
        return streaming_response

    try:
        release_idle_db_connection()
        try:
            parsed = provider.chat(
                model,
                prepared_messages,
                stream=False,
                options=options,
            )
        except (LLMProviderError, requests.RequestException) as exc:
            logger.warning(
                'Chat provider error (workspace=%s, model=%s): %s',
                getattr(workspace, 'pk', None),
                model,
                exc,
                exc_info=True,
            )
            return _provider_error_response(exc, stream=False)
        except Exception:
            logger.exception('Unexpected chat error')
            return _provider_error_response(
                LLMProviderError('Внутрішня помилка чату'),
                stream=False,
            )

        if isinstance(parsed, dict):
            parsed = dict(parsed)
            parsed['sources'] = sources
            parsed['needs_handoff'] = needs_handoff

        log = _safe_log_exchange(
            workspace=workspace,
            user=user,
            sent_by=sent_by,
            channel=channel,
            prompt=log_prompt,
            response=extract_response_from_ollama_payload(parsed),
            needs_handoff=needs_handoff,
        )
        if isinstance(parsed, dict) and log:
            parsed['log_id'] = log.pk
            if channel == 'widget' and workspace is not None:
                parsed['feedback_token'] = sign_widget_feedback_token(
                    log.pk,
                    workspace.pk,
                )
        return Response(parsed)
    finally:
        if slot_token is not None:
            release_ollama_slot(slot_token)
        release_idle_db_connection()
