"""Saved chat sessions."""
from django.conf import settings
from django.db import models


class Chat(models.Model):
    """Persisted chat conversation for a user."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='chats',
    )
    workspace = models.ForeignKey(
        'workspaces.Workspace',
        on_delete=models.SET_NULL,
        related_name='chats',
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=200, default='Новий чат')
    model = models.CharField(max_length=120, blank=True, default='')
    messages = models.JSONField(default=list, blank=True)
    is_pinned = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ('-is_pinned', '-updated_at')
        verbose_name = 'Чат'
        verbose_name_plural = 'Чати'
        indexes = [
            models.Index(fields=['user', '-is_pinned', '-updated_at']),
        ]

    def __str__(self):
        return f'{self.title} ({self.user.username})'


class WorkspaceChatLog(models.Model):
    """Recorded prompt/response exchange in a workspace."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        related_name='workspace_chat_logs',
        null=True,
        blank=True,
    )
    sent_by = models.CharField(max_length=150, default='unknown user')
    workspace = models.ForeignKey(
        'workspaces.Workspace',
        on_delete=models.CASCADE,
        related_name='chat_logs',
    )
    prompt = models.TextField()
    response = models.TextField(blank=True, default='')
    needs_handoff = models.BooleanField(default=False)
    feedback = models.CharField(
        max_length=16,
        blank=True,
        default='',
        help_text='up | down | порожньо',
    )
    is_resolved = models.BooleanField(
        default=False,
        help_text='Чи опрацьовано цю прогалину викладачем/адміністратором',
    )
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Channel(models.TextChoices):
        WEB = 'web', 'Web'
        TELEGRAM = 'telegram', 'Telegram'
        WIDGET = 'widget', 'Widget'

    channel = models.CharField(
        max_length=20,
        choices=Channel.choices,
        default=Channel.WEB,
        help_text='Джерело чату: web | telegram | widget',
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ('-created_at',)
        verbose_name = 'Workspace chat log'
        verbose_name_plural = 'Workspace chat logs'
        indexes = [
            models.Index(fields=['-created_at']),
            models.Index(fields=['workspace', 'created_at']),
            models.Index(fields=['workspace', 'needs_handoff']),
            models.Index(fields=['workspace', 'is_resolved']),
            models.Index(fields=['workspace', 'needs_handoff', 'is_resolved']),
            models.Index(fields=['workspace', 'channel']),
            models.Index(fields=['workspace', 'feedback'], name='chats_works_workspa_f2a8b1_idx'),
        ]

    def __str__(self):
        return f'{self.sent_by} @ {self.workspace.name}'
