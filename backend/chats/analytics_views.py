"""Workspace analytics API views."""
from django.http import StreamingHttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.text import slugify
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from chats.analytics_service import (
    ALLOWED_EXPORT_CHANNELS,
    get_workspace_analytics,
    iter_analytics_csv,
)
from chats.models import WorkspaceChatLog
from workspaces.models import Workspace
from workspaces.permissions import can_manage_workspace


class WorkspaceAnalyticsView(APIView):
    """
    Get aggregated analytics and KPIs for a specific workspace.

    Access permitted to superusers, staff, and assigned workspace curators.
    """

    permission_classes = [IsAuthenticated]

    def get(self, request, workspace_id: int):
        """Return analytics KPIs and knowledge gaps for the workspace."""
        workspace = get_object_or_404(Workspace, pk=workspace_id)

        if not can_manage_workspace(request.user, workspace):
            return Response(
                {'detail': 'Доступ заборонено'},
                status=status.HTTP_403_FORBIDDEN,
            )

        range_param = request.query_params.get('range', '30d')
        resolved_param = request.query_params.get('resolved')
        data = get_workspace_analytics(
            workspace,
            date_range=range_param,
            resolved=resolved_param,
        )
        return Response(data, status=status.HTTP_200_OK)


class WorkspaceAnalyticsExportView(APIView):
    """
    Export workspace analytics data as Cyrillic-compatible CSV.

    Access permitted to superusers, staff, and assigned workspace curators.
    """

    permission_classes = [IsAuthenticated]

    def get(self, request, workspace_id: int):
        """Return CSV file attachment for workspace analytics."""
        workspace = get_object_or_404(Workspace, pk=workspace_id)

        if not can_manage_workspace(request.user, workspace):
            return Response(
                {'detail': 'Доступ заборонено'},
                status=status.HTTP_403_FORBIDDEN,
            )

        range_param = request.query_params.get('range', '30d')
        if range_param not in ('today', '7d', '30d', 'all'):
            range_param = '30d'
        channel_param = (request.query_params.get('channel') or '').strip().lower()
        channel = channel_param if channel_param in ALLOWED_EXPORT_CHANNELS else None
        slug = (
            getattr(workspace, 'slug', None)
            or slugify(workspace.name)
            or str(workspace.id)
        )
        suffix = f'{range_param}_{channel}' if channel else range_param
        filename = f'analytics_{slug}_{suffix}.csv'

        response = StreamingHttpResponse(
            iter_analytics_csv(workspace, date_range=range_param, channel=channel),
            content_type='text/csv; charset=utf-8',
        )
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        return response


class WorkspaceKnowledgeGapResolveView(APIView):
    """
    Mark a knowledge gap (workspace chat log) as resolved or unresolved.

    Access permitted to superusers, staff, and assigned workspace curators.
    """

    permission_classes = [IsAuthenticated]

    def patch(self, request, workspace_id: int, log_id: int):
        """Toggle or set resolved status on the workspace chat log."""
        workspace = get_object_or_404(Workspace, pk=workspace_id)

        if not can_manage_workspace(request.user, workspace):
            return Response(
                {'detail': 'Доступ заборонено'},
                status=status.HTTP_403_FORBIDDEN,
            )

        log = get_object_or_404(
            WorkspaceChatLog,
            pk=log_id,
            workspace_id=workspace.pk,
        )

        if not isinstance(request.data, dict):
            return Response(
                {'error': 'Некоректний формат запиту', 'detail': 'Некоректний формат запиту'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        from chats.feedback import _parse_bool_field

        resolved, error = _parse_bool_field(
            request.data.get('resolved', True),
            'resolved',
        )
        if error is not None:
            return error

        if resolved:
            if not log.is_resolved or log.resolved_at is None:
                log.resolved_at = timezone.now()
            log.is_resolved = True
        else:
            log.is_resolved = False
            log.resolved_at = None

        log.save(update_fields=['is_resolved', 'resolved_at'])

        return Response({
            'id': log.id,
            'is_resolved': log.is_resolved,
            'resolved_at': (
                log.resolved_at.isoformat() if log.resolved_at else None
            ),
        }, status=status.HTTP_200_OK)

