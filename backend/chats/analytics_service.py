"""Workspace analytics aggregation service."""
import csv
from datetime import timedelta
from typing import Any, Dict

from django.db.models import Count, Q
from django.db.models.functions import TruncDate
from django.utils import timezone

from chats.export_service import sanitize_csv_cell
from chats.models import WorkspaceChatLog


def filter_logs_by_date_range(qs, date_range: str):
    """Filter chat logs queryset by standard date ranges."""
    now = timezone.now()
    if date_range == 'today':
        local_now = timezone.localtime(now)
        start_of_day = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
        return qs.filter(created_at__gte=start_of_day)
    elif date_range == '7d':
        return qs.filter(created_at__gte=now - timedelta(days=7))
    elif date_range == '30d':
        return qs.filter(created_at__gte=now - timedelta(days=30))
    elif date_range == 'all':
        return qs
    # Default fallback to 30d if unknown
    return qs.filter(created_at__gte=now - timedelta(days=30))


_filter_logs_by_date_range = filter_logs_by_date_range


def get_workspace_analytics(
    workspace,
    date_range: str = '30d',
    resolved: Any = None,
) -> Dict[str, Any]:
    """
    Compute educational KPIs and knowledge gaps for a given workspace.

    Args:
        workspace: Workspace instance to aggregate analytics for.
        date_range: 'today', '7d', '30d', or 'all'. Defaults to '30d'.
        resolved: Optional bool or str filter for gap resolution status.

    Returns:
        Dictionary with KPIs, knowledge gaps list, and timeline data.
    """
    qs = WorkspaceChatLog.objects.filter(workspace=workspace)
    qs = filter_logs_by_date_range(qs, date_range)

    totals = qs.aggregate(
        total_queries=Count('id'),
        unique_users=Count('sent_by', distinct=True),
        handoff_count=Count('id', filter=Q(needs_handoff=True)),
        feedback_up=Count('id', filter=Q(feedback='up')),
        feedback_down=Count('id', filter=Q(feedback='down')),
        channel_web=Count('id', filter=Q(channel=WorkspaceChatLog.Channel.WEB)),
        channel_telegram=Count('id', filter=Q(channel=WorkspaceChatLog.Channel.TELEGRAM)),
        channel_widget=Count('id', filter=Q(channel=WorkspaceChatLog.Channel.WIDGET)),
    )
    channels = {
        'web': totals['channel_web'] or 0,
        'telegram': totals['channel_telegram'] or 0,
        'widget': totals['channel_widget'] or 0,
    }
    total_queries = totals['total_queries'] or 0
    unique_users = totals['unique_users'] or 0
    handoff_count = totals['handoff_count'] or 0
    handoff_rate = (
        round(handoff_count / total_queries * 100, 1)
        if total_queries > 0
        else 0.0
    )

    feedback_up = totals['feedback_up'] or 0
    feedback_down = totals['feedback_down'] or 0
    rated_count = feedback_up + feedback_down
    csat_score = (
        round(feedback_up / rated_count * 100, 1)
        if rated_count > 0
        else 0.0
    )

    gaps_qs = qs.filter(
        Q(needs_handoff=True) | Q(feedback='down')
    )
    if resolved is not None:
        if resolved in (True, '1', 'true', 'yes'):
            gaps_qs = gaps_qs.filter(is_resolved=True)
        elif resolved in (False, '0', 'false', 'no'):
            gaps_qs = gaps_qs.filter(is_resolved=False)

    gaps_qs = gaps_qs.order_by('-created_at')[:50]

    knowledge_gaps = [
        {
            'id': log.id,
            'created_at': log.created_at.isoformat() if log.created_at else '',
            'sent_by': log.sent_by or '',
            'channel': log.channel or 'web',
            'prompt': log.prompt,
            'response_snippet': (log.response or '')[:160],
            'needs_handoff': log.needs_handoff,
            'feedback': log.feedback,
            'reason': (
                'low_confidence'
                if log.needs_handoff
                else 'negative_feedback'
            ),
            'is_resolved': log.is_resolved,
            'resolved_at': (
                log.resolved_at.isoformat() if log.resolved_at else None
            ),
        }
        for log in gaps_qs
    ]

    timeline_qs = (
        qs.annotate(date=TruncDate('created_at'))
        .values('date')
        .annotate(
            total_queries=Count('id'),
            handoffs=Count('id', filter=Q(needs_handoff=True)),
            web=Count('id', filter=Q(channel=WorkspaceChatLog.Channel.WEB)),
            telegram=Count('id', filter=Q(channel=WorkspaceChatLog.Channel.TELEGRAM)),
            widget=Count('id', filter=Q(channel=WorkspaceChatLog.Channel.WIDGET)),
        )
        .order_by('date')
    )

    timeline = [
        {
            'date': item['date'].strftime('%Y-%m-%d') if item['date'] else '',
            'total_queries': item['total_queries'],
            'handoffs': item['handoffs'],
            'web': item['web'] or 0,
            'telegram': item['telegram'] or 0,
            'widget': item['widget'] or 0,
        }
        for item in timeline_qs
    ]

    return {
        'range': date_range,
        'total_queries': total_queries,
        'unique_users': unique_users,
        'channels': channels,
        'handoff_count': handoff_count,
        'handoff_rate': handoff_rate,
        'feedback_up': feedback_up,
        'feedback_down': feedback_down,
        'csat_score': csat_score,
        'knowledge_gaps': knowledge_gaps,
        'timeline': timeline,
    }


CHANNEL_LABELS = {
    'web': 'Web',
    'telegram': 'Telegram',
    'widget': 'Widget',
}
ALLOWED_EXPORT_CHANNELS = tuple(CHANNEL_LABELS.keys())


class _Echo:
    """Псевдо-буфер для потокового запису csv.writer."""

    def write(self, value):
        return value


def iter_analytics_csv(workspace, date_range: str = '30d', channel: Any = None):
    """Stream CSV rows with BOM for Excel compatibility."""
    qs = WorkspaceChatLog.objects.filter(workspace=workspace)
    qs = _filter_logs_by_date_range(qs, date_range)
    if channel in ALLOWED_EXPORT_CHANNELS:
        qs = qs.filter(channel=channel)
    qs = qs.order_by('-created_at')

    writer = csv.writer(_Echo(), quoting=csv.QUOTE_MINIMAL)
    yield '\ufeff'
    yield writer.writerow([
        'ID',
        'Дата/Час',
        'Користувач',
        'Питання',
        'Скорочена відповідь',
        'Handoff',
        'Оцінка',
        'Канал',
        'Вирішено',
    ])

    for log in qs.iterator(chunk_size=500):
        created_str = (
            log.created_at.strftime('%Y-%m-%d %H:%M')
            if log.created_at
            else ''
        )
        handoff_str = 'Так' if log.needs_handoff else 'Ні'
        if log.feedback == 'up':
            feedback_str = '👍'
        elif log.feedback == 'down':
            feedback_str = '👎'
        else:
            feedback_str = '—'

        channel_str = CHANNEL_LABELS.get(log.channel or 'web', 'Web')
        resolved_str = 'Так' if log.is_resolved else 'Ні'
        response_snippet = (log.response or '')[:200]

        yield writer.writerow([
            log.id,
            created_str,
            sanitize_csv_cell(log.sent_by or ''),
            sanitize_csv_cell(log.prompt or ''),
            sanitize_csv_cell(response_snippet),
            handoff_str,
            feedback_str,
            channel_str,
            resolved_str,
        ])


def build_analytics_csv(workspace, date_range: str = '30d', channel: Any = None) -> str:
    """
    Build CSV string with BOM for Excel compatibility.

    Returns UTF-8 string containing analytics rows for the requested date_range
    and optional channel filter.
    """
    return ''.join(iter_analytics_csv(workspace, date_range=date_range, channel=channel))
