"""
Спільна логіка feedback / handoff для panel і widget API.

Винесено з log_views, щоб уникнути імпорту private-хелперів у widget_views.
Усі помилки валідації/збереження повертаються як DRF Response, а не raise.
"""
import logging
from collections.abc import Mapping

from django.db import DatabaseError
from django.utils import timezone
from rest_framework import status
from rest_framework.response import Response

logger = logging.getLogger(__name__)

# Допустимі значення з UI (👍/👎) або скидання порожнім рядком.
ALLOWED_FEEDBACK = frozenset(('', 'up', 'down'))


def _parse_bool_field(raw, field_name, *, allow_empty=False):
    """
    Розібрати булеве поле з request.data (bool, 0/1, рядки true/false).

    :return: кортеж (bool_value, error_response)
    """
    # bool('false') == True у Python — приймаємо явні булеві / 0 або 1 / рядки.
    if isinstance(raw, bool):
        return raw, None
    if isinstance(raw, int) and raw in (0, 1):
        return bool(raw), None
    if isinstance(raw, str):
        normalized = raw.strip().lower()
        if normalized in ('1', 'true', 'yes', 'on'):
            return True, None
        false_values = ('0', 'false', 'no', 'off', '') if allow_empty else ('0', 'false', 'no', 'off')
        if normalized in false_values:
            return False, None
    return None, Response(
        {'error': f'{field_name} має бути true/false'},
        status=status.HTTP_400_BAD_REQUEST,
    )


def apply_feedback_fields(log, data, *, allow_resolved=False):
    """
    Застосувати feedback / needs_handoff (і опціонально is_resolved) до моделі (без save).

    :param log: екземпляр WorkspaceChatLog
    :param data: dict-подібне тіло запиту
    :param allow_resolved: чи дозволено змінювати is_resolved (лише адмін/куратор)
    :return: Response з 400 при невалідних даних, інакше None
    """
    if not isinstance(data, Mapping):
        return Response(
            {'error': 'Некоректне тіло запиту'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    mutated = []
    try:
        if 'feedback' in data:
            raw_feedback = data.get('feedback')
            if raw_feedback is None or not isinstance(raw_feedback, str):
                return Response(
                    {'error': 'feedback має бути up, down або порожнім'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            feedback = raw_feedback.strip().lower()
            if feedback not in ALLOWED_FEEDBACK:
                return Response(
                    {'error': 'feedback має бути up, down або порожнім'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            log.feedback = feedback
            mutated.append('feedback')

        if 'needs_handoff' in data:
            parsed, error = _parse_bool_field(
                data.get('needs_handoff'),
                'needs_handoff',
                allow_empty=True,
            )
            if error is not None:
                return error
            log.needs_handoff = parsed
            mutated.append('needs_handoff')

        if allow_resolved and 'is_resolved' in data:
            parsed, error = _parse_bool_field(data.get('is_resolved'), 'is_resolved')
            if error is not None:
                return error
            if parsed:
                if not log.is_resolved or log.resolved_at is None:
                    log.resolved_at = timezone.now()
            else:
                log.resolved_at = None
            log.is_resolved = parsed
            mutated.extend(['is_resolved', 'resolved_at'])
    except (TypeError, AttributeError, ValueError) as exc:
        logger.warning('Invalid feedback payload: %s', exc)
        return Response(
            {'error': 'Некоректні дані feedback'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    if not mutated:
        return Response(
            {'error': 'Не передано жодного поля для оновлення'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    log._feedback_update_fields = mutated
    return None


def save_log_feedback(log, *, include_resolved=False):
    """
    Зберегти feedback-поля в БД.

    :param include_resolved: чи включати is_resolved / resolved_at в update_fields
    :return: Response 500 при помилці БД, інакше None
    """
    tracked = getattr(log, '_feedback_update_fields', None)
    if isinstance(tracked, (list, tuple)) and tracked:
        update_fields = list(dict.fromkeys(tracked))
        log._feedback_update_fields = None
    else:
        update_fields = ['feedback', 'needs_handoff']
        if include_resolved:
            update_fields.extend(['is_resolved', 'resolved_at'])
    try:
        log.save(update_fields=update_fields)
    except DatabaseError as exc:
        logger.exception(
            'Не вдалося зберегти feedback для log %s: %s',
            getattr(log, 'pk', None),
            exc,
        )
        return Response(
            {'error': 'Не вдалося зберегти відгук'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )
    except Exception as exc:  # noqa: BLE001
        logger.exception(
            'Unexpected feedback save error for log %s: %s',
            getattr(log, 'pk', None),
            exc,
        )
        return Response(
            {'error': 'Не вдалося зберегти відгук'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )
    return None
