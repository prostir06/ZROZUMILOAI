# Teacher / Curator Role Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Додати роль викладача / куратора з прив'язкою до конкретних `Workspace` (`Workspace.curators`), повним контролем доступу на backend і обмеженим кабінетом куратора (`Workspaces` + `Chats Info`) на frontend.

**Architecture:** На рівні БД додається M2M-поле `Workspace.curators` (`related_name='curated_workspaces'`) однією Django-міграцією, а новий модуль `backend/workspaces/permissions.py` централізує перевірку прав для перегляду/редагування workspace (`CuratorWorkspaceSerializer`), RAG-документів, аналітики та логів чатів. На frontend `AuthContext` експортує `isCurator`, `canManageWorkspaces` та `useOptionalAuth()`, маршрути `/admin/*` і панелі `Layout`/`AdminLayout`/`WorkspacesPage`/`WorkspaceModal`/`WorkspaceChatsPage` обмежують інтерфейс куратора тільки дозволеними діями.

**Tech Stack:** Django 5, Django REST Framework, PostgreSQL / SQLite (тести), React 18, React Router v6, Vitest + React Testing Library.

## Global Constraints

- Рівно 1 нова Django-міграція БД (`workspaces/migrations/0017_workspace_curators.py`); жодних змін у таблиці користувачів чи `Workspace.users`.
- Жодних нових npm-залежностей або змін у `frontend/package.json` / `backend/requirements*.txt`.
- Куратор має доступ лише до `user.curated_workspaces` і не може створювати/видаляти workspace, змінювати `name`, `model_names`, `llm_provider`, `search_source`, `meilisearch_*`, `users`, `curators`, `telegram_bots`, керувати `widget_tokens`, видаляти/очищати `Chats Info` логи чи відкривати системні розділи (`/admin/dashboard`, `/admin/users`, `/admin/models`, `/admin/telegram-bots`, `/admin/backups`).
- Точні українські підписи з [дизайн-спеки](file:///d:/Antigravity/ZROZUMILOAI/docs/superpowers/specs/2026-11-24-curator-role-design.md): «Кабінет куратора», «Куратори», «Куратори (викладачі)», «Адміністрування», `Workspaces`, `Chats Info`.
- Команди перевірки для Windows / PowerShell:
  - Backend: `d:\Antigravity\ZROZUMILOAI\backend\.venv\Scripts\python.exe backend\manage.py test ...`
  - Frontend: `npm --prefix frontend run lint`, `npm --prefix frontend test`, `npm --prefix frontend run build`

---

### Task 1: Backend Model, Migration, Permissions, Chat Access & `is_curator` Flag

**Files:**
- Modify: `backend/workspaces/models.py:80-86`
- Create: `backend/workspaces/migrations/0017_workspace_curators.py`
- Create: `backend/workspaces/permissions.py`
- Modify: `backend/workspaces/services.py:1-120`
- Modify: `backend/accounts/serializers.py:12-36`
- Create: `backend/workspaces/tests/test_curator_permissions.py`

**Interfaces:**
- Consumes: `Workspace` (`workspaces/models.py`), `UserSerializer` (`accounts/serializers.py`).
- Produces:
  - `Workspace.curators` (`ManyToManyField`, `related_name='curated_workspaces'`)
  - `workspaces.permissions.is_admin(user) -> bool`
  - `workspaces.permissions.is_curator(user) -> bool`
  - `workspaces.permissions.can_manage_workspace(user, workspace) -> bool`
  - `workspaces.permissions.get_manageable_workspaces(user) -> QuerySet[Workspace]`
  - `workspaces.permissions.get_manageable_workspace_or_404(user, workspace_id) -> Workspace`
  - `workspaces.permissions.IsAdminOrCurator`, `workspaces.permissions.IsAdminOrWorkspaceCurator`
  - `UserSerializer.is_curator` (read-only `bool`)

- [ ] **Step 1: Write the failing test**

Створити `backend/workspaces/tests/test_curator_permissions.py`:

```python
"""Тести моделі кураторів, пермішенів, доступу до чату та прапора is_curator."""
from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from workspaces.models import Workspace
from workspaces.permissions import (
    can_manage_workspace,
    get_manageable_workspace_or_404,
    get_manageable_workspaces,
    is_admin,
    is_curator,
)
from workspaces.services import (
    get_allowed_model_names,
    get_user_workspaces,
    get_workspace_for_user,
    resolve_workspace_for_chat,
)

User = get_user_model()


class CuratorPermissionsAndChatAccessTests(APITestCase):
    """Перевірка пермішенів, chat services та поля is_curator у /api/auth/me/."""

    def setUp(self):
        self.admin = User.objects.create_user(
            username='admin_user',
            password='password123',
            is_staff=True,
        )
        self.curator = User.objects.create_user(
            username='curator_user',
            password='password123',
        )
        self.student = User.objects.create_user(
            username='student_user',
            password='password123',
        )
        self.outsider = User.objects.create_user(
            username='outsider_user',
            password='password123',
        )
        self.ws_curated = Workspace.objects.create(
            name='Курс 1',
            model_names=['gemma3:latest'],
        )
        self.ws_curated.curators.add(self.curator)
        self.ws_curated.users.add(self.student)

        self.ws_other = Workspace.objects.create(
            name='Курс 2',
            model_names=['llama3:latest'],
        )

    def test_permission_helpers_and_scope(self):
        self.assertTrue(is_admin(self.admin))
        self.assertFalse(is_admin(self.curator))
        self.assertFalse(is_admin(None))

        self.assertTrue(is_curator(self.curator))
        self.assertFalse(is_curator(self.student))
        self.assertFalse(is_curator(self.outsider))

        self.assertTrue(can_manage_workspace(self.admin, self.ws_other))
        self.assertTrue(can_manage_workspace(self.curator, self.ws_curated))
        self.assertFalse(can_manage_workspace(self.curator, self.ws_other))
        self.assertFalse(can_manage_workspace(self.student, self.ws_curated))

        self.assertEqual(
            list(get_manageable_workspaces(self.curator)),
            [self.ws_curated],
        )
        self.assertEqual(
            set(get_manageable_workspaces(self.admin)),
            {self.ws_curated, self.ws_other},
        )
        self.assertEqual(list(get_manageable_workspaces(self.student)), [])
        self.assertEqual(
            get_manageable_workspace_or_404(self.curator, self.ws_curated.id),
            self.ws_curated,
        )

    def test_curator_can_access_curated_workspace_in_chat(self):
        self.assertEqual(list(get_user_workspaces(self.curator)), [self.ws_curated])
        self.assertEqual(
            get_workspace_for_user(self.curator, self.ws_curated.id),
            self.ws_curated,
        )
        self.assertEqual(
            get_allowed_model_names(self.curator),
            {'gemma3:latest'},
        )
        resolved = resolve_workspace_for_chat(
            self.curator,
            'gemma3:latest',
            workspace_id=self.ws_curated.id,
        )
        self.assertEqual(resolved, self.ws_curated)

        # Користувач одночасно студент у ws_other і куратор у ws_curated не дублюється
        self.ws_curated.users.add(self.curator)
        self.assertEqual(get_user_workspaces(self.curator).count(), 1)

    def test_auth_me_exposes_is_curator_flag(self):
        url = reverse('me')

        self.client.force_authenticate(user=self.curator)
        resp = self.client.get(url)
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertTrue(resp.data['is_curator'])
        self.assertFalse(resp.data['is_staff'])

        self.client.force_authenticate(user=self.student)
        resp_student = self.client.get(url)
        self.assertEqual(resp_student.status_code, status.HTTP_200_OK)
        self.assertFalse(resp_student.data['is_curator'])
```

- [ ] **Step 2: Run test to verify it fails**

Run: `d:\Antigravity\ZROZUMILOAI\backend\.venv\Scripts\python.exe backend\manage.py test workspaces.tests.test_curator_permissions`
Expected: FAIL (`ModuleNotFoundError: No module named 'workspaces.permissions'`).

- [ ] **Step 3: Write minimal implementation**

1. У `backend/workspaces/models.py` додати поле `curators` після `users`:

```python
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
```

2. Створити міграцію командою:
`d:\Antigravity\ZROZUMILOAI\backend\.venv\Scripts\python.exe backend\manage.py makemigrations workspaces --name workspace_curators`

3. Створити `backend/workspaces/permissions.py`:

```python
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
```

4. Оновити `backend/workspaces/services.py` (імпортувати `from django.db.models import Q` на початку файлу):
- `get_allowed_model_names(user)`: замінити `for workspace in user.workspaces.all():` на `for workspace in get_user_workspaces(user):`.
- `get_user_workspaces(user)`:

```python
def get_user_workspaces(user):
    """Return workspaces available to the user in chat (assigned users or curators)."""
    if user.is_staff:
        return Workspace.objects.all()
    return Workspace.objects.filter(Q(users=user) | Q(curators=user)).distinct()
```

- `get_workspace_for_user(user, workspace_id)`:

```python
    if not (
        workspace.users.filter(pk=user.pk).exists()
        or workspace.curators.filter(pk=user.pk).exists()
    ):
        raise PermissionDenied('Немає доступу до цього workspace')
```

- `resolve_workspace_for_chat(user, model_name, workspace_id=None)`:

```python
    matches = [
        workspace for workspace in get_user_workspaces(user)
        if model_name in (workspace.model_names or [])
    ]
```

5. Оновити `backend/accounts/serializers.py` у `UserSerializer`:

```python
class UserSerializer(serializers.ModelSerializer):
    """Public user representation."""

    api_key_prefix = serializers.SerializerMethodField()
    is_curator = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = (
            'id',
            'username',
            'email',
            'first_name',
            'last_name',
            'is_staff',
            'is_curator',
            'api_key_prefix',
        )
        read_only_fields = fields

    def get_api_key_prefix(self, obj):
        from .models import ApiKey
        try:
            return f'{obj.api_key.key_prefix}...'
        except ApiKey.DoesNotExist:
            return None

    def get_is_curator(self, obj):
        return obj.curated_workspaces.exists()
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `d:\Antigravity\ZROZUMILOAI\backend\.venv\Scripts\python.exe backend\manage.py test workspaces.tests.test_curator_permissions workspaces.tests.test_services accounts`
Expected: PASS (всі тести пройдено).

- [ ] **Step 5: Commit**

```bash
git add backend/workspaces/models.py backend/workspaces/migrations/0017_workspace_curators.py backend/workspaces/permissions.py backend/workspaces/services.py backend/accounts/serializers.py backend/workspaces/tests/test_curator_permissions.py
git commit -m "feat(workspaces): add Workspace.curators model, permissions, chat scope, and is_curator flag"
```

---

### Task 2: Backend Workspaces & RAG Documents API for Curators

**Files:**
- Modify: `backend/workspaces/serializers.py:36-265`
- Modify: `backend/workspaces/views.py:1-39`
- Modify: `backend/workspaces/document_views.py:1-244`
- Create: `backend/workspaces/tests/test_curator_workspaces_api.py`

**Interfaces:**
- Consumes: `IsAdminOrCurator`, `IsAdminOrWorkspaceCurator`, `is_admin`, `get_manageable_workspaces`, `get_manageable_workspace_or_404` з `workspaces/permissions.py`.
- Produces:
  - `WorkspaceSerializer.curators` / `curator_ids`
  - `CuratorWorkspaceSerializer` (`id`, `name`, `system_prompt`, `temperature`, `model_names`, `llm_provider`, `embed_greeting`, `embed_faq_questions`, `updated_at`)
  - Оновлені `WorkspaceListCreateView`, `WorkspaceDetailView`, `WorkspaceDocumentListCreateView`, `WorkspaceDocumentDeleteView`, `WorkspaceDocumentRetryView`, `WorkspaceRagStatsView`.

- [ ] **Step 1: Write the failing test**

Створити `backend/workspaces/tests/test_curator_workspaces_api.py`:

```python
"""Тести API керування workspace та RAG-документами для ролі куратора."""
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from workspaces.models import Workspace, WorkspaceDocument

User = get_user_model()


class CuratorWorkspacesApiTests(APITestCase):
    """Матриця прав доступу для admin, curator (свій/чужий), student і аноніма."""

    def setUp(self):
        self.admin = User.objects.create_user(
            username='admin',
            password='password123',
            is_staff=True,
        )
        self.curator = User.objects.create_user(
            username='curator',
            password='password123',
        )
        self.student = User.objects.create_user(
            username='student',
            password='password123',
        )
        self.ws_own = Workspace.objects.create(
            name='Алгебра',
            system_prompt='Старий промпт',
            temperature=0.5,
            model_names=['gemma3:latest'],
            meilisearch_api_key='secret-key',
        )
        self.ws_own.curators.add(self.curator)
        self.ws_own.users.add(self.student)

        self.ws_other = Workspace.objects.create(
            name='Історія',
            model_names=['llama3:latest'],
        )

    def test_admin_assigns_curators_on_create_and_update(self):
        self.client.force_authenticate(user=self.admin)
        list_url = reverse('workspace_list_create')
        resp = self.client.post(
            list_url,
            {'name': 'Біологія', 'curator_ids': [self.curator.id]},
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(
            [c['username'] for c in resp.data['curators']],
            ['curator'],
        )

        detail_url = reverse('workspace_detail', kwargs={'workspace_id': resp.data['id']})
        patch_resp = self.client.patch(
            detail_url,
            {'curator_ids': []},
            format='json',
        )
        self.assertEqual(patch_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(patch_resp.data['curators'], [])

    def test_curator_lists_only_own_workspaces_without_admin_secrets(self):
        self.client.force_authenticate(user=self.curator)
        resp = self.client.get(reverse('workspace_list_create'))
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual([w['name'] for w in resp.data], ['Алгебра'])
        self.assertNotIn('meilisearch_api_key_set', resp.data[0])
        self.assertNotIn('users', resp.data[0])
        self.assertNotIn('telegram_bots', resp.data[0])

    def test_curator_cannot_create_or_delete_workspace(self):
        self.client.force_authenticate(user=self.curator)
        create_resp = self.client.post(
            reverse('workspace_list_create'),
            {'name': 'Новий'},
            format='json',
        )
        self.assertEqual(create_resp.status_code, status.HTTP_403_FORBIDDEN)

        del_resp = self.client.delete(
            reverse('workspace_detail', kwargs={'workspace_id': self.ws_own.id}),
        )
        self.assertEqual(del_resp.status_code, status.HTTP_403_FORBIDDEN)

    def test_curator_patches_only_allowed_fields_and_blocks_foreign(self):
        self.client.force_authenticate(user=self.curator)
        own_url = reverse('workspace_detail', kwargs={'workspace_id': self.ws_own.id})
        resp = self.client.patch(
            own_url,
            {
                'system_prompt': 'Новий промпт курсу',
                'temperature': 0.3,
                'embed_greeting': 'Вітаю на курсі!',
                'embed_faq_questions': ['Питання 1', 'Питання 1', 'Питання 2'],
                'name': 'ЗЛАМАНО',
                'model_names': ['evil-model'],
                'user_ids': [],
                'curator_ids': [],
            },
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.ws_own.refresh_from_db()
        self.assertEqual(self.ws_own.system_prompt, 'Новий промпт курсу')
        self.assertEqual(self.ws_own.temperature, 0.3)
        self.assertEqual(self.ws_own.embed_greeting, 'Вітаю на курсі!')
        self.assertEqual(self.ws_own.embed_faq_questions, ['Питання 1', 'Питання 2'])
        self.assertEqual(self.ws_own.name, 'Алгебра')
        self.assertEqual(self.ws_own.model_names, ['gemma3:latest'])
        self.assertEqual(self.ws_own.users.count(), 1)
        self.assertEqual(self.ws_own.curators.count(), 1)

        other_url = reverse('workspace_detail', kwargs={'workspace_id': self.ws_other.id})
        self.assertEqual(self.client.get(other_url).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(
            self.client.patch(other_url, {'temperature': 0.2}, format='json').status_code,
            status.HTTP_403_FORBIDDEN,
        )

    def test_student_forbidden_on_workspace_admin_endpoints(self):
        self.client.force_authenticate(user=self.student)
        self.assertEqual(
            self.client.get(reverse('workspace_list_create')).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.patch(
                reverse('workspace_detail', kwargs={'workspace_id': self.ws_own.id}),
                {'temperature': 0.1},
                format='json',
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )

    @patch('workspaces.document_views._queue_document_ingest', return_value=True)
    def test_curator_rag_documents_scoped_to_own_workspace(self, _mock_ingest):
        self.client.force_authenticate(user=self.curator)
        docs_url = reverse('workspace_documents', kwargs={'workspace_id': self.ws_own.id})
        stats_url = reverse('workspace_rag_stats', kwargs={'workspace_id': self.ws_own.id})

        upload = SimpleUploadedFile('notes.txt', b'Course notes content', content_type='text/plain')
        upload_resp = self.client.post(docs_url, {'file': upload}, format='multipart')
        self.assertEqual(upload_resp.status_code, status.HTTP_201_CREATED)
        doc_id = upload_resp.data['id']

        self.assertEqual(self.client.get(docs_url).status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.get(stats_url).status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.post(stats_url).status_code, status.HTTP_200_OK)

        WorkspaceDocument.objects.filter(pk=doc_id).update(status=WorkspaceDocument.Status.FAILED)
        retry_url = reverse(
            'workspace_document_retry',
            kwargs={'workspace_id': self.ws_own.id, 'document_id': doc_id},
        )
        self.assertEqual(self.client.post(retry_url).status_code, status.HTTP_200_OK)

        del_url = reverse(
            'workspace_document_delete',
            kwargs={'workspace_id': self.ws_own.id, 'document_id': doc_id},
        )
        self.assertEqual(self.client.delete(del_url).status_code, status.HTTP_200_OK)

        foreign_docs = reverse('workspace_documents', kwargs={'workspace_id': self.ws_other.id})
        self.assertEqual(self.client.get(foreign_docs).status_code, status.HTTP_403_FORBIDDEN)

        self.client.force_authenticate(user=self.student)
        self.assertEqual(self.client.get(docs_url).status_code, status.HTTP_403_FORBIDDEN)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `d:\Antigravity\ZROZUMILOAI\backend\.venv\Scripts\python.exe backend\manage.py test workspaces.tests.test_curator_workspaces_api`
Expected: FAIL (`403 Forbidden` for curator on workspace/document endpoints та відсутнє поле `curators`).

- [ ] **Step 3: Write minimal implementation**

1. У `backend/workspaces/serializers.py`:
   - Виділити спільні валідатори у міксин `WorkspaceGreetingFaqValidationMixin`:

```python
class WorkspaceGreetingFaqValidationMixin:
    """Спільна валідація embed_greeting і embed_faq_questions без дублювання."""

    def validate_embed_greeting(self, value):
        """Обрізати привітання embed до безпечної довжини."""
        try:
            text = str(value or '').strip()
        except (TypeError, ValueError) as exc:
            raise serializers.ValidationError('Некоректне привітання') from exc
        return text[:500]

    def validate_embed_faq_questions(self, value):
        """Список рядків FAQ для чату, Telegram та embed (макс. 8 коротких питань)."""
        if value is None or value == '':
            return []
        if not isinstance(value, list):
            raise serializers.ValidationError('FAQ має бути списком рядків')
        for item in value:
            if not isinstance(item, str):
                raise serializers.ValidationError('Некоректний список FAQ')
        return normalize_faq_questions(value)
```

   - Успадкувати `WorkspaceSerializer(WorkspaceGreetingFaqValidationMixin, serializers.ModelSerializer)`:
     - додати `curators = WorkspaceUserSerializer(many=True, read_only=True)` і `curator_ids = serializers.PrimaryKeyRelatedField(many=True, queryset=User.objects.all(), source='curators', write_only=True, required=False)`;
     - додати `'curators', 'curator_ids'` у `Meta.fields`;
     - у `create()`: витягнути `curators = validated_data.pop('curators', [])` і якщо `curators` непорожній, викликати `workspace.curators.set(curators)`;
     - у `update()`: витягнути `curators = validated_data.pop('curators', None)` і якщо `curators is not None`, викликати `instance.curators.set(curators)`.
   - Додати `CuratorWorkspaceSerializer`:

```python
class CuratorWorkspaceSerializer(
    WorkspaceGreetingFaqValidationMixin,
    serializers.ModelSerializer,
):
    """Серіалізатор для куратора: лише контент/поведінка без адмін-секретів."""

    temperature = serializers.FloatField(
        min_value=0.0,
        max_value=2.0,
        required=False,
    )

    class Meta:
        model = Workspace
        fields = (
            'id',
            'name',
            'system_prompt',
            'temperature',
            'model_names',
            'llm_provider',
            'embed_greeting',
            'embed_faq_questions',
            'updated_at',
        )
        read_only_fields = (
            'id',
            'name',
            'model_names',
            'llm_provider',
            'updated_at',
        )
```

2. У `backend/workspaces/views.py`:

```python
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
```

Оновити `WorkspaceListCreateView` та `WorkspaceDetailView`:

```python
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
        return (
            get_manageable_workspaces(self.request.user)
            .prefetch_related('users', 'curators', 'telegram_bots')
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
        return Workspace.objects.prefetch_related('users', 'curators', 'telegram_bots').all()
```

3. У `backend/workspaces/document_views.py`:
   - Замінити `from rest_framework.permissions import IsAdminUser` на `from .permissions import IsAdminOrCurator, get_manageable_workspace_or_404` (і прибрати невикористаний `get_workspace_or_404`).
   - У `WorkspaceDocumentListCreateView`, `WorkspaceDocumentDeleteView`, `WorkspaceDocumentRetryView`, `WorkspaceRagStatsView`: встановити `permission_classes = (IsAdminOrCurator,)`.
   - У `WorkspaceDocumentListCreateView._get_workspace(self, workspace_id)` і обох методах `WorkspaceRagStatsView`: викликати `get_manageable_workspace_or_404(self.request.user, workspace_id)` (або `get_manageable_workspace_or_404(request.user, workspace_id)`).
   - У `WorkspaceDocumentDeleteView.delete` та `WorkspaceDocumentRetryView.post`: **спочатку** викликати `workspace = get_manageable_workspace_or_404(request.user, workspace_id)`, а потім шукати `WorkspaceDocument.objects.get(pk=document_id, workspace_id=workspace.id)`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `d:\Antigravity\ZROZUMILOAI\backend\.venv\Scripts\python.exe backend\manage.py test workspaces.tests.test_curator_workspaces_api workspaces.tests.test_workspace_api workspaces.tests.test_document_api`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/workspaces/serializers.py backend/workspaces/views.py backend/workspaces/document_views.py backend/workspaces/tests/test_curator_workspaces_api.py
git commit -m "feat(workspaces): enable curator workspace editing and RAG document management"
```

---

### Task 3: Backend Analytics & Chats Info Scoping for Curators

**Files:**
- Modify: `backend/chats/analytics_views.py:20-153`
- Modify: `backend/chats/log_views.py:38-287`
- Modify: `backend/chats/tests/test_analytics.py:473-662`
- Modify: `backend/chats/tests/test_analytics_export.py:186-299`
- Create: `backend/chats/tests/test_curator_logs_api.py`

**Interfaces:**
- Consumes: `IsAdminOrCurator`, `can_manage_workspace`, `get_manageable_workspaces`, `is_admin` з `workspaces/permissions.py`.
- Produces:
  - `analytics_views.py`: доступ через `can_manage_workspace(request.user, workspace)`
  - `log_views.py`: `filtered_chat_logs(params, user=None)` зі scope куратора, `IsAdminOrCurator` для `list`/`analysis`/`export`/`PATCH detail`, суворий `IsAdminUser` для `DELETE detail` та `clear`.

- [ ] **Step 1: Write the failing test**

1. У `backend/chats/tests/test_analytics.py` (рядки 490–507 та 571–599):
   - У `WorkspaceAnalyticsApiTests.setUp`: замінити `self.workspace.users.add(self.teacher)` на `self.workspace.curators.add(self.teacher)`, додати `self.student` у `self.workspace.users` та тест `test_student_in_users_forbidden_403`.
   - У `WorkspaceKnowledgeGapResolveApiTests.setUp`: замінити `self.workspace.users.add(self.teacher)` на `self.workspace.curators.add(self.teacher)`, додати `self.student` у `self.workspace.users` та тест `test_student_in_users_forbidden_403`.
2. У `backend/chats/tests/test_analytics_export.py` (рядки 203–221):
   - У `AnalyticsCsvExportApiTests.setUp`: замінити `self.workspace.users.add(self.teacher)` на `self.workspace.curators.add(self.teacher)` та додати `test_student_in_users_returns_403`.
3. Створити `backend/chats/tests/test_curator_logs_api.py`:

```python
"""Тести обмеження Chats Info API для ролі куратора."""
from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from chats.models import WorkspaceChatLog
from workspaces.models import Workspace

User = get_user_model()


class CuratorChatLogsApiTests(APITestCase):
    """Куратор працює з логами лише призначених йому workspace."""

    def setUp(self):
        self.admin = User.objects.create_user(
            username='admin',
            password='password123',
            is_staff=True,
        )
        self.curator = User.objects.create_user(
            username='curator',
            password='password123',
        )
        self.student = User.objects.create_user(
            username='student',
            password='password123',
        )
        self.ws_own = Workspace.objects.create(name='Курс Python')
        self.ws_own.curators.add(self.curator)
        self.ws_own.users.add(self.student)

        self.ws_other = Workspace.objects.create(name='Курс SQL')

        self.log_own = WorkspaceChatLog.objects.create(
            workspace=self.ws_own,
            user=self.student,
            sent_by='student',
            prompt='Своє питання',
            response='Своя відповідь',
            needs_handoff=True,
        )
        self.log_other = WorkspaceChatLog.objects.create(
            workspace=self.ws_other,
            sent_by='other_user',
            prompt='Чуже питання',
            response='Чужа відповідь',
        )
        self.log_orphan = WorkspaceChatLog.objects.create(
            workspace=None,
            sent_by='admin',
            prompt='Без workspace',
            response='Відповідь',
        )

    def test_curator_list_and_export_scoped_to_own_workspaces(self):
        self.client.force_authenticate(user=self.curator)
        list_url = reverse('workspace_chat_logs')

        resp = self.client.get(list_url)
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data['count'], 1)
        self.assertEqual(resp.data['results'][0]['id'], self.log_own.id)

        # Підміна workspace_id не дає чужих логів
        spoof_resp = self.client.get(f'{list_url}?workspace_id={self.ws_other.id}')
        self.assertEqual(spoof_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(spoof_resp.data['count'], 0)

        export_resp = self.client.get(
            f"{reverse('workspace_chat_logs_export')}?export_format=json",
        )
        self.assertEqual(export_resp.status_code, status.HTTP_200_OK)
        body = export_resp.content.decode('utf-8')
        self.assertIn('Своє питання', body)
        self.assertNotIn('Чуже питання', body)
        self.assertNotIn('Без workspace', body)

    def test_curator_patch_own_log_allowed_but_foreign_or_delete_forbidden(self):
        self.client.force_authenticate(user=self.curator)
        own_url = reverse('workspace_chat_log_detail', kwargs={'log_id': self.log_own.id})
        other_url = reverse('workspace_chat_log_detail', kwargs={'log_id': self.log_other.id})
        orphan_url = reverse('workspace_chat_log_detail', kwargs={'log_id': self.log_orphan.id})

        patch_own = self.client.patch(own_url, {'is_resolved': True}, format='json')
        self.assertEqual(patch_own.status_code, status.HTTP_200_OK)
        self.assertTrue(patch_own.data['is_resolved'])

        self.assertEqual(
            self.client.patch(other_url, {'is_resolved': True}, format='json').status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.patch(orphan_url, {'is_resolved': True}, format='json').status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(self.client.delete(own_url).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(
            self.client.delete(reverse('workspace_chat_logs_clear')).status_code,
            status.HTTP_403_FORBIDDEN,
        )

    def test_student_forbidden_on_chat_logs_endpoints(self):
        self.client.force_authenticate(user=self.student)
        self.assertEqual(
            self.client.get(reverse('workspace_chat_logs')).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.get(reverse('workspace_chat_logs_export')).status_code,
            status.HTTP_403_FORBIDDEN,
        )
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `d:\Antigravity\ZROZUMILOAI\backend\.venv\Scripts\python.exe backend\manage.py test chats.tests.test_curator_logs_api chats.tests.test_analytics chats.tests.test_analytics_export`
Expected: FAIL (`403` на списках логів для куратора та `200` для студента в `analytics`).

- [ ] **Step 3: Write minimal implementation**

1. У `backend/chats/analytics_views.py`:
   - Замінити перевірку `is_privileged or workspace.users.filter(...)` у `WorkspaceAnalyticsView`, `WorkspaceAnalyticsExportView` і `WorkspaceKnowledgeGapResolveView` на `from workspaces.permissions import can_manage_workspace`:

```python
        if not can_manage_workspace(request.user, workspace):
            return Response(
                {'detail': 'Доступ заборонено'},
                status=status.HTTP_403_FORBIDDEN,
            )
```

2. У `backend/chats/log_views.py`:
   - Додати імпорт `from workspaces.permissions import IsAdminOrCurator, can_manage_workspace, get_manageable_workspaces, is_admin`.
   - Оновити `filtered_chat_logs(params, user=None)`:

```python
def filtered_chat_logs(params, user=None):
    """Та сама вибірка, що в таблиці Chats Info (обмежена для куратора)."""
    logs = WorkspaceChatLog.objects.select_related('workspace', 'user')
    if user is not None and not is_admin(user):
        logs = logs.filter(workspace__in=get_manageable_workspaces(user))
```

   - `WorkspaceChatLogListView`: `permission_classes = (IsAdminOrCurator,)`, `logs = filtered_chat_logs(request.query_params, user=request.user)`.
   - `WorkspaceChatLogAnalysisView`: `permission_classes = (IsAdminOrCurator,)`, `logs = filtered_chat_logs(request.data, user=request.user)`.
   - `WorkspaceChatLogExportView`: `permission_classes = (IsAdminOrCurator,)`, `logs = filtered_chat_logs(request.query_params, user=request.user).order_by('-created_at')`.
   - `WorkspaceChatLogDetailView`:

```python
    def get_permissions(self):
        if self.request.method == 'DELETE':
            return [IsAdminUser()]
        return [IsAdminOrCurator()]

    def patch(self, request, log_id):
        try:
            log = WorkspaceChatLog.objects.select_related('workspace').get(
                pk=log_id,
            )
        except WorkspaceChatLog.DoesNotExist:
            return Response(
                {'error': 'Запис не знайдено'},
                status=status.HTTP_404_NOT_FOUND,
            )

        if log.workspace is None or not can_manage_workspace(request.user, log.workspace):
            return Response(
                {'error': 'Доступ заборонено'},
                status=status.HTTP_403_FORBIDDEN,
            )
```

   - `WorkspaceChatLogClearView`: залишається `permission_classes = (IsAdminUser,)`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `d:\Antigravity\ZROZUMILOAI\backend\.venv\Scripts\python.exe backend\manage.py test chats workspaces`
Expected: PASS (всі тести `chats` і `workspaces` без жодної помилки).

- [ ] **Step 5: Commit**

```bash
git add backend/chats/analytics_views.py backend/chats/log_views.py backend/chats/tests/test_analytics.py backend/chats/tests/test_analytics_export.py backend/chats/tests/test_curator_logs_api.py
git commit -m "feat(chats): scope analytics and chat logs access to workspace curators"
```

---

### Task 4: Frontend AuthContext, Routing & Curator Navigation

**Files:**
- Modify: `frontend/src/context/AuthContext.jsx:58-83`
- Modify: `frontend/src/App.jsx:41-125`
- Modify: `frontend/src/components/AdminLayout.jsx:1-40`
- Modify: `frontend/src/components/Layout.jsx:25-260`
- Create: `frontend/src/components/CuratorNavigation.rtl.test.jsx`

**Interfaces:**
- Consumes: `user.is_staff`, `user.is_curator` з `/api/auth/me/`.
- Produces:
  - `useAuth()` / `useOptionalAuth()` (`isAdmin`, `isCurator`, `canManageWorkspaces`)
  - `CuratorOrAdminRoute`, оновлений `AdminRoute` у `App.jsx`
  - Адаптивні посилання та заголовки в `AdminLayout.jsx` і `Layout.jsx`.

- [ ] **Step 1: Write the failing test**

Створити `frontend/src/components/CuratorNavigation.rtl.test.jsx`:

```jsx
// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AdminLayout from './AdminLayout';
import Layout from './Layout';
import App from '../App';

const mockUseAuth = vi.fn();
const mockUseOptionalAuth = vi.fn();

vi.mock('../context/AuthContext', async () => {
  const actual = await vi.importActual('../context/AuthContext');
  return {
    ...actual,
    useAuth: () => mockUseAuth(),
    useOptionalAuth: () => mockUseOptionalAuth(),
  };
});

vi.mock('../context/ChatContext', () => ({
  useChats: () => ({ chats: [], loading: false }),
}));

vi.mock('../context/WorkspaceContext', () => ({
  useWorkspaces: () => ({
    workspaces: [{ id: 1, name: 'Фізика 101', model_names: ['gemma3:latest'] }],
    loading: false,
  }),
  useOptionalWorkspaces: () => ({
    workspaces: [{ id: 1, name: 'Фізика 101', model_names: ['gemma3:latest'] }],
    refreshWorkspaces: vi.fn(),
  }),
}));

vi.mock('../context/TourContext', () => ({
  useTour: () => ({ startTour: vi.fn() }),
}));

vi.mock('../pages/WorkspacesPage', () => ({
  default: () => <div>Workspaces Content</div>,
}));

vi.mock('../pages/WorkspaceChatsPage', () => ({
  default: () => <div>Chats Info Content</div>,
}));

describe('Curator navigation and route guards', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows only Workspaces and Chats Info under "Кабінет куратора" in AdminLayout', () => {
    mockUseAuth.mockReturnValue({ isAdmin: false, isCurator: true, canManageWorkspaces: true });

    render(
      <MemoryRouter initialEntries={['/admin/workspaces']}>
        <Routes>
          <Route path="/admin/*" element={<AdminLayout />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'Кабінет куратора' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Workspaces' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Chats Info' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Користувачі' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Моделі' })).not.toBeInTheDocument();
  });

  it('shows "Кабінет куратора" sidebar link in Layout for curator', () => {
    const auth = {
      user: { username: 'teacher1', is_staff: false, is_curator: true },
      isAdmin: false,
      isCurator: true,
      canManageWorkspaces: true,
    };
    mockUseAuth.mockReturnValue(auth);
    mockUseOptionalAuth.mockReturnValue(auth);

    render(
      <MemoryRouter initialEntries={['/workspace/1']}>
        <Layout />
      </MemoryRouter>,
    );

    const link = screen.getByRole('link', { name: 'Кабінет куратора' });
    expect(link).toHaveAttribute('href', '/admin/workspaces');
  });

  it('redirects curator from /admin/users and /admin to /admin/workspaces', async () => {
    const auth = {
      user: { username: 'teacher1', is_staff: false, is_curator: true },
      loading: false,
      isAuthenticated: true,
      isAdmin: false,
      isCurator: true,
      canManageWorkspaces: true,
      allowRegistration: false,
    };
    mockUseAuth.mockReturnValue(auth);
    mockUseOptionalAuth.mockReturnValue(auth);

    render(
      <MemoryRouter initialEntries={['/admin/users']}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Workspaces Content')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx --prefix frontend vitest run src/components/CuratorNavigation.rtl.test.jsx`
Expected: FAIL (`useOptionalAuth` відсутня та `Кабінет куратора` не рендериться).

- [ ] **Step 3: Write minimal implementation**

1. У `frontend/src/context/AuthContext.jsx`:

```jsx
  const isAdmin = Boolean(user?.is_staff);
  const isCurator = Boolean(user?.is_curator);

  // P1: стабільне value — менше зайвих re-render у Layout/сторінок.
  const value = useMemo(() => ({
    user,
    loading,
    login,
    logout,
    isAuthenticated: !!user,
    isAdmin,
    isCurator,
    canManageWorkspaces: isAdmin || isCurator,
    allowRegistration,
  }), [user, loading, login, logout, isAdmin, isCurator, allowRegistration]);
```

та експортувати в кінці файлу:

```jsx
export function useOptionalAuth() {
  return useContext(AuthContext);
}
```

2. У `frontend/src/App.jsx`:
   - Оновити `AdminRoute`, додати `CuratorOrAdminRoute` і `AdminIndexRedirect`:

```jsx
function AdminRoute({ children }) {
  const { isAdmin, canManageWorkspaces, loading } = useAuth();

  if (loading) {
    return <RouteFallback />;
  }
  if (isAdmin) {
    return children;
  }
  return <Navigate to={canManageWorkspaces ? '/admin/workspaces' : '/'} replace />;
}

function CuratorOrAdminRoute({ children }) {
  const { canManageWorkspaces, loading } = useAuth();

  if (loading) {
    return <RouteFallback />;
  }
  return canManageWorkspaces ? children : <Navigate to="/" replace />;
}

function AdminIndexRedirect() {
  const { isAdmin } = useAuth();
  return <Navigate to={isAdmin ? '/admin/dashboard' : '/admin/workspaces'} replace />;
}
```

   - Оновити `/admin` блок у `<Routes>`:

```jsx
          <Route
            path="admin"
            element={(
              <CuratorOrAdminRoute>
                <AdminLayout />
              </CuratorOrAdminRoute>
            )}
          >
            <Route index element={<AdminIndexRedirect />} />
            <Route path="dashboard" element={<AdminRoute><DashboardPage /></AdminRoute>} />
            <Route path="workspaces" element={<WorkspacesPage />} />
            <Route path="telegram-bots" element={<AdminRoute><TelegramBotsPage /></AdminRoute>} />
            <Route path="chats" element={<WorkspaceChatsPage />} />
            <Route path="models" element={<AdminRoute><ModelsPage /></AdminRoute>} />
            <Route path="users" element={<AdminRoute><UsersPage /></AdminRoute>} />
            <Route path="backups" element={<AdminRoute><BackupPage /></AdminRoute>} />
          </Route>
```

3. У `frontend/src/components/AdminLayout.jsx`:

```jsx
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const ADMIN_LINKS = [
  { to: '/admin/dashboard', label: 'Огляд', adminOnly: true },
  { to: '/admin/workspaces', label: 'Workspaces', adminOnly: false },
  { to: '/admin/telegram-bots', label: 'Телеграм-бот', adminOnly: true },
  { to: '/admin/chats', label: 'Chats Info', adminOnly: false },
  { to: '/admin/models', label: 'Моделі', adminOnly: true },
  { to: '/admin/users', label: 'Користувачі', adminOnly: true },
  { to: '/admin/backups', label: 'Backup', adminOnly: true },
];

function AdminLayout() {
  const { isAdmin } = useAuth();
  const visibleLinks = ADMIN_LINKS.filter((link) => isAdmin || !link.adminOnly);
  const title = isAdmin ? 'Адміністрування' : 'Кабінет куратора';

  return (
    <div className="admin-shell">
      <aside className="admin-shell__nav" aria-label={title} data-tour="admin-nav">
        <h2 className="admin-shell__title">{title}</h2>
        <ul className="admin-shell__links">
          {visibleLinks.map((link) => (
            <li key={link.to}>
              <NavLink
                to={link.to}
                className={({ isActive }) =>
                  `admin-shell__link${isActive ? ' admin-shell__link--active' : ''}`
                }
              >
                {link.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </aside>
      <div className="admin-shell__content">
        <Outlet />
      </div>
    </div>
  );
}

export default AdminLayout;
```

4. У `frontend/src/components/Layout.jsx`:
   - Отримати `const { user, isAdmin, canManageWorkspaces } = useAuth();`
   - Оновити футер сайдбара (рядки 246–259):

```jsx
          {canManageWorkspaces && (
            <div className="sidebar__footer">
              <NavLink
                to={isAdmin ? '/admin' : '/admin/workspaces'}
                className={`sidebar__admin-btn${isAdminSection ? ' sidebar__admin-btn--active' : ''}`}
                onClick={closeMenu}
                aria-label={isAdmin ? 'Адміністрування' : 'Кабінет куратора'}
                title={isAdmin ? 'Адміністрування' : 'Кабінет куратора'}
              >
                <SettingsIcon />
                <span>{isAdmin ? 'Адміністрування' : 'Кабінет куратора'}</span>
              </NavLink>
            </div>
          )}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx --prefix frontend vitest run src/components/CuratorNavigation.rtl.test.jsx`
Expected: PASS (усі 3 тести пройдено).

- [ ] **Step 5: Commit**

```bash
git add frontend/src/context/AuthContext.jsx frontend/src/App.jsx frontend/src/components/AdminLayout.jsx frontend/src/components/Layout.jsx frontend/src/components/CuratorNavigation.rtl.test.jsx
git commit -m "feat(frontend): add curator role auth flags, route guards, and navigation"
```

---

### Task 5: Frontend Workspaces & Chats Info Curator Mode + Admin Curator Assignment

**Files:**
- Modify: `frontend/src/pages/workspaces/useWorkspacesAdmin.js:1-315`
- Modify: `frontend/src/pages/WorkspacesPage.jsx:1-116`
- Modify: `frontend/src/pages/workspaces/WorkspaceModal.jsx:1-250`
- Modify: `frontend/src/pages/WorkspaceChatsPage.jsx:1-407`
- Modify: `frontend/src/components/chats/WorkspaceChatsTable.jsx:17-90`
- Modify: `frontend/src/pages/workspaces/useWorkspacesAdmin.test.jsx`
- Modify: `frontend/src/pages/WorkspacesPage.rtl.test.jsx`
- Modify: `frontend/src/pages/WorkspaceChatsPage.rtl.test.jsx`

**Interfaces:**
- Consumes: `useOptionalAuth()` з `frontend/src/context/AuthContext.jsx`.
- Produces:
  - `useWorkspacesAdmin({ ..., isAdmin = true })`: `toggleCuratorId`, `curator_ids` в `emptyForm`
  - `WorkspacesPage` & `WorkspaceModal`: колонка «Куратори», чекбокси «Куратори (викладачі)» для адміна; спрощена read-only/edit форма без admin-only блоків/запитів для куратора
  - `WorkspaceChatsPage` & `WorkspaceChatsTable`: прихована кнопка «Очистити чати» та колонка видалення для куратора.

- [ ] **Step 1: Write the failing tests**

1. У `frontend/src/pages/WorkspacesPage.rtl.test.jsx` імпортувати `import * as authContext from '../context/AuthContext';` і додати перевірку режиму куратора:

```jsx
  it('hides admin-only actions, columns, and admin API calls in curator mode', async () => {
    vi.spyOn(authContext, 'useOptionalAuth').mockReturnValue({ isAdmin: false });
    const getUsersSpy = vi.spyOn(api, 'getUsers');
    const getModelsSpy = vi.spyOn(api, 'getModels');
    const getBotsSpy = vi.spyOn(api, 'getTelegramBots');
    const getTokensSpy = vi.spyOn(api, 'getWidgetTokens');
    const getDocsSpy = vi.spyOn(api, 'getWorkspaceDocuments').mockResolvedValue([]);
    const getStatsSpy = vi.spyOn(api, 'getWorkspaceRagStats').mockResolvedValue({
      total_documents: 0, ready_documents: 0, processing_documents: 0, failed_documents: 0, total_chunks: 0,
    });
    vi.spyOn(api, 'getWorkspaceAnalytics').mockResolvedValue({
      total_queries: 0, unique_users: 0, channels: { web: 0, telegram: 0, widget: 0 },
      handoff_count: 0, handoff_rate: 0, feedback_up: 0, feedback_down: 0, csat_score: 0,
      knowledge_gaps: [], timeline: [],
    });
    vi.spyOn(api, 'getWorkspaces').mockResolvedValue([INITIAL_WORKSPACE]);
    const updateSpy = vi.spyOn(api, 'updateWorkspace').mockResolvedValue(INITIAL_WORKSPACE);

    render(<WorkspacesPage />);

    expect(await screen.findByText('Фінансова грамотність')).toBeInTheDocument();
    expect(getUsersSpy).not.toHaveBeenCalled();
    expect(getModelsSpy).not.toHaveBeenCalled();
    expect(getBotsSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Створити workspace' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Видалити' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Редагувати' }));

    expect(getTokensSpy).not.toHaveBeenCalled();
    expect(getDocsSpy).toHaveBeenCalledWith(1);
    expect(getStatsSpy).toHaveBeenCalledWith(1);
    expect(screen.getByLabelText('Назва')).toBeDisabled();
    expect(screen.queryByText('Куратори (викладачі)')).not.toBeInTheDocument();
    expect(screen.queryByText('Телеграм-боти')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Системний промпт'), { target: { value: 'Оновлений промпт' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Зберегти' }).closest('form'));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(1, {
        system_prompt: 'Оновлений промпт',
        temperature: 0.5,
        embed_greeting: '',
        embed_faq_questions: [],
      });
    });
  });
```

2. У `frontend/src/pages/WorkspaceChatsPage.rtl.test.jsx` імпортувати `import * as authContext from '../context/AuthContext';` і додати тест для куратора (`useOptionalAuth` -> `{ isAdmin: false }`):

```jsx
  it('hides clear and row delete controls when user is a curator (isAdmin=false)', async () => {
    vi.spyOn(authContext, 'useOptionalAuth').mockReturnValue({ isAdmin: false });

    render(<WorkspaceChatsPage />);

    await waitFor(() => {
      expect(screen.getByText('Що таке бюджет?')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: 'Очистити чати' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Видалити/ })).not.toBeInTheDocument();
  });
```

3. У `frontend/src/pages/workspaces/useWorkspacesAdmin.test.jsx` додати unit-тест для `toggleCuratorId` і збереження `curator_ids` адміном.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx --prefix frontend vitest run src/pages/WorkspacesPage.rtl.test.jsx src/pages/WorkspaceChatsPage.rtl.test.jsx src/pages/workspaces/useWorkspacesAdmin.test.jsx`
Expected: FAIL (кнопки «Створити workspace», «Очистити чати», «Видалити» ще відображаються, а `getUsers`/`getWidgetTokens` ще викликаються).

- [ ] **Step 3: Write minimal implementation**

1. У `frontend/src/pages/workspaces/useWorkspacesAdmin.js`:
   - Додати `curator_ids: []` до `emptyForm`.
   - Додати `isAdmin = true` в опції `useWorkspacesAdmin({ ..., isAdmin = true } = {})`.
   - У `loadData = useCallback(async () => { ... }, [isAdmin])`:
     - Якщо `!isAdmin`, викликати лише `const workspacesData = await api.getWorkspaces(); setWorkspaces(workspacesData); setUsers([]); setModels([]); setTelegramBots([]);`.
     - Якщо `isAdmin`, залишити `Promise.all([api.getWorkspaces(), api.getUsers(), api.getModels(), api.getTelegramBots()])`.
   - У `openCreateForm()`: якщо `!isAdmin`, `return;`.
   - У `openEditForm(workspace)`:
     - додати `curator_ids: workspace.curators ? workspace.curators.map((user) => user.id) : []`;
     - викликати `loadWidgetTokens(workspace.id)` **тільки** якщо `isAdmin`; `loadDocuments(workspace.id)` — завжди.
   - Додати `toggleCuratorId(userId)` (через спільний helper `toggleIdInField('curator_ids', userId)` разом з `toggleUserId`).
   - У `handleSave`:
     - якщо `!isAdmin`: перевірити `if (currentMode !== 'edit') return;`, сформувати `curatorPayload = { system_prompt, temperature, embed_greeting, embed_faq_questions }` і викликати `await api.updateWorkspace(currentId, curatorPayload);`.
     - якщо `isAdmin`: додати `curator_ids: currentForm.curator_ids || []` в `payload`.
   - У `handleDelete`: якщо `!isAdmin`, `return;`.
   - Повернути `isAdmin` і `toggleCuratorId` з хука.

2. У `frontend/src/pages/WorkspacesPage.jsx`:
   - `const auth = useOptionalAuth(); const isAdmin = auth?.isAdmin ?? true;`
   - Викликати `useWorkspacesAdmin({ isAdmin, onWorkspacesChange: workspaceContext?.refreshWorkspaces })`.
   - Приховати кнопку «Створити workspace», колонки `Користувачі`, `Куратори` і `Телеграм-боти`, а також кнопку «Видалити» в рядку, якщо `!isAdmin`.
   - У режимі `isAdmin`: додати заголовок `<th>Куратори</th>` і клітинку `{workspace.curators?.length > 0 ? workspace.curators.map((u) => u.username).join(', ') : '—'}`.
   - Передати `<WorkspaceModal {...admin} isAdmin={isAdmin} />`.

3. У `frontend/src/pages/workspaces/WorkspaceModal.jsx`:
   - Додати проп `isAdmin = true` та `toggleCuratorId`.
   - Поле `#workspace_name`: при `!isAdmin` встановити `readOnly disabled` (щоб не можна було редагувати назву, але назва лишалась видимою і доступною за `<label>`).
   - Блоки `Користувачі`, `Куратори (викладачі)`, `Модель`, `Телеграм-боти`, `MeilisearchSection` і `WidgetTokensSection` рендерити лише при `isAdmin`.
   - `DocumentsRagSection` і `AnalyticsSection` залишати видимими при `formMode === 'edit'` для обох ролей.

4. У `frontend/src/pages/WorkspaceChatsPage.jsx` і `frontend/src/components/chats/WorkspaceChatsTable.jsx`:
   - У `WorkspaceChatsPage.jsx`: `const auth = useOptionalAuth(); const isAdmin = auth?.isAdmin ?? true;`.
   - Кнопку «Очистити чати» показувати тільки при `isAdmin`.
   - У `<WorkspaceChatsTable ... onDelete={isAdmin ? handleDelete : undefined} />`.
   - У `WorkspaceChatsTable.jsx`: показувати `<th aria-label="Дії" />` і `<td className="table__actions">...Видалити...</td>` лише коли `Boolean(onDelete)`.

- [ ] **Step 4: Run full frontend checks to verify everything passes**

Run:
- `npm --prefix frontend run lint`
- `npm --prefix frontend test`
- `npm --prefix frontend run build`
Expected: PASS (`0` ESLint errors/warnings, усі Vitest-тести пройдені, `vite build` успішний).

- [ ] **Step 5: Commit**

```bash
git add frontend/src/pages/workspaces/useWorkspacesAdmin.js frontend/src/pages/WorkspacesPage.jsx frontend/src/pages/workspaces/WorkspaceModal.jsx frontend/src/pages/WorkspaceChatsPage.jsx frontend/src/components/chats/WorkspaceChatsTable.jsx frontend/src/pages/workspaces/useWorkspacesAdmin.test.jsx frontend/src/pages/WorkspacesPage.rtl.test.jsx frontend/src/pages/WorkspaceChatsPage.rtl.test.jsx
git commit -m "feat(frontend): add curator mode for Workspaces and Chats Info and admin curator assignment"
```
