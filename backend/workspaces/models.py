"""Workspace models."""
import hashlib
import logging
import secrets

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.utils import timezone

from workspaces.crypto import decrypt_secret, encrypt_secret

logger = logging.getLogger(__name__)


def generate_widget_token_value():
    """Generate a new widget token string."""
    return f'wt_{secrets.token_urlsafe(32)}'


def hash_widget_token(key):
    """Return SHA-256 hash of the widget token."""
    return hashlib.sha256(key.encode()).hexdigest()


class Workspace(models.Model):
    """Named workspace with assigned models and users."""

    class SearchSource(models.TextChoices):
        INTERNAL = 'internal', 'Локальні документи (RAG)'
        MEILISEARCH = 'meilisearch', 'Open edX Meilisearch'
        HYBRID = 'hybrid', 'RAG + Meilisearch'

    class LLMProvider(models.TextChoices):
        OLLAMA = 'ollama', 'Ollama'
        OPENAI_COMPAT = 'openai_compat', 'OpenAI-сумісний (vLLM / LiteLLM)'

    name = models.CharField(max_length=200, unique=True)
    system_prompt = models.TextField(blank=True, default='')
    temperature = models.FloatField(
        default=0.7,
        validators=[MinValueValidator(0.0), MaxValueValidator(2.0)],
    )
    model_names = models.JSONField(default=list, blank=True)
    llm_provider = models.CharField(
        max_length=20,
        choices=LLMProvider.choices,
        default=LLMProvider.OLLAMA,
    )
    openai_base_url = models.URLField(
        max_length=500,
        blank=True,
        default='',
        help_text='Базовий URL OpenAI-сумісного API (напр. https://llm.example.com/v1)',
    )
    openai_api_key = models.TextField(
        blank=True,
        default='',
        help_text='Зашифрований API-ключ для OpenAI-сумісного провайдера',
    )
    search_source = models.CharField(
        max_length=20,
        choices=SearchSource.choices,
        default=SearchSource.INTERNAL,
    )
    meilisearch_url = models.URLField(blank=True, default='')
    meilisearch_api_key = models.TextField(blank=True, default='')
    meilisearch_index_prefix = models.CharField(
        max_length=100,
        blank=True,
        default='tutor_',
    )
    meilisearch_indexes = models.JSONField(
        default=list,
        blank=True,
        help_text='Суфікси індексів (course_info) або повні UID (tutor_course_info)',
    )
    meilisearch_course_id = models.CharField(
        max_length=255,
        blank=True,
        default='',
        help_text='Фільтр course-v1:... для courseware_content',
    )
    embed_greeting = models.CharField(
        max_length=500,
        blank=True,
        default='',
        help_text='Привітання embed-віджета (порожнє = дефолт)',
    )
    embed_faq_questions = models.JSONField(
        default=list,
        blank=True,
        help_text='Список рядків FAQ для швидких кнопок embed',
    )
    users = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        related_name='workspaces',
        blank=True,
    )
    curators = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        related_name='curated_workspaces',
        blank=True,
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ('name',)
        verbose_name = 'Workspace'
        verbose_name_plural = 'Workspaces'

    def __str__(self):
        return self.name


def workspace_document_upload_to(instance, filename):
    """Шлях збереження файлу: UUID-префікс уникає overwrite при однаковій назві."""
    import uuid

    from workspaces.rag.service import sanitize_filename

    safe_name = sanitize_filename(filename)
    return (
        f'workspace_documents/{instance.workspace_id}/'
        f'{uuid.uuid4().hex}_{safe_name}'
    )


class WorkspaceDocument(models.Model):
    """Завантажений документ для RAG у workspace."""

    class Status(models.TextChoices):
        PROCESSING = 'processing', 'Обробка'
        READY = 'ready', 'Готовий'
        FAILED = 'failed', 'Помилка'

    workspace = models.ForeignKey(
        Workspace,
        on_delete=models.CASCADE,
        related_name='documents',
    )
    original_filename = models.CharField(max_length=255)
    file = models.FileField(upload_to=workspace_document_upload_to)
    file_size = models.PositiveIntegerField(default=0)
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PROCESSING,
    )
    error_message = models.TextField(blank=True, default='')
    chunk_count = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ('-created_at',)
        verbose_name = 'Документ workspace'
        verbose_name_plural = 'Документи workspace'

    def __str__(self):
        return f'{self.original_filename} ({self.workspace.name})'


def _embedding_field():
    """VectorField для PostgreSQL + pgvector, JSONField для SQLite."""
    from django.conf import settings as django_settings

    engine = django_settings.DATABASES['default']['ENGINE']
    if 'sqlite' in engine:
        return models.JSONField(default=list)

    from pgvector.django import VectorField

    return VectorField(
        dimensions=django_settings.RAG_EMBED_DIMENSIONS,
        null=True,
        blank=True,
    )


def _document_chunk_indexes(engine=None):
    """Індекси для DocumentChunk: workspace завжди, HnswIndex та GinIndex тільки для PostgreSQL."""
    if engine is None:
        from django.conf import settings as django_settings

        engine = django_settings.DATABASES['default']['ENGINE']

    indexes = [
        models.Index(fields=['workspace']),
    ]
    if 'sqlite' in engine:
        return indexes

    from django.contrib.postgres.indexes import GinIndex
    from django.contrib.postgres.search import SearchVector
    from pgvector.django import HnswIndex

    indexes.append(
        HnswIndex(
            name='chunk_embedding_hnsw_idx',
            fields=['embedding'],
            m=16,
            ef_construction=64,
            opclasses=['vector_cosine_ops'],
        ),
    )
    indexes.append(
        GinIndex(
            SearchVector('content', config='simple'),
            name='chunk_content_fts_gin_idx',
        ),
    )
    indexes.append(
        GinIndex(
            fields=['content'],
            opclasses=['gin_trgm_ops'],
            name='chunk_content_trgm_gin_idx',
        ),
    )
    return indexes


class DocumentChunk(models.Model):
    """Фрагмент документа з embedding для векторного пошуку."""

    document = models.ForeignKey(
        WorkspaceDocument,
        on_delete=models.CASCADE,
        related_name='chunks',
    )
    workspace = models.ForeignKey(
        Workspace,
        on_delete=models.CASCADE,
        related_name='document_chunks',
    )
    chunk_index = models.PositiveIntegerField()
    content = models.TextField()
    content_hash = models.CharField(max_length=64, blank=True, default='', db_index=True)
    embedding = _embedding_field()

    class Meta:
        ordering = ('document', 'chunk_index')
        indexes = _document_chunk_indexes()
        constraints = [
            models.UniqueConstraint(
                fields=['document', 'chunk_index'],
                name='uniq_document_chunk_index',
            ),
        ]
        verbose_name = 'Фрагмент документа'
        verbose_name_plural = 'Фрагменти документів'

    def __str__(self):
        return f'{self.document.original_filename} #{self.chunk_index}'


class WidgetToken(models.Model):
    """Public embed token scoped to a single workspace."""

    workspace = models.ForeignKey(
        Workspace,
        on_delete=models.CASCADE,
        related_name='widget_tokens',
    )
    label = models.CharField(max_length=100, blank=True, default='')
    openedx_course_id = models.CharField(
        max_length=255,
        blank=True,
        default='',
        help_text='Опційний фільтр course-v1:... для Meilisearch у віджеті',
    )
    token_prefix = models.CharField(max_length=12)
    token_hash = models.CharField(max_length=64, unique=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ('-created_at',)
        verbose_name = 'Widget token'
        verbose_name_plural = 'Widget tokens'

    def __str__(self):
        label = self.label or self.token_prefix
        return f'{label} ({self.workspace.name})'

    @classmethod
    def create_for_workspace(cls, workspace, label='', openedx_course_id=''):
        """Create token and return the raw value (shown once)."""
        raw_token = generate_widget_token_value()
        instance = cls.objects.create(
            workspace=workspace,
            label=label.strip(),
            openedx_course_id=(openedx_course_id or '').strip(),
            token_prefix=raw_token[:12],
            token_hash=hash_widget_token(raw_token),
        )
        return raw_token, instance

    def mark_used(self):
        self.last_used_at = timezone.now()
        self.save(update_fields=['last_used_at'])


class TelegramBot(models.Model):
    """Телеграм-бот, підключений до системи та прив'язаний до Workspace."""

    class DeliveryMode(models.TextChoices):
        POLLING = 'polling', 'Long Polling'
        WEBHOOK = 'webhook', 'Webhook'

    name = models.CharField(max_length=150, help_text='Назва бота для адмін-панелі')
    encrypted_token = models.TextField(blank=True, default='')
    bot_username = models.CharField(max_length=150, blank=True, default='')
    workspace = models.ForeignKey(
        Workspace,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='telegram_bots',
    )
    is_active = models.BooleanField(default=True)
    delivery_mode = models.CharField(
        max_length=16,
        choices=DeliveryMode.choices,
        default=DeliveryMode.POLLING,
    )
    webhook_url = models.URLField(max_length=500, blank=True, default='')
    last_update_id = models.BigIntegerField(default=0)
    last_poll_at = models.DateTimeField(null=True, blank=True)
    last_error = models.TextField(blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ('-created_at',)
        verbose_name = 'Телеграм-бот'
        verbose_name_plural = 'Телеграм-боти'

    def __str__(self):
        return f'{self.name} (@{self.bot_username or "unknown"})'

    def set_token(self, raw_token: str) -> None:
        self.encrypted_token = encrypt_secret(raw_token or '')

    def get_token(self) -> str:
        from workspaces.crypto import SecretDecryptionError

        try:
            return decrypt_secret(self.encrypted_token or '')
        except SecretDecryptionError as exc:
            logger.error(
                'Failed to decrypt token for TelegramBot id=%s: %s',
                self.pk,
                exc,
            )
            return ''

    @property
    def token_masked(self) -> str:
        token = self.get_token()
        if not token:
            return ''
        if len(token) <= 8:
            return '***'
        if ':' in token:
            prefix, secret = token.split(':', 1)
            return f'{prefix}:***{secret[-4:]}'
        return f'{token[:4]}***{token[-4:]}'


class TelegramChatSession(models.Model):
    """Сесія діалогу з користувачем у Telegram для збереження контексту."""

    bot = models.ForeignKey(
        TelegramBot,
        on_delete=models.CASCADE,
        related_name='sessions',
    )
    telegram_chat_id = models.BigIntegerField()
    telegram_username = models.CharField(max_length=150, blank=True, default='')
    messages = models.JSONField(default=list, blank=True)
    updated_at = models.DateTimeField(auto_now=True, db_index=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=['bot', 'telegram_chat_id'],
                name='uniq_telegram_bot_chat_session',
            ),
        ]
        verbose_name = 'Сесія Telegram чату'
        verbose_name_plural = 'Сесії Telegram чатів'

    def __str__(self):
        return f'Chat {self.telegram_chat_id} (Bot {self.bot.name})'


class RagGoldenCase(models.Model):
    """Еталонне питання (Golden QA) для оцінки якості RAG-пошуку workspace."""

    workspace = models.ForeignKey(
        Workspace,
        on_delete=models.CASCADE,
        related_name='rag_golden_cases',
    )
    question = models.TextField()
    expected_document = models.CharField(max_length=255, blank=True, default='')
    expected_keyword = models.CharField(max_length=255, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ('id',)
        indexes = [models.Index(fields=['workspace', 'id'])]
        verbose_name = 'Еталон RAG (Golden QA)'
        verbose_name_plural = 'Еталони RAG (Golden QA)'

    def __str__(self):
        return f'{self.workspace.name}: {self.question[:50]}'


class RagGoldenEvalRun(models.Model):
    """Історія прогонів оцінки якості RAG-пошуку на Golden QA Set."""

    workspace = models.ForeignKey(
        Workspace,
        on_delete=models.CASCADE,
        related_name='rag_golden_runs',
    )
    total = models.PositiveIntegerField(default=0)
    passed = models.PositiveIntegerField(default=0)
    hit_rate = models.FloatField(default=0.0)
    mrr = models.FloatField(default=0.0)
    avg_top_score = models.FloatField(default=0.0)
    top_k = models.PositiveIntegerField(default=5)
    vector_skipped_count = models.PositiveIntegerField(default=0)
    elapsed_ms = models.PositiveIntegerField(default=0)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='rag_golden_runs',
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ('-created_at', '-id')
        indexes = [models.Index(fields=['workspace', '-created_at'])]
        verbose_name = 'Прогін Golden QA'
        verbose_name_plural = 'Прогони Golden QA'

    def __str__(self):
        return f'{self.workspace.name} eval ({self.passed}/{self.total}, MRR={self.mrr})'


