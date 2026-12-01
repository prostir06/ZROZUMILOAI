# Handoff Badge & Resolution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Додати легкий бекенд-ендпоінт підрахунку нерозглянутих `handoff`, підтримку `is_resolved` у `PATCH /api/chats/logs/<id>/`, живий `HandoffContext` із 30-секундним polling, UI-бейджі у `Layout` / `AdminLayout` та фільтр + кнопку «Вирішити» у `Chats Info`.

**Architecture:** Backend додає `GET /api/chats/logs/handoff-count/` (`IsAdminOrCurator`) і опціональний `allow_resolved=True` у `apply_feedback_fields` / `save_log_feedback` лише для `WorkspaceChatLogDetailView.patch`. Frontend додає `HandoffContext` (з `useOptionalHandoff()` для повної сумісності тестів), рендерить `.nav-badge--danger` на кнопці кабінету та вкладці `Chats Info`, і дає куратору/адміну змогу позначати handoff вирішеними прямо в таблиці.

**Tech Stack:** Django REST Framework, React 18, CSS custom properties, Vitest + React Testing Library.

## Global Constraints

- **0 міграцій БД**, **0 нових пакетів**.
- Дотримуватися PEP 8 (`ruff check --no-cache .` = 0 помилок), ESLint (`eslint src --max-warnings=0` = 0 попереджень), HTML5/CSS3.
- PowerShell-команди на Windows:
  - Backend: `Set-Location backend; d:\Antigravity\ZROZUMILOAI\backend\.venv\Scripts\ruff.exe check --no-cache .; d:\Antigravity\ZROZUMILOAI\backend\.venv\Scripts\python.exe manage.py test chats`
  - Frontend: `Set-Location frontend; npx vitest run ...; npm run lint; npm test; npm run build`

---

### Task 1: Backend `handoff-count` Endpoint & `is_resolved` Support

**Files:**
- Modify: `backend/chats/feedback.py`
- Modify: `backend/chats/log_views.py`
- Modify: `backend/chats/urls.py`
- Modify: `backend/chats/tests/test_log_views.py`

**Interfaces:**
- `GET /api/chats/logs/handoff-count/` (`IsAdminOrCurator`) -> `200 {"count": int}`
- `PATCH /api/chats/logs/<log_id>/` (`IsAdminOrCurator` + `can_manage_workspace`) -> accepts `is_resolved` (boolean / `'true'`/`'false'` / `1`/`0`), sets/clears `resolved_at`, returns serialized `WorkspaceChatLog`.

- [ ] **Step 1: Write failing backend tests in `backend/chats/tests/test_log_views.py`**
  - Test `GET /api/chats/logs/handoff-count/`:
    - admin sees total unresolved handoffs across all workspaces (excluding `is_resolved=True` and `needs_handoff=False`);
    - curator sees only unresolved handoffs for workspaces where they are a curator;
    - regular student gets `403 Forbidden`.
  - Test `PATCH /api/chats/logs/<id>/`:
    - admin and curator can set `is_resolved: true` (verifying `is_resolved=True` and `resolved_at` is non-null) and revert `is_resolved: false` (`resolved_at` is `None`);
    - invalid `is_resolved: 'maybe'` returns `400`;
    - `POST /api/chats/logs/<id>/feedback/` with `is_resolved: true` does NOT change `is_resolved`.

- [ ] **Step 2: Run targeted Django tests to verify failure**
  - `Set-Location backend; d:\Antigravity\ZROZUMILOAI\backend\.venv\Scripts\python.exe manage.py test chats.tests.test_log_views`

- [ ] **Step 3: Implement backend changes**
  - In `backend/chats/feedback.py`:
    - Extract `_parse_bool_field(raw, field_name)` returning `(bool_value, error_response)`.
    - Update `apply_feedback_fields(log, data, *, allow_resolved=False)` to handle `is_resolved` when `allow_resolved=True` (`log.is_resolved = parsed`, `log.resolved_at = timezone.now() if parsed else None`).
    - Update `save_log_feedback(log, *, include_resolved=False)` to include `'is_resolved', 'resolved_at'` in `update_fields` when `include_resolved=True`.
  - In `backend/chats/log_views.py`:
    - Add `WorkspaceChatLogHandoffCountView(APIView)` with `permission_classes = (IsAdminOrCurator,)` returning `Response({'count': count})` via `filtered_chat_logs({'needs_handoff': True, 'is_resolved': False}, user=request.user).count()` wrapped in `try/except`.
    - Pass `allow_resolved=True` and `include_resolved=True` in `WorkspaceChatLogDetailView.patch`.
  - In `backend/chats/urls.py`:
    - Register `path('logs/handoff-count/', WorkspaceChatLogHandoffCountView.as_view(), name='workspace_chat_logs_handoff_count')` before `logs/<int:log_id>/`.

- [ ] **Step 4: Run `ruff` and Django `chats` tests**
  - `Set-Location backend; d:\Antigravity\ZROZUMILOAI\backend\.venv\Scripts\ruff.exe check --no-cache .; d:\Antigravity\ZROZUMILOAI\backend\.venv\Scripts\python.exe manage.py test chats`

- [ ] **Step 5: Commit Task 1**
  - `git add backend/chats/feedback.py backend/chats/log_views.py backend/chats/urls.py backend/chats/tests/test_log_views.py`
  - `git commit -m "feat(chats): add handoff-count endpoint and is_resolved support on log PATCH"`

---

### Task 2: Frontend API Methods, `HandoffContext` & Navigation Badges

**Files:**
- Modify: `frontend/src/api/chats.js`
- Create: `frontend/src/context/HandoffContext.jsx`
- Create: `frontend/src/context/HandoffContext.rtl.test.jsx`
- Modify: `frontend/src/main.jsx`
- Modify: `frontend/src/components/Layout.jsx`
- Modify: `frontend/src/components/AdminLayout.jsx`
- Modify: `frontend/src/styles/layout.css`
- Modify: `frontend/src/components/CuratorNavigation.rtl.test.jsx`

**Interfaces:**
- `api.getUnresolvedHandoffCount() -> Promise<{ count: number }>`
- `api.updateWorkspaceChatLog(logId, payload) -> Promise<object>`
- `HandoffContext`: `HandoffProvider`, `useHandoff`, `useOptionalHandoff`, `HANDOFF_POLL_INTERVAL_MS`, `formatHandoffBadgeCount(count)`

- [ ] **Step 1: Write failing tests (`HandoffContext.rtl.test.jsx` and badge assertions in `CuratorNavigation.rtl.test.jsx`)**
  - `HandoffContext.rtl.test.jsx`:
    - fetches count for admin & curator, skips API calls for student;
    - polls every 30s when visible, skips ticks while `document.hidden === true`, refreshes immediately when tab becomes visible again;
    - formats `> 99` as `'99+'`;
    - logs `console.warn` on API failure without throwing or resetting existing count.
  - `CuratorNavigation.rtl.test.jsx`:
    - shows badge with count on «Кабінет куратора» / «Адміністрування» and «Chats Info» when `unresolvedCount > 0`, hides when `0`.

- [ ] **Step 2: Run targeted Vitest tests to verify failure**
  - `Set-Location frontend; npx vitest run src/context/HandoffContext.rtl.test.jsx src/components/CuratorNavigation.rtl.test.jsx`

- [ ] **Step 3: Implement `api/chats.js`, `HandoffContext.jsx`, `main.jsx`, `Layout.jsx`, `AdminLayout.jsx`, `layout.css`**
  - Update `appendChatLogFilterParams` & `getWorkspaceChatLogs` in `frontend/src/api/chats.js` to support `isResolved` / `is_resolved`, and add `getUnresolvedHandoffCount` and `updateWorkspaceChatLog`.
  - Create `frontend/src/context/HandoffContext.jsx` with `HandoffProvider`, `useHandoff`, `useOptionalHandoff`, `formatHandoffBadgeCount`.
  - Wrap `<App />` with `<HandoffProvider>` in `frontend/src/main.jsx`.
  - Render `.nav-badge.nav-badge--danger` in `Layout.jsx` (`.sidebar__admin-btn`) and `AdminLayout.jsx` (`/admin/chats`) when `unresolvedCount > 0`.
  - Style `.nav-badge`, `.nav-badge--danger`, and flex alignment on `.admin-shell__link` in `frontend/src/styles/layout.css`.

- [ ] **Step 4: Run targeted Vitest & ESLint**
  - `Set-Location frontend; npx vitest run src/context/HandoffContext.rtl.test.jsx src/components/CuratorNavigation.rtl.test.jsx src/components/Layout.rtl.test.jsx; npx eslint src/api/chats.js src/context/HandoffContext.jsx src/context/HandoffContext.rtl.test.jsx src/components/Layout.jsx src/components/AdminLayout.jsx src/components/CuratorNavigation.rtl.test.jsx src/main.jsx --max-warnings=0`

- [ ] **Step 5: Commit Task 2**
  - `git add frontend/src/api/chats.js frontend/src/context/HandoffContext.jsx frontend/src/context/HandoffContext.rtl.test.jsx frontend/src/main.jsx frontend/src/components/Layout.jsx frontend/src/components/AdminLayout.jsx frontend/src/styles/layout.css frontend/src/components/CuratorNavigation.rtl.test.jsx`
  - `git commit -m "feat(handoff): add HandoffContext polling and unresolved count badges in navigation"`

---

### Task 3: Actionable Resolution in `Chats Info`, Live Refresh & Full Verification

**Files:**
- Modify: `frontend/src/components/chats/WorkspaceChatsFilters.jsx`
- Modify: `frontend/src/components/chats/WorkspaceChatsTable.jsx`
- Modify: `frontend/src/pages/WorkspaceChatsPage.jsx`
- Modify: `frontend/src/pages/ChatPage.jsx`
- Modify: `frontend/src/styles/layout.css` (or `chat.css` / `tables.css` for `.handoff-cell` / status pill)
- Modify: `frontend/src/pages/WorkspaceChatsPage.rtl.test.jsx`

- [ ] **Step 1: Write failing RTL tests in `WorkspaceChatsPage.rtl.test.jsx`**
  - Verify `Нерозглянуті handoff` option in `#filter_handoff` sends `{ needsHandoff: true, isResolved: false }`.
  - Verify clicking `Вирішити` on an unresolved handoff row calls `api.updateWorkspaceChatLog(log.id, { is_resolved: true })`, updates UI to `Вирішено ✓` / `Повернути`, and triggers `refreshHandoffCount()`.
  - Verify curator (non-admin) also sees `Вирішити` button on handoff rows even though `Видалити` is hidden.

- [ ] **Step 2: Run targeted Vitest to verify failure**
  - `Set-Location frontend; npx vitest run src/pages/WorkspaceChatsPage.rtl.test.jsx`

- [ ] **Step 3: Implement `WorkspaceChatsFilters`, `WorkspaceChatsTable`, `WorkspaceChatsPage`, `ChatPage` updates**
  - Add `<option value="unresolved">Нерозглянуті handoff</option>` in `WorkspaceChatsFilters.jsx`.
  - In `WorkspaceChatsPage.jsx`:
    - Handle `activeHandoff === 'unresolved'` in `loadLogs`, `loadAnalysis`, and `exportFilters`.
    - Add `resolvingId` state and `handleToggleResolved(log)` calling `api.updateWorkspaceChatLog(log.id, { is_resolved: !log.is_resolved })`, updating `logs` (or removing from list if filter is `'unresolved'` and newly resolved), and calling `refreshHandoffCount()`.
    - Call `refreshHandoffCount()` after `handleDelete` and `handleClear`.
  - In `WorkspaceChatsTable.jsx`:
    - Render status (`Очікує` / `Вирішено ✓`) and `Вирішити` / `Повернути` button for `log.needs_handoff` rows (with `disabled={resolvingId === log.id}`).
  - In `ChatPage.jsx`:
    - Use `useOptionalHandoff()` and call `refreshHandoffCount()` after `handleRequestHandoff` succeeds.

- [ ] **Step 4: Run full verification (Backend + Frontend)**
  - Backend: `Set-Location backend; d:\Antigravity\ZROZUMILOAI\backend\.venv\Scripts\ruff.exe check --no-cache .; d:\Antigravity\ZROZUMILOAI\backend\.venv\Scripts\python.exe manage.py test workspaces chats accounts`
  - Frontend: `Set-Location frontend; npm run lint; npm test; npm run build`

- [ ] **Step 5: Commit Task 3**
  - `git add frontend/src/components/chats/WorkspaceChatsFilters.jsx frontend/src/components/chats/WorkspaceChatsTable.jsx frontend/src/pages/WorkspaceChatsPage.jsx frontend/src/pages/ChatPage.jsx frontend/src/styles/layout.css frontend/src/pages/WorkspaceChatsPage.rtl.test.jsx`
  - `git commit -m "feat(handoff): add unresolved filter and resolve workflow in Chats Info"`
