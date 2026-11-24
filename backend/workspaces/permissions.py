"""Централізовані перевірки прав для адміністраторів і кураторів workspace."""
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.permissions import BasePermission

from .models import Workspace


def is_admin(user):
    """Повернути True, якщо користувач має повні адміністраторські права."""
    return bool(user and user.is_authenticated and (user.is_staff or user.is_superuser))


def is_curator(user):
    """Повернути True, якщо користувач призначений куратором хоча б одного workspace."""
    return bool(user and user.is_authenticated and user.curated_workspaces.exists())


def can_manage_workspace(user, workspace):
    """Перевірити, чи може користувач керувати переданим workspace."""
    if not user or not user.is_authenticated or workspace is None:
        return False
    if is_admin(user):
        return True
    return workspace.curators.filter(pk=user.pk).exists()


def get_manageable_workspaces(user):
    """Повернути QuerySet workspace, якими користувач може керувати."""
    if is_admin(user):
        return Workspace.objects.all()
    if user and user.is_authenticated:
        return user.curated_workspaces.all()
    return Workspace.objects.none()


def get_manageable_workspace_or_404(user, workspace_id):
    """Повернути Workspace (або NotFound 404) і перевірити права адміна/куратора (403)."""
    try:
        workspace = Workspace.objects.get(pk=int(workspace_id))
    except (Workspace.DoesNotExist, TypeError, ValueError) as exc:
        raise NotFound('Workspace не знайдено') from exc

    if not can_manage_workspace(user, workspace):
        raise PermissionDenied('Немає доступу до цього workspace')
    return workspace


class IsAdminOrCurator(BasePermission):
    """Доступ дозволено адміністратору або користувачу з роллю куратора."""

    def has_permission(self, request, view):
        return is_admin(request.user) or is_curator(request.user)


class IsAdminOrWorkspaceCurator(IsAdminOrCurator):
    """Об'єктний пермішен: адмін або куратор конкретного workspace."""

    def has_object_permission(self, request, view, obj):
        return can_manage_workspace(request.user, obj)
