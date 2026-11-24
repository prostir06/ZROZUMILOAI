# Дизайн ролі викладача / куратора

**Date:** 2026-11-24
**Status:** Approved for Implementation Planning
**Scope:**
- Backend: [workspaces/models.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/models.py), [workspaces/permissions.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/permissions.py), [workspaces/services.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/services.py), [workspaces/serializers.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/serializers.py), [workspaces/views.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/views.py), [workspaces/document_views.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/document_views.py), [accounts/serializers.py](file:///d:/Antigravity/ZROZUMILOAI/backend/accounts/serializers.py), [chats/analytics_views.py](file:///d:/Antigravity/ZROZUMILOAI/backend/chats/analytics_views.py), [chats/log_views.py](file:///d:/Antigravity/ZROZUMILOAI/backend/chats/log_views.py), а також міграція БД і тести.
- Frontend: [AuthContext.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/context/AuthContext.jsx), [App.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/App.jsx), [AdminLayout.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/AdminLayout.jsx), [Layout.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/Layout.jsx), [WorkspacesPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/WorkspacesPage.jsx), [useWorkspacesAdmin.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/workspaces/useWorkspacesAdmin.js), [WorkspaceModal.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/workspaces/WorkspaceModal.jsx), [WorkspaceChatsPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/WorkspaceChatsPage.jsx), [WorkspaceChatsTable.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/chats/WorkspaceChatsTable.jsx), та RTL/unit тести.

---

## 1. Мета, вимоги та обраний підхід

Додати у **ZROZUMILOAI** роль **викладача / куратора**, прив'язану до конкретних workspace через M2M-зв'язок `Workspace.curators`, щоб адміністратор міг делегувати керування контентом, промптом, базою знань і моніторингом діалогів окремого курсу або напрямку без надання повних адміністраторських прав.

### Обрана модель прав (Підхід A)
1. **Область дії (Per-workspace M2M):**
   - Куратор визначається фактом призначення хоча б в одному `Workspace.curators`.
   - Куратор бачить і може змінювати **лише призначені йому workspace** (`user.curated_workspaces`).
   - Один користувач може одночасно бути студентом (`users`) в одному workspace і куратором (`curators`) в іншому.
2. **Дозволені дії куратора в межах його `curated_workspaces`:**
   - перегляд списку та деталей своїх workspace;
   - редагування контенту та поведінки асистента: `system_prompt`, `temperature`, `embed_greeting`, `embed_faq_questions`;
   - керування RAG-документами: перегляд списку, завантаження, видалення, повторна індексація (`retry`), статистика RAG і масовий `reindex`;
   - аналітика workspace: перегляд KPI та `knowledge_gaps`, експорт аналітики в CSV, позначка gap як вирішеного (`resolve`);
   - моніторинг чатів (`Chats Info`): перегляд, фільтрація, пагінація, AI-аналіз таблиці, експорт логів та оновлення `feedback` / `needs_handoff` / `is_resolved` для записів своїх workspace;
   - доступ до веб-чату в призначених `curated_workspaces` (щоб тестувати налаштування асистента без окремого дублювання себе в `users`).
3. **Суворо заборонені дії для куратора (Admin-only Non-Goals):**
   - створення та видалення workspace (`POST /api/workspaces/`, `DELETE /api/workspaces/<id>/`);
   - зміна `name`, `model_names`, `llm_provider`, `search_source`, `meilisearch_*`, `users`, `curators`, `telegram_bots`, керування `widget_tokens`;
   - видалення або масове очищення записів `Chats Info` (`DELETE /api/chats/logs/<id>/`, `DELETE /api/chats/logs/clear/`);
   - доступ до системних розділів і API: огляд системи / health details, керування користувачами (`/admin/users`), моделями (`/admin/models`), Телеграм-ботами (`/admin/telegram-bots`), резервними копіями (`/admin/backups`).

---

## 2. Backend архітектура

### 2.1. Модель даних і міграція ([workspaces/models.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/models.py))
Додати у `Workspace` поле:
```python
curators = models.ManyToManyField(
    settings.AUTH_USER_MODEL,
    related_name='curated_workspaces',
    blank=True,
)
```
Створити одну Django-міграцію в `workspaces/migrations/` без змін у `accounts` або `Workspace.users`.

### 2.2. Централізовані пермішени та scope ([workspaces/permissions.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/permissions.py))
Створити окремий модуль із чіткими чистими функціями та DRF-пермішенами:
- `is_admin(user)` -> `bool(user and user.is_authenticated and (user.is_staff or user.is_superuser))`
- `is_curator(user)` -> `bool(user and user.is_authenticated and user.curated_workspaces.exists())`
- `can_manage_workspace(user, workspace)` -> `True` якщо `is_admin(user)` або `workspace.curators.filter(pk=user.pk).exists()`.
- `get_manageable_workspaces(user)` -> для адміна `Workspace.objects.all()`, для автентифікованого користувача `user.curated_workspaces.all()`, інакше `Workspace.objects.none()`.
- `get_manageable_workspace_or_404(user, workspace_id)` -> отримує `Workspace` за `pk` (інакше `NotFound('Workspace не знайдено')`) і перевіряє `can_manage_workspace(user, workspace)` (інакше `PermissionDenied('Немає доступу до цього workspace')`).
- DRF-класи:
  - `IsAdminOrCurator(BasePermission)`: `has_permission` перевіряє `is_admin(request.user) or is_curator(request.user)`.
  - `IsAdminOrWorkspaceCurator(IsAdminOrCurator)`: окрім `has_permission`, реалізує `has_object_permission(self, request, view, obj)` через `can_manage_workspace(request.user, obj)`.

### 2.3. Доступ до веб-чату для куратора ([workspaces/services.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/services.py))
Оновити функції чату, щоб не-staff куратор мав доступ до своїх `curated_workspaces` без необхідності окремо додавати його в `users`:
- `get_user_workspaces(user)`: для не-staff повертає `Workspace.objects.filter(Q(users=user) | Q(curators=user)).distinct()`.
- `get_workspace_for_user(user, workspace_id)`: дозволяє доступ, якщо `workspace.users.filter(pk=user.pk).exists() or workspace.curators.filter(pk=user.pk).exists()`.
- `get_allowed_model_names(user)` та `resolve_workspace_for_chat(user, model_name, workspace_id=None)`: об'єднують моделі / workspace з `get_user_workspaces(user)` замість самого лише `user.workspaces.all()`.

### 2.4. Профіль користувача ([accounts/serializers.py](file:///d:/Antigravity/ZROZUMILOAI/backend/accounts/serializers.py))
У `UserSerializer` додати read-only поле `is_curator = serializers.SerializerMethodField()`:
```python
def get_is_curator(self, obj):
    return obj.curated_workspaces.exists()
```
Поле автоматично з'явиться у `/api/auth/me/`, `/api/auth/login/` та `/api/auth/users/`, дозволяючи фронтенду визначати роль без зайвих запитів.

### 2.5. Серіалізатори та API `Workspaces` ([workspaces/serializers.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/serializers.py), [workspaces/views.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/views.py))
- **`WorkspaceSerializer` (адмін):**
  - Додати `curators = WorkspaceUserSerializer(many=True, read_only=True)` і `curator_ids = serializers.PrimaryKeyRelatedField(many=True, queryset=User.objects.all(), source='curators', write_only=True, required=False)` у `Meta.fields`.
- **`CuratorWorkspaceSerializer` (куратор):**
  - `Meta.fields = ('id', 'name', 'system_prompt', 'temperature', 'model_names', 'llm_provider', 'embed_greeting', 'embed_faq_questions', 'updated_at')`.
  - `Meta.read_only_fields = ('id', 'name', 'model_names', 'llm_provider', 'updated_at')`.
  - Використовує ті самі обмеження (`temperature` `0.0..2.0`) і спільну валідацію `embed_greeting` та `embed_faq_questions` (`normalize_faq_questions`) через спільні методи/міксин у `workspaces/serializers.py` без дублювання коду.
  - Не повертає секретні чи admin-only поля (`meilisearch_api_key`, `users`, `curators`, `telegram_bots`).
- **`WorkspaceListCreateView`:**
  - `GET`: доступ для `IsAdminOrCurator`, queryset формується через `get_manageable_workspaces(request.user)` (`WorkspaceSerializer` для адміна, `CuratorWorkspaceSerializer` для куратора).
  - `POST`: суворо `IsAdminUser` (`403 Forbidden` для куратора).
- **`WorkspaceDetailView`:**
  - `GET` / `PATCH` / `PUT`: доступ для `IsAdminOrWorkspaceCurator`, перевірка об'єкта через `has_object_permission` (`404` якщо workspace не існує, `403` якщо існує, але не призначений куратору). Серіалізатор — `WorkspaceSerializer` для адміна, `CuratorWorkspaceSerializer` для куратора (спроби куратора передати `name`, `model_names`, `user_ids`, `curator_ids` чи `meilisearch_*` ігноруються як read-only / неоголошені поля).
  - `DELETE`: суворо `IsAdminUser` (`403 Forbidden` для куратора).
  - У `WorkspaceListCreateView` та `WorkspaceDetailView` оновити `.prefetch_related('users', 'curators', 'telegram_bots')`.

### 2.6. RAG-документи ([workspaces/document_views.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/document_views.py))
Для `WorkspaceDocumentListCreateView`, `WorkspaceDocumentDeleteView`, `WorkspaceDocumentRetryView` і `WorkspaceRagStatsView`:
- замінити `IsAdminUser` на `IsAdminOrCurator`;
- на початку обробки запиту у всіх чотирьох view викликати `get_manageable_workspace_or_404(request.user, workspace_id)` (неіснуючий workspace дає `404`, чужий workspace — `403`, неіснуючий документ у курованому workspace — `404`).

### 2.7. Аналітика workspace ([chats/analytics_views.py](file:///d:/Antigravity/ZROZUMILOAI/backend/chats/analytics_views.py))
Поточна перевірка `workspace.users.filter(pk=request.user.pk).exists()` відкривала аналітику, CSV-експорт та resolve знань усім студентам workspace. Замінити її у `WorkspaceAnalyticsView`, `WorkspaceAnalyticsExportView` і `WorkspaceKnowledgeGapResolveView` на `can_manage_workspace(request.user, workspace)`:
- адмін (`is_staff` / `is_superuser`) і призначений `workspace.curators` отримують доступ;
- звичайний студент (тільки у `workspace.users`) і куратор іншого workspace отримують `403 Forbidden`.
- оновити існуючі тести в `backend/chats/tests/test_analytics.py` і `test_analytics_export.py`, замінивши призначення тестових викладачів з `workspace.users` на `workspace.curators`, і додати регресійні перевірки `403` для звичайних `users`.

### 2.8. Логи чатів `Chats Info` ([chats/log_views.py](file:///d:/Antigravity/ZROZUMILOAI/backend/chats/log_views.py))
- У `filtered_chat_logs(params, user=None)`: якщо `user is not None` і `not is_admin(user)`, додатково звузити вибірку `.filter(workspace__in=get_manageable_workspaces(user))`. Якщо не-адмін передає `?workspace_id=<чужий_id>`, перетин вибірок безпечно поверне порожній список.
- **`WorkspaceChatLogListView` (`GET`):** `permission_classes = (IsAdminOrCurator,)`, викликає `filtered_chat_logs(request.query_params, user=request.user)`.
- **`WorkspaceChatLogAnalysisView` (`POST`):** `permission_classes = (IsAdminOrCurator,)`, викликає `filtered_chat_logs(request.data, user=request.user)`.
- **`WorkspaceChatLogExportView` (`GET`):** `permission_classes = (IsAdminOrCurator,)`, використовує `filtered_chat_logs(request.query_params, user=request.user).order_by('-created_at')` (раніше брала `WorkspaceChatLog.objects.all()`, тож тепер і адмін зможе експортувати з фільтрами або все, а куратор — суворо лише свої `curated_workspaces`).
- **`WorkspaceChatLogDetailView`:**
  - `PATCH`: `IsAdminOrCurator` + перевірка `log.workspace is not None and can_manage_workspace(request.user, log.workspace)` (інакше `403 Forbidden`, включно з логами без workspace).
  - `DELETE`: залишається суворо `IsAdminUser` (`403 Forbidden` для куратора).
- **`WorkspaceChatLogClearView` (`DELETE`):** залишається суворо `IsAdminUser`.

---

## 3. Frontend архітектура

### 3.1. Контекст автентифікації та маршрутизація ([AuthContext.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/context/AuthContext.jsx), [App.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/App.jsx))
- `AuthContext` експортує `isCurator: Boolean(user?.is_curator)` і `canManageWorkspaces: Boolean(user?.is_staff || user?.is_curator)`.
- У `App.jsx`:
  - додати обгортку `CuratorOrAdminRoute` (перевіряє `canManageWorkspaces`, інакше `<Navigate to="/" replace />`);
  - `/admin` обгорнуто у `CuratorOrAdminRoute`;
  - індексний маршрут `/admin` веде адміна на `/admin/dashboard`, а куратора — на `/admin/workspaces`;
  - маршрути `dashboard`, `telegram-bots`, `models`, `users`, `backups` захищені оновленим `AdminRoute` (допускає адміна; куратора з `canManageWorkspaces` перенаправляє на `/admin/workspaces`, звичайного користувача — на `/`);
  - `workspaces` і `chats` доступні обом (`isAdmin` і `isCurator`).

### 3.2. Навігація ([AdminLayout.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/AdminLayout.jsx), [Layout.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/Layout.jsx))
- **`Layout.jsx`:** у футері сайдбара показувати навігаційне посилання для `canManageWorkspaces`:
  - для адміна: **«Адміністрування»** (`/admin`);
  - для куратора: **«Кабінет куратора»** (`/admin/workspaces`).
- **`AdminLayout.jsx`:**
  - якщо `isAdmin`: заголовок **«Адміністрування»** та всі 7 посилань (`Огляд`, `Workspaces`, `Телеграм-бот`, `Chats Info`, `Моделі`, `Користувачі`, `Backup`);
  - якщо `!isAdmin` (куратор): заголовок **«Кабінет куратора»** та лише 2 посилання: `Workspaces` (`/admin/workspaces`) і `Chats Info` (`/admin/chats`).

### 3.3. Керування Workspaces ([useWorkspacesAdmin.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/workspaces/useWorkspacesAdmin.js), [WorkspacesPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/WorkspacesPage.jsx), [WorkspaceModal.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/workspaces/WorkspaceModal.jsx))
- В [AuthContext.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/context/AuthContext.jsx) додати безпечний `useOptionalAuth()` (повертає `null` поза `AuthProvider`, аналогічно до `useOptionalWorkspaces`). `WorkspacesPage` і `WorkspaceChatsPage` використовують `useOptionalAuth()?.isAdmin ?? true`, щоб ізольовані тести без `AuthProvider` не ламалися. `WorkspacesPage` передає `isAdmin` у `useWorkspacesAdmin({ isAdmin, ... })` та `WorkspaceModal`.
- **Режим адміністратора (`isAdmin === true`):**
  - у `emptyForm` і `openEditForm` додається `curator_ids`, з'являється хелпер `toggleCuratorId`;
  - у `WorkspaceModal` додається список чекбоксів **«Куратори (викладачі)»**;
  - у таблиці `WorkspacesPage` додається колонка **«Куратори»** (імена призначених кураторів або `—`).
- **Режим куратора (`isAdmin === false`):**
  - `loadData()` запитує **тільки** `api.getWorkspaces()` (не викликає admin-only `api.getUsers()`, `api.getModels()`, `api.getTelegramBots()`);
  - `openEditForm()` завантажує **тільки** `loadDocuments(workspace.id)` (не викликає `loadWidgetTokens()`);
  - `handleSave()` при редагуванні куратором відправляє в `api.updateWorkspace(id, payload)` лише `{ system_prompt, temperature, embed_greeting, embed_faq_questions }` і не дозволяє `create` чи `delete`;
  - у `WorkspacesPage` приховані кнопка **«Створити workspace»**, колонки «Користувачі»/«Куратори»/«Телеграм-боти» (залишаються «Назва», «Температура», «Модель», «Оновлено», «Дії») та кнопка **«Видалити»** у рядку;
  - у `WorkspaceModal` поле назви (`#workspace_name`) відображається з `readOnly` та `disabled`, поля `Системний промпт`, `Привітання чату / віджета (опційно)`, `Швидкі питання FAQ (чат, Telegram, віджет — по одному на рядок)` та `Температура` — редаговані; адмін-блоки (`Користувачі`, `Куратори`, `Модель`, `Телеграм-боти`, `MeilisearchSection`, `WidgetTokensSection`) приховані; `DocumentsRagSection` і `AnalyticsSection` залишаються доступними.

### 3.4. Chats Info ([WorkspaceChatsPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/WorkspaceChatsPage.jsx), [WorkspaceChatsTable.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/chats/WorkspaceChatsTable.jsx))
- `WorkspaceChatsPage` читає `isAdmin` через `useOptionalAuth()?.isAdmin ?? true`.
- Для куратора (`!isAdmin`):
  - у шапці прихована кнопка **«Очистити все»**;
  - у таблицю `WorkspaceChatsTable` передається `onDelete={isAdmin ? handleDelete : undefined}`, завдяки чому колонка видалення і кнопка **«Видалити»** у рядках таблиці приховані;
  - селектор фільтра workspace містить тільки куровані workspace (приходить із `GET /api/workspaces/`); фільтрація, пагінація, AI-аналіз таблиці та експорт працюють без змін у межах цих workspace.

---

## 4. Стратегія тестування

- **Backend (Django `TestCase` / `APITestCase`):**
  1. Пермішени `Workspaces`: матриця ролей (`admin`, `curator` свого workspace, `curator` чужого workspace, студент із `users`, анонім) на `GET / POST / PATCH / DELETE` для `/api/workspaces/` та `/api/workspaces/<id>/`, включно з перевіркою незмінності заборонених полів і приховування `meilisearch_api_key_set` для куратора.
  2. `accounts`: перевірка `is_curator` (`true`/`false`) у відповіді `/api/auth/me/`.
  3. Чат-доступ: куратор бачить курований workspace у `GET /api/workspaces/my/` і може створювати чат без додавання в `users`.
  4. RAG-документи: куратор керує документами/stats/retry свого workspace (`200`/`201`) і отримує `403` на чужий workspace; студент отримує `403`.
  5. Аналітика: оновлення тестів у `test_analytics.py` і `test_analytics_export.py` під `curators` + перевірка `403` для звичайних `users`.
  6. `Chats Info`: куратор бачить/фільтрує/експортує/аналізує/оновлює (`PATCH`) логи лише своїх workspace, отримує `403` при `PATCH` чужого лога або спробі `DELETE`/`clear`, та не бачить чужі логи при підміні `?workspace_id=`.
- **Frontend (Vitest + React Testing Library):**
  1. `AuthContext` (`isCurator`, `canManageWorkspaces`), `AdminLayout` (режим куратора показує «Кабінет куратора» і 2 вкладки), `Layout` (посилання в футері), маршрути в `App` (редирект куратора з `/admin/users` на `/admin/workspaces`).
  2. `useWorkspacesAdmin` / `WorkspacesPage` / `WorkspaceModal`:
     - адмін: створення/редагування з `curator_ids` і відображенням колонки кураторів;
     - куратор: не викликає `getUsers`/`getModels`/`getTelegramBots`/`getWidgetTokens`, приховує створення/видалення/admin-секції, надсилає лише дозволені поля при `PATCH`, показує `DocumentsRagSection` і `AnalyticsSection`.
  3. `WorkspaceChatsPage` / `WorkspaceChatsTable`: приховування «Очистити все» та кнопки видалення рядка для куратора.
