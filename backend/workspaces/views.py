"""API views for workspaces."""
import logging

from django.db import transaction
from django.db.models import Prefetch
from rest_framework import generics, permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from config.pagination import OptionalLimitOffsetPagination

from .models import TelegramBot, Workspace
from .permissions import (
    IsAdminOrCurator,
    IsAdminOrWorkspaceCurator,
    get_manageable_workspaces,
    is_admin,
)
from .serializers import (
    CuratorWorkspaceSerializer,
    WorkspaceBriefSerializer,
    WorkspaceSerializer,
)
from .services import get_user_workspaces

logger = logging.getLogger(__name__)


class MyWorkspacesView(APIView):
    """List workspaces available to the current user."""

    permission_classes = (permissions.IsAuthenticated,)

    def get(self, request):
        workspaces = get_user_workspaces(request.user)
        serializer = WorkspaceBriefSerializer(workspaces, many=True)
        return Response(serializer.data)


class WorkspaceListCreateView(generics.ListCreateAPIView):
    """List manageable workspaces (admin or curator) or create workspace (admin only)."""

    pagination_class = OptionalLimitOffsetPagination

    def get_permissions(self):
        if self.request.method == 'POST':
            return [permissions.IsAdminUser()]
        return [IsAdminOrCurator()]

    def get_serializer_class(self):
        if is_admin(self.request.user):
            return WorkspaceSerializer
        return CuratorWorkspaceSerializer

    def get_queryset(self):
        qs = get_manageable_workspaces(self.request.user)
        if not is_admin(self.request.user):
            return qs
        return qs.prefetch_related(
            'users',
            'curators',
            Prefetch('telegram_bots', queryset=TelegramBot.objects.select_related('workspace')),
        )


class WorkspaceDetailView(generics.RetrieveUpdateDestroyAPIView):
    """Get/update manageable workspace or delete workspace (admin only)."""

    lookup_url_kwarg = 'workspace_id'

    def get_permissions(self):
        if self.request.method == 'DELETE':
            return [permissions.IsAdminUser()]
        return [IsAdminOrWorkspaceCurator()]

    def get_serializer_class(self):
        if is_admin(self.request.user):
            return WorkspaceSerializer
        return CuratorWorkspaceSerializer

    def get_queryset(self):
        qs = Workspace.objects.all()
        if not is_admin(self.request.user):
            return qs
        return qs.prefetch_related(
            'users',
            'curators',
            Prefetch('telegram_bots', queryset=TelegramBot.objects.select_related('workspace')),
        )

    def perform_destroy(self, instance):
        files_to_delete = [
            (doc.file.storage, doc.file.name)
            for doc in instance.documents.all()
            if doc.file and doc.file.name
        ]
        instance.delete()

        def _cleanup_files():
            for storage, file_name in files_to_delete:
                try:
                    storage.delete(file_name)
                except OSError as exc:
                    logger.warning(
                        'Failed to delete workspace file %s: %s',
                        file_name,
                        exc,
                    )

        if files_to_delete:
            transaction.on_commit(_cleanup_files)
