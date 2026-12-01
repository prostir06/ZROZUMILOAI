# Дизайн живого бейджа та опрацювання handoff-звернень

**Date:** 2026-12-01
**Status:** Approved for Implementation Planning
**Scope:**
- Backend (`0` міграцій БД): [feedback.py](file:///d:/Antigravity/ZROZUMILOAI/backend/chats/feedback.py), [log_views.py](file:///d:/Antigravity/ZROZUMILOAI/backend/chats/log_views.py), [urls.py](file:///d:/Antigravity/ZROZUMILOAI/backend/chats/urls.py)
- Frontend: [chats.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/api/chats.js), `frontend/src/context/HandoffContext.jsx`, [main.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/main.jsx), [Layout.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/Layout.jsx), [AdminLayout.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/AdminLayout.jsx), [WorkspaceChatsFilters.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/chats/WorkspaceChatsFilters.jsx), [WorkspaceChatsTable.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/chats/WorkspaceChatsTable.jsx), [WorkspaceChatsPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/WorkspaceChatsPage.jsx), [ChatPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ChatPage.jsx), [layout.css](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/styles/layout.css)
- Tests: [test_log_views.py](file:///d:/Antigravity/ZROZUMILOAI/backend/chats/tests/test_log_views.py), `frontend/src/context/HandoffContext.rtl.test.jsx`, [CuratorNavigation.rtl.test.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/CuratorNavigation.rtl.test.jsx), [WorkspaceChatsPage.rtl.test.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/WorkspaceChatsPage.rtl.test.jsx)

---

## 1. Мета, вимоги та межі рішення

Надати адміністраторам і кураторам миттєву видимість нерозглянутих запитів **«Покликати людину» (`handoff`)** та зручний цикл їхнього опрацювання безпосередньо в `Chats Info`.

### Ключові рішення
1. **Нульові міграції БД:** модель `WorkspaceChatLog` уже містить поля `needs_handoff`, `is_resolved` і `resolved_at`, а `filtered_chat_logs` уже підтримує фільтрацію за `needs_handoff` та `is_resolved` і скоупінг для кураторів.
2. **Легкий `COUNT`-ендпоінт:** `GET /api/chats/logs/handoff-count/` повертає `{"count": N}` одним SQL `COUNT(*)` без серіалізації рядків.
3. **Розмежування прав на `is_resolved`:** лише `PATCH /api/chats/logs/<log_id>/` (`IsAdminOrCurator` + `can_manage_workspace`) приймає `is_resolved`; студентські/віджетні `/feedback/` ендпоінти не можуть змінювати `is_resolved`.
4. **Межі (Non-Goals / YAGNI):**
   - Без Telegram-сповіщень і без WebSocket/SSE для бейджа (використовуємо легкий 30-секундний polling із паузою у фоновій вкладці + миттєве оновлення після дій у UI).

---

## 2. Backend API

### 2.1. `GET /api/chats/logs/handoff-count/`
- **View:** `WorkspaceChatLogHandoffCountView(APIView)` у [log_views.py](file:///d:/Antigravity/ZROZUMILOAI/backend/chats/log_views.py), маршрут `path('logs/handoff-count/', ...)` у [urls.py](file:///d:/Antigravity/ZROZUMILOAI/backend/chats/urls.py) (перед `logs/<int:log_id>/`).
- **Доступ:** `permission_classes = (IsAdminOrCurator,)` (студенти отримують `403 Forbidden`, неавторизовані — `401`).
- **Логіка:**
  - Викликає `filtered_chat_logs({'needs_handoff': True, 'is_resolved': False}, user=request.user).count()`.
  - Для адміна рахує по всіх workspace, для куратора — лише по `get_manageable_workspaces(request.user)`.
  - Повертає `Response({'count': count})`.
  - Помилки БД перехоплюються (`except DatabaseError` / `except Exception`), логуються через `logger.exception` і повертають `500` з `{'error': 'Не вдалося отримати кількість handoff-звернень'}`.

### 2.2. Підтримка `is_resolved` у `PATCH /api/chats/logs/<log_id>/`
- У [feedback.py](file:///d:/Antigravity/ZROZUMILOAI/backend/chats/feedback.py):
  - Додати спільний парсер булевих полів `_parse_bool_field(raw, field_name)` (щоб не дублювати перевірку `needs_handoff` і `is_resolved`).
  - Розширити `apply_feedback_fields(log, data, *, allow_resolved=False)`:
    - Якщо `allow_resolved=True` і `'is_resolved' in data`, валідувати значення через `_parse_bool_field`, встановити `log.is_resolved = parsed`, а `log.resolved_at = timezone.now() if parsed else None`.
  - У `save_log_feedback(log, *, include_resolved=False)`:
    - Якщо `include_resolved=True`, зберігати `update_fields=['feedback', 'needs_handoff', 'is_resolved', 'resolved_at']`; інакше `['feedback', 'needs_handoff']`.
- У `WorkspaceChatLogDetailView.patch`: передавати `allow_resolved=True` і `include_resolved=True`.
- У `WorkspaceChatLogFeedbackView` і `WidgetFeedbackView`: викликати без `allow_resolved` (за замовчуванням `False`), гарантуючи, що студенти й віджети не можуть закривати handoff.

---

## 3. Frontend API та `HandoffContext`

### 3.1. [chats.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/api/chats.js)
- У `appendChatLogFilterParams` додати підтримку `isResolved` / `is_resolved` (`true` -> `'true'`, `false` -> `'false'`).
- У `getWorkspaceChatLogs` прокидати `isResolved` / `is_resolved`.
- Додати методи:
  - `getUnresolvedHandoffCount()`: `GET /chats/logs/handoff-count/` → повертає `{ count }` (число `Number(data?.count) || 0`).
  - `updateWorkspaceChatLog(logId, payload)`: `PATCH /chats/logs/${logId}/` з JSON-тілом → повертає оновлений об'єкт логу.

### 3.2. `frontend/src/context/HandoffContext.jsx`
- Експортує `HandoffProvider`, `useHandoff`, `useOptionalHandoff`, `HANDOFF_POLL_INTERVAL_MS = 30000`, `formatHandoffBadgeCount(count)` (`count > 99 ? '99+' : String(count)`).
- Підключається у [main.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/main.jsx) всередині `<AuthProvider>`.
- Поведінка:
  - Якщо `!isAuthenticated || !canManageWorkspaces`, `unresolvedCount = 0`, жодного запиту чи таймера не запускається.
  - Коли `isAuthenticated && canManageWorkspaces`:
    - Одразу викликає `refreshHandoffCount()`.
    - Запускає `setInterval` кожні `30 000 мс` — пропускає тік, якщо `typeof document !== 'undefined' && document.hidden`.
    - Слухає `visibilitychange` на `document`: коли вкладка знову стає видимою (`!document.hidden`), викликає `refreshHandoffCount()`.
    - Помилки мережі логуються через `console.warn` без скидання попереднього коректного значення й без unhandled rejections.
  - `useOptionalHandoff()` повертає `{ unresolvedCount: 0, refreshHandoffCount: () => Promise.resolve() }`, якщо компонент рендериться поза `HandoffProvider` (повна сумісність з існуючими тестами).

---

## 4. UI-бейджі та керування handoff у `Chats Info`

### 4.1. Бейджі у [Layout.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/Layout.jsx) та [AdminLayout.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/AdminLayout.jsx)
- У `Layout.jsx`: всередині `.sidebar__admin-btn` при `unresolvedCount > 0` рендерити:
  ```jsx
  <span
    className="nav-badge nav-badge--danger"
    aria-label={`Нерозглянутих handoff: ${unresolvedCount}`}
  >
    {formatHandoffBadgeCount(unresolvedCount)}
  </span>
  ```
- У `AdminLayout.jsx`: у пункті `Chats Info` (`link.to === '/admin/chats'`) при `unresolvedCount > 0` рендерити той самий `.nav-badge.nav-badge--danger`.
- У [layout.css](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/styles/layout.css):
  - `.admin-shell__link` зробити `display: flex; align-items: center; justify-content: space-between; gap: 0.5rem;`
  - `.nav-badge` (компактний pill із `margin-left: auto`, `min-width: 1.25rem`, `height: 1.25rem`, `border-radius: 999px`, `font-size: 0.7rem`, `font-weight: 700`) та `.nav-badge--danger` (`background: var(--color-danger); color: #ffffff;`), сумісний із Light, Dark і OLED темами.

### 4.2. Фільтр і кнопка «Вирішити» у `Chats Info`
- **[WorkspaceChatsFilters.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/chats/WorkspaceChatsFilters.jsx):**
  - У `<select id="filter_handoff">` додати `<option value="unresolved">Нерозглянуті handoff</option>`.
- **[WorkspaceChatsPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/WorkspaceChatsPage.jsx):**
  - Коли `activeHandoff === 'unresolved'`, передавати `params.needsHandoff = true; params.isResolved = false;`.
  - Додати `handleToggleResolved(log)` (доступно і куратору, і адміну): викликає `api.updateWorkspaceChatLog(log.id, { is_resolved: !log.is_resolved })`, оновлює відповідний елемент у `logs` (або прибирає рядок і зменшує `total`, якщо активний фільтр `'unresolved'` і запис щойно став вирішеним), і викликає `refreshHandoffCount()`.
  - Також викликати `refreshHandoffCount()` у `handleDelete` і `handleClear` (а також у [ChatPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ChatPage.jsx) після `handleRequestHandoff`).
- **[WorkspaceChatsTable.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/chats/WorkspaceChatsTable.jsx):**
  - Для рядків із `log.needs_handoff === true`:
    - У колонці **Handoff** показувати статус (`Очікує` або `Вирішено ✓`) та компактну кнопку `Вирішити` / `Повернути` (`onToggleResolved`, `disabled` під час збереження конкретного `resolvingId`).
    - Для `needs_handoff === false` залишати `—`.

---

## 5. План тестування

1. **Backend (`backend/chats/tests/test_log_views.py`):**
   - `GET /api/chats/logs/handoff-count/`: `admin` бачить усі нерозглянуті handoff (ігнорує вирішені та `needs_handoff=False`); `curator` бачить лише нерозглянуті handoff своїх керованих workspace; `student` отримує `403`.
   - `PATCH /api/chats/logs/<id>/`: `admin` і `curator` можуть виставляти `is_resolved=true` (`resolved_at` заповнюється) і `false` (`resolved_at` скидається в `None`); невалідне `is_resolved` повертає `400`; `POST /api/chats/logs/<id>/feedback/` ігнорує `is_resolved`.
2. **Frontend:**
   - `frontend/src/context/HandoffContext.rtl.test.jsx`: завантаження для адміна/куратора, відсутність запиту для студента, polling з паузою при `document.hidden`, оновлення на `visibilitychange`, формат `99+`.
   - `CuratorNavigation.rtl.test.jsx`: відображення бейджа на «Кабінет куратора» / «Адміністрування» та «Chats Info» при `unresolvedCount > 0` і приховування при `0`.
   - `WorkspaceChatsPage.rtl.test.jsx`: фільтр `Нерозглянуті handoff` (`needs_handoff=true&is_resolved=false`), натискання `Вирішити` → `PATCH { is_resolved: true }` і виклик `refreshHandoffCount()`.
3. Повні перевірки: `ruff check --no-cache .`, Django `manage.py test workspaces chats accounts`, `npm run lint`, `npm test`, `npm run build`.
