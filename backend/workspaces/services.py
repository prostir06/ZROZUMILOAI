"""Допоміжні функції контролю доступу до workspace та підготовки чату."""
import logging

from django.db.models import Exists, OuterRef, Q
from rest_framework.exceptions import PermissionDenied, ValidationError

from .models import Workspace

logger = logging.getLogger(__name__)


def get_allowed_model_names(user):
    """
    Повернути дозволені імена моделей для користувача.

    Для staff повертає None (доступ до всіх моделей).
    """
    if user.is_staff:
        return None

    names = set()
    for model_list in get_user_workspaces(user).values_list('model_names', flat=True):
        for model_name in model_list or []:
            if model_name:
                names.add(model_name)
    return names


def get_workspace_or_404(workspace_id):
    """Отримати Workspace за pk або NotFound (admin helpers)."""
    from rest_framework.exceptions import NotFound

    try:
        return Workspace.objects.get(pk=int(workspace_id))
    except (Workspace.DoesNotExist, TypeError, ValueError) as exc:
        raise NotFound('Workspace не знайдено') from exc


def get_user_workspaces(user):
    """Return workspaces available to the user in chat (assigned users or curators)."""
    if user.is_staff:
        return Workspace.objects.all()
    return Workspace.objects.filter(Q(users=user) | Q(curators=user)).distinct()


def get_workspace_for_user(user, workspace_id):
    """Return workspace if the user may use it."""
    if not workspace_id:
        return None

    try:
        workspace_pk = int(workspace_id)
    except (TypeError, ValueError) as exc:
        raise ValidationError({'workspace_id': 'Workspace не знайдено'}) from exc

    qs = Workspace.objects.filter(pk=workspace_pk)
    if not user.is_staff:
        qs = qs.annotate(
            has_access=Exists(
                Workspace.users.through.objects.filter(
                    workspace_id=OuterRef('pk'),
                    user_id=user.pk,
                ),
            ) | Exists(
                Workspace.curators.through.objects.filter(
                    workspace_id=OuterRef('pk'),
                    user_id=user.pk,
                ),
            ),
        )

    workspace = qs.first()
    if workspace is None:
        raise ValidationError({'workspace_id': 'Workspace не знайдено'})

    if not user.is_staff and not workspace.has_access:
        raise PermissionDenied('Немає доступу до цього workspace')

    return workspace


def validate_user_chat_workspace(user, workspace, model_name=''):
    """Validate workspace and model for a saved chat (non-staff rules)."""
    if user.is_staff:
        return workspace

    if not workspace:
        raise ValidationError({'workspace': 'Workspace обов\'язковий'})

    workspace_id = workspace.pk if hasattr(workspace, 'pk') else workspace
    ws = get_workspace_for_user(user, workspace_id)

    if model_name and model_name not in (ws.model_names or []):
        raise ValidationError(
            {'model': 'Модель не призначена для цього workspace'},
        )

    return ws


def resolve_workspace_for_chat(user, model_name, workspace_id=None):
    """Resolve workspace and validate model access."""
    if not user.is_staff and not workspace_id:
        raise ValidationError(
            {'workspace_id': 'Workspace обов\'язковий'},
        )

    if workspace_id:
        workspace = get_workspace_for_user(user, workspace_id)
        if not user.is_staff and model_name not in (workspace.model_names or []):
            raise ValidationError(
                {'model': 'Модель не призначена для цього workspace'},
            )
        return workspace

    if user.is_staff:
        return None

    matches = [
        workspace for workspace in get_user_workspaces(user)
        if model_name in (workspace.model_names or [])
    ]
    if len(matches) == 1:
        return matches[0]
    if len(matches) > 1:
        raise ValidationError(
            {'workspace_id': 'Оберіть workspace для цієї моделі'},
        )
    return None


def prepare_chat_messages(messages, workspace, rag_query=None, meilisearch_course_id=None):
    """
    Inject workspace system prompt and optional RAG / Meilisearch context.

    :return: (prepared_messages, sources) — sources для citations у UI
    """
    system_parts = []
    sources = []

    if workspace and workspace.system_prompt.strip():
        system_parts.append(workspace.system_prompt.strip())

    if workspace and rag_query:
        from workspaces.rag.service import (
            format_rag_context,
            search_workspace_context,
            sources_from_chunks,
        )

        chunks = search_workspace_context(
            workspace,
            rag_query,
            course_id=meilisearch_course_id,
        )
        sources = sources_from_chunks(chunks)
        rag_context = format_rag_context(chunks)
        if rag_context:
            system_parts.append(rag_context)

    if not system_parts:
        return [m for m in messages if m.get('role') != 'system'], sources

    prompt = '\n\n'.join(system_parts)
    prepared = []
    has_system = False
    for message in messages:
        if message.get('role') == 'system':
            if not has_system:
                prepared.append({'role': 'system', 'content': prompt})
                has_system = True
            continue
        prepared.append(message)

    if not has_system:
        prepared.insert(0, {'role': 'system', 'content': prompt})
    return prepared, sources


def get_ollama_options(workspace):
    """Build Ollama options from workspace settings."""
    if not workspace:
        return None
    try:
        temperature = float(workspace.temperature)
    except (TypeError, ValueError):
        temperature = 0.7
    return {'temperature': temperature}


