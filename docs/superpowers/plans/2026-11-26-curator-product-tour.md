# Curator Product Tour Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Додати окремий 7-кроковий сценарій інтерактивного гіда (`CURATOR_TOUR_STEPS`) для ролі куратора з незалежним ключем проходження у `localStorage` (`_curator_`), якорем `data-tour="sidebar-admin-btn"` у `Layout.jsx` та повним покриттям тестами без змін на backend.

**Architecture:** `tourSteps.js` розширюється профілем `CURATOR_TOUR_STEPS` та функцією визначення ролі `getTourRole`, зберігаючи зворотну сумісність `getTourSteps(isAdmin)`. `tourStorage.js` додає опціональний параметр `role`, формуючи ключ `zrozumiloai_tour_completed_<version>_curator_<userId>` для куратора без зміни ключів студентів та адміністраторів. `TourContext.jsx` читає `isCurator` з `useAuth()` і відстежує пару `${userKey}:${tourRole}` для автозапуску, а `Layout.jsx` додає `data-tour="sidebar-admin-btn"`.

**Tech Stack:** React 18, React Router v7, `localStorage`, Vitest + React Testing Library.

## Global Constraints

- **0 змін на backend**, **0 міграцій БД**, **0 нових npm-залежностей**.
- `TOUR_VERSION` залишається `'v1'`, існуючі `USER_TOUR_STEPS`, `ADMIN_TOUR_STEPS` та існуючі ключі `localStorage` студентів/адмінів не змінюються.
- Зворотна сумісність: коли роль не куратор (`storageRole === null`), `TourContext` викликає `isTourCompleted(userKey)` і `markTourCompleted(userKey)` з одним аргументом, що зберігає сумісність з існуючим асертом `expect(markCompletedSpy).toHaveBeenCalledWith(10)` у `TourOverlay.rtl.test.jsx`.
- ESLint (`eslint src --max-warnings=0`) без жодних помилок чи попереджень.
- PowerShell-команди на Windows (виконувати з каталогу `frontend`):
  - `Set-Location frontend; npx vitest run ...`
  - `Set-Location frontend; npm run lint`
  - `Set-Location frontend; npm test`
  - `Set-Location frontend; npm run build`

---

### Task 1: Curator Tour Steps & Role-Aware Tour Storage

**Files:**
- Modify: `frontend/src/tour/tourSteps.js`
- Modify: `frontend/src/tour/tourStorage.js`
- Modify: `frontend/src/tour/tourSteps.test.js`
- Modify: `frontend/src/tour/tourStorage.test.js`

**Interfaces:**
- Produces (`frontend/src/tour/tourSteps.js`):
  - `CURATOR_TOUR_STEPS` (Array of 7 step objects)
  - `getTourRole({ isAdmin = false, isCurator = false } = {}) -> 'admin' | 'curator' | 'user'`
  - `getTourSteps(roleOrIsAdmin = false) -> Array`
- Produces (`frontend/src/tour/tourStorage.js`):
  - `getTourStorageKey(userId, version = TOUR_VERSION, role = null) -> string | null`
  - `isTourCompleted(userId, version = TOUR_VERSION, role = null) -> boolean`
  - `markTourCompleted(userId, version = TOUR_VERSION, role = null) -> void`
  - `resetTourCompletion(userId, version = TOUR_VERSION, role = null) -> void`

- [ ] **Step 1: Add failing tests to `tourSteps.test.js` and `tourStorage.test.js`**

Оновити `frontend/src/tour/tourSteps.test.js`:

```javascript
import { describe, expect, it } from 'vitest';
import {
  ADMIN_TOUR_STEPS,
  CURATOR_TOUR_STEPS,
  doesPathMatchStep,
  getTourRole,
  getTourSteps,
  TOUR_VERSION,
  USER_TOUR_STEPS,
} from './tourSteps.js';

const VALID_PLACEMENTS = new Set(['center', 'top', 'bottom', 'left', 'right']);

describe('tourSteps', () => {
  it('defines expected version and role-specific step counts', () => {
    expect(TOUR_VERSION).toBe('v1');
    expect(USER_TOUR_STEPS).toHaveLength(5);
    expect(CURATOR_TOUR_STEPS).toHaveLength(7);
    expect(ADMIN_TOUR_STEPS).toHaveLength(8);

    expect(getTourRole({ isAdmin: false, isCurator: false })).toBe('user');
    expect(getTourRole({ isAdmin: false, isCurator: true })).toBe('curator');
    expect(getTourRole({ isAdmin: true, isCurator: true })).toBe('admin');
    expect(getTourRole()).toBe('user');

    expect(getTourSteps(false)).toBe(USER_TOUR_STEPS);
    expect(getTourSteps(true)).toBe(ADMIN_TOUR_STEPS);
    expect(getTourSteps('user')).toBe(USER_TOUR_STEPS);
    expect(getTourSteps('curator')).toBe(CURATOR_TOUR_STEPS);
    expect(getTourSteps('admin')).toBe(ADMIN_TOUR_STEPS);
    expect(getTourSteps({ isAdmin: false, isCurator: true })).toBe(CURATOR_TOUR_STEPS);
  });

  it('has unique IDs, non-empty Ukrainian copy, and valid placements across all steps', () => {
    for (const steps of [USER_TOUR_STEPS, CURATOR_TOUR_STEPS, ADMIN_TOUR_STEPS]) {
      const ids = new Set();
      for (const step of steps) {
        expect(step.id).toBeTruthy();
        expect(ids.has(step.id)).toBe(false);
        ids.add(step.id);

        expect(typeof step.title).toBe('string');
        expect(step.title.trim().length).toBeGreaterThan(0);
        expect(typeof step.description).toBe('string');
        expect(step.description.trim().length).toBeGreaterThan(0);
        expect(VALID_PLACEMENTS.has(step.placement)).toBe(true);
        expect(Array.isArray(step.matchPrefixes)).toBe(true);
      }
    }
  });

  it('matches routes without interrupting open workspace, chat threads, or curator cabinet', () => {
    const welcomeUserStep = USER_TOUR_STEPS[0];
    expect(doesPathMatchStep('/', welcomeUserStep)).toBe(true);
    expect(doesPathMatchStep('/workspace/12', welcomeUserStep)).toBe(true);
    expect(doesPathMatchStep('/chat/5', welcomeUserStep)).toBe(true);
    expect(doesPathMatchStep('/profile/appearance', welcomeUserStep)).toBe(false);

    const curatorWelcomeStep = CURATOR_TOUR_STEPS[0];
    expect(doesPathMatchStep('/workspace/3', curatorWelcomeStep)).toBe(true);
    expect(doesPathMatchStep('/admin/workspaces', curatorWelcomeStep)).toBe(true);
    expect(doesPathMatchStep('/admin/chats', curatorWelcomeStep)).toBe(true);
    expect(doesPathMatchStep('/profile/appearance', curatorWelcomeStep)).toBe(false);

    const curatorWorkspacesStep = CURATOR_TOUR_STEPS[4];
    expect(curatorWorkspacesStep.route).toBe('/admin/workspaces');
    expect(doesPathMatchStep('/admin/workspaces', curatorWorkspacesStep)).toBe(true);
    expect(doesPathMatchStep('/workspace/3', curatorWorkspacesStep)).toBe(false);

    const adminWorkspacesStep = ADMIN_TOUR_STEPS[3];
    expect(adminWorkspacesStep.route).toBe('/admin/workspaces');
    expect(doesPathMatchStep('/admin/workspaces', adminWorkspacesStep)).toBe(true);
    expect(doesPathMatchStep('/admin/workspaces/new', adminWorkspacesStep)).toBe(true);
    expect(doesPathMatchStep('/admin/dashboard', adminWorkspacesStep)).toBe(false);
    expect(doesPathMatchStep('/', adminWorkspacesStep)).toBe(false);

    const noRouteStep = USER_TOUR_STEPS[4];
    expect(noRouteStep.route).toBeNull();
    expect(doesPathMatchStep('/profile/appearance', noRouteStep)).toBe(true);
    expect(doesPathMatchStep('/anything', noRouteStep)).toBe(true);
    expect(doesPathMatchStep('/', null)).toBe(true);
  });
});
```

У `frontend/src/tour/tourStorage.test.js` додати перевірку ключа куратора (після тесту `tracks completion per user and version independently`):

```javascript
  it('builds role-scoped curator key without changing legacy keys and tracks curator completion independently', () => {
    vi.stubGlobal('localStorage', createMemoryStorage());

    expect(getTourStorageKey(42, 'v1')).toBe('zrozumiloai_tour_completed_v1_42');
    expect(getTourStorageKey(42, 'v1', 'user')).toBe('zrozumiloai_tour_completed_v1_42');
    expect(getTourStorageKey(42, 'v1', 'admin')).toBe('zrozumiloai_tour_completed_v1_42');
    expect(getTourStorageKey(42, 'v1', 'curator')).toBe('zrozumiloai_tour_completed_v1_curator_42');
    expect(getTourStorageKey('', 'v1', 'curator')).toBeNull();

    markTourCompleted(42);
    expect(isTourCompleted(42)).toBe(true);
    expect(isTourCompleted(42, 'v1', 'curator')).toBe(false);

    markTourCompleted(42, 'v1', 'curator');
    expect(isTourCompleted(42, 'v1', 'curator')).toBe(true);

    resetTourCompletion(42, 'v1', 'curator');
    expect(isTourCompleted(42, 'v1', 'curator')).toBe(false);
    expect(isTourCompleted(42)).toBe(true);
  });
```

- [ ] **Step 2: Run tests to verify they fail**

```powershell
Set-Location frontend; npx vitest run src/tour/tourSteps.test.js src/tour/tourStorage.test.js
```
Expected: FAIL (`CURATOR_TOUR_STEPS` / `getTourRole` not exported, `getTourStorageKey(..., 'curator')` does not include `_curator_`).

- [ ] **Step 3: Implement `CURATOR_TOUR_STEPS`, `getTourRole`, `getTourSteps` in `tourSteps.js` and `role` support in `tourStorage.js`**

Оновити `frontend/src/tour/tourSteps.js` (додати `CURATOR_TOUR_STEPS` та оновити `getTourRole` / `getTourSteps`, не змінюючи `TOUR_VERSION`, `USER_TOUR_STEPS`, `ADMIN_TOUR_STEPS` і `doesPathMatchStep`):

```javascript
export const CURATOR_TOUR_STEPS = [
  {
    id: 'curator-welcome',
    title: 'Кабінет куратора ZROZUMILOAI',
    description:
      'Огляд інструментів викладача: тестування призначених курсів, керування базою знань RAG, аналітика звернень та робота із журналом чатів.',
    target: null,
    placement: 'center',
    route: '/',
    matchPrefixes: [...CHAT_MATCH_PREFIXES, '/admin/workspaces', '/admin/chats'],
  },
  {
    id: 'curator-sidebar',
    title: 'Призначені workspace та пошук чатів',
    description:
      'У бічній панелі зібрані закріплені за вами workspace із моделями, а також швидкий пошук, перейменування й видалення діалогів.',
    target: 'sidebar-nav',
    placement: 'right',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'curator-chat',
    title: 'Тестування чату, RAG та експорт',
    description:
      'Перевіряйте якість відповідей у призначених курсах, переглядайте цитати RAG-документів, оцінки й експортуйте діалог у Markdown, текст або PDF.',
    target: 'chat-input',
    placement: 'top',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'curator-cabinet-entry',
    title: 'Вхід у «Кабінет куратора»',
    description:
      'Натисніть цю кнопку в нижній частині панелі, щоб перейти до керування призначеними курсами та аналітикою студентів.',
    target: 'sidebar-admin-btn',
    placement: 'right',
    route: null,
    matchPrefixes: [],
  },
  {
    id: 'curator-workspaces',
    title: 'Workspaces, RAG, FAQ та аналітика',
    description:
      'Редагуйте системний промпт, завантажуйте й переіндексуйте документи бази знань (RAG), налаштовуйте FAQ-підказки та відстежуйте прогалини знань.',
    target: 'workspaces-header',
    placement: 'bottom',
    route: '/admin/workspaces',
    matchPrefixes: ['/admin/workspaces'],
  },
  {
    id: 'curator-chats-info',
    title: 'Журнал чатів і handoff',
    description:
      'Переглядайте звернення з Web, Telegram та віджетів, позначайте запити «Покликати людину» як вирішені, запускайте LLM-аналіз і експортуйте датасети.',
    target: 'chats-info-header',
    placement: 'bottom',
    route: '/admin/chats',
    matchPrefixes: ['/admin/chats'],
  },
  {
    id: 'curator-finish',
    title: 'Профіль і повторний запуск гіда',
    description:
      'Тур завершено! У профілі можна змінити тему або пароль, а цей гід завжди доступний кнопкою «Гід» у шапці.',
    target: 'header-tour-btn',
    placement: 'bottom',
    route: null,
    matchPrefixes: [],
  },
];

/**
 * Визначає профіль туру за прапорцями ролі користувача (пріоритет: admin > curator > user).
 * @param {{ isAdmin?: boolean, isCurator?: boolean }} [flags]
 * @returns {'admin' | 'curator' | 'user'}
 */
export function getTourRole({ isAdmin = false, isCurator = false } = {}) {
  if (isAdmin) {
    return 'admin';
  }
  if (isCurator) {
    return 'curator';
  }
  return 'user';
}

/**
 * Повертає набір кроків туру відповідно до ролі користувача.
 * Приймає рядок ролі, об'єкт { isAdmin, isCurator } або boolean (для зворотної сумісності).
 * @param {'admin' | 'curator' | 'user' | { isAdmin?: boolean, isCurator?: boolean } | boolean} roleOrIsAdmin
 */
export function getTourSteps(roleOrIsAdmin = false) {
  if (typeof roleOrIsAdmin === 'string') {
    if (roleOrIsAdmin === 'admin') return ADMIN_TOUR_STEPS;
    if (roleOrIsAdmin === 'curator') return CURATOR_TOUR_STEPS;
    return USER_TOUR_STEPS;
  }
  if (roleOrIsAdmin && typeof roleOrIsAdmin === 'object') {
    return getTourSteps(getTourRole(roleOrIsAdmin));
  }
  return roleOrIsAdmin ? ADMIN_TOUR_STEPS : USER_TOUR_STEPS;
}
```

Оновити `frontend/src/tour/tourStorage.js`:

```javascript
export function getTourStorageKey(userId, version = TOUR_VERSION, role = null) {
  if (userId === null || userId === undefined || userId === '') {
    return null;
  }
  if (role === 'curator') {
    return `${KEY_PREFIX}_${version}_curator_${userId}`;
  }
  return `${KEY_PREFIX}_${version}_${userId}`;
}

function withTourStorage(userId, version, role, actionLabel, operation, fallbackValue) {
  const key = getTourStorageKey(userId, version, role);
  if (!key) {
    return fallbackValue;
  }
  try {
    if (typeof localStorage === 'undefined') {
      return fallbackValue;
    }
    return operation(localStorage, key);
  } catch (err) {
    console.warn(`Failed to ${actionLabel} product tour status in localStorage:`, err);
    return fallbackValue;
  }
}

export function isTourCompleted(userId, version = TOUR_VERSION, role = null) {
  return withTourStorage(
    userId,
    version,
    role,
    'read',
    (storage, key) => storage.getItem(key) === '1',
    false,
  );
}

export function markTourCompleted(userId, version = TOUR_VERSION, role = null) {
  withTourStorage(
    userId,
    version,
    role,
    'save',
    (storage, key) => {
      storage.setItem(key, '1');
    },
  );
}

export function resetTourCompletion(userId, version = TOUR_VERSION, role = null) {
  withTourStorage(
    userId,
    version,
    role,
    'reset',
    (storage, key) => {
      storage.removeItem(key);
    },
  );
}
```

- [ ] **Step 4: Run tests to verify Task 1 passes**

```powershell
Set-Location frontend; npx vitest run src/tour/tourSteps.test.js src/tour/tourStorage.test.js
```
Expected: PASS (всі тести зелені).

- [ ] **Step 5: Commit Task 1**

```powershell
git add frontend/src/tour/tourSteps.js frontend/src/tour/tourStorage.js frontend/src/tour/tourSteps.test.js frontend/src/tour/tourStorage.test.js
git commit -m "feat(tour): add curator tour profile and role-scoped storage keys"
```

---

### Task 2: TourContext Integration, Layout Anchor, RTL Tests & Full Verification

**Files:**
- Modify: `frontend/src/context/TourContext.jsx`
- Modify: `frontend/src/components/Layout.jsx`
- Modify: `frontend/src/components/tour/TourOverlay.rtl.test.jsx`
- Modify: `frontend/src/components/tour/TourIntegration.rtl.test.jsx`

**Interfaces:**
- Consumes: `useAuth() -> { user, loading, isAuthenticated, isAdmin, isCurator }`
- Consumes: `getTourRole`, `getTourSteps` from `../tour/tourSteps`
- Consumes: `isTourCompleted`, `markTourCompleted` from `../tour/tourStorage`
- DOM anchor: `data-tour="sidebar-admin-btn"` on `.sidebar__admin-btn` in `Layout.jsx`

- [ ] **Step 1: Write failing RTL tests in `TourOverlay.rtl.test.jsx` and `TourIntegration.rtl.test.jsx`**

У `frontend/src/components/tour/TourOverlay.rtl.test.jsx` додати тест для кураторського профілю (автозапуск 7 кроків навіть якщо студентський ключ уже виставлено, збереження у `curator`-ключ, відсутність повторного запуску після проходження):

```jsx
  it('auto-launches 7-step curator tour independently of student key and persists curator completion', () => {
    markTourCompleted(10);
    const markCompletedSpy = vi.spyOn(tourStorageModule, 'markTourCompleted');

    renderTourApp({
      authState: {
        user: { id: 10, username: 'curator1' },
        loading: false,
        isAuthenticated: true,
        isAdmin: false,
        isCurator: true,
      },
      initialEntries: ['/workspace/1'],
    });

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Крок 1 із 7')).toBeInTheDocument();
    expect(screen.getByText('Кабінет куратора ZROZUMILOAI')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Пропустити' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(markCompletedSpy).toHaveBeenCalledWith(10, undefined, 'curator');
    expect(localStorage.getItem(getTourStorageKey(10, undefined, 'curator'))).toBe('1');
  });
```

(Примітка: не забудьте додати маршрут `<Route path="/workspace/:workspaceId" element={...} />` у `renderTourApp`, або використати `initialEntries: ['/']`.)

У `frontend/src/components/tour/TourIntegration.rtl.test.jsx` додати інтеграційний тест для куратора (перевіряє `data-tour="sidebar-admin-btn"`, перехід у `/admin/workspaces` -> `workspaces-header` та `/admin/chats` -> `chats-info-header`):

```jsx
  it('runs full curator tour across Layout sidebar entry, Workspaces, and Chats Info', () => {
    markTourCompleted(2, undefined, 'curator');

    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: { id: 2, username: 'curator', is_staff: false, is_curator: true },
      loading: false,
      isAuthenticated: true,
      isAdmin: false,
      isCurator: true,
      canManageWorkspaces: true,
    });
    vi.spyOn(ChatContextModule, 'useChats').mockReturnValue({
      chats: [],
      loading: false,
    });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [{ id: 1, name: 'Фізика 101', model_names: ['gemma3:latest'] }],
      loading: false,
    });

    render(
      <MemoryRouter initialEntries={['/workspace/1']}>
        <TourProvider>
          <Routes>
            <Route path="/" element={<Layout />}>
              <Route
                path="workspace/:workspaceId"
                element={<ChatInput input="" setInput={() => {}} onSubmit={() => {}} />}
              />
              <Route path="admin" element={<AdminLayout />}>
                <Route path="workspaces" element={<header data-tour="workspaces-header">Workspaces</header>} />
                <Route path="chats" element={<header data-tour="chats-info-header">Chats Info</header>} />
              </Route>
            </Route>
          </Routes>
          <TourOverlay />
        </TourProvider>
      </MemoryRouter>,
    );

    expect(document.querySelector('[data-tour="sidebar-admin-btn"]')).not.toBeNull();
    const guideBtn = document.querySelector('[data-tour="header-tour-btn"]');
    fireEvent.click(guideBtn);

    expect(screen.getByText('Крок 1 із 7')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 2 із 7')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 3 із 7')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 4 із 7')).toBeInTheDocument();
    expect(screen.getByText('Вхід у «Кабінет куратора»')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 5 із 7')).toBeInTheDocument();
    expect(document.querySelector('[data-tour="workspaces-header"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 6 із 7')).toBeInTheDocument();
    expect(document.querySelector('[data-tour="chats-info-header"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 7 із 7')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Завершити' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
```

- [ ] **Step 2: Run targeted RTL tests to verify they fail**

```powershell
Set-Location frontend; npx vitest run src/components/tour/TourOverlay.rtl.test.jsx src/components/tour/TourIntegration.rtl.test.jsx
```
Expected: FAIL (`Крок 1 із 7` не знайдено, `data-tour="sidebar-admin-btn"` відсутній).

- [ ] **Step 3: Update `TourContext.jsx` and `Layout.jsx`**

Оновити `frontend/src/context/TourContext.jsx`:

```jsx
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { doesPathMatchStep, getTourRole, getTourSteps } from '../tour/tourSteps';
import { isTourCompleted, markTourCompleted } from '../tour/tourStorage';

const TourContext = createContext(null);

export function TourProvider({ children }) {
  const { user, loading, isAuthenticated, isAdmin, isCurator } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [isOpen, setIsOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const autoStartedUserRef = useRef(null);

  const userKey = user?.id ?? user?.username ?? null;
  const tourRole = getTourRole({ isAdmin: Boolean(isAdmin), isCurator: Boolean(isCurator) });
  const storageRole = tourRole === 'curator' ? 'curator' : null;
  const steps = useMemo(() => getTourSteps(tourRole), [tourRole]);
  const totalSteps = steps.length;
  const currentStep = isOpen && stepIndex >= 0 && stepIndex < totalSteps
    ? steps[stepIndex]
    : null;

  const openAtStep = useCallback((nextIndex) => {
    if (steps.length === 0) {
      return;
    }
    const boundedIndex = Math.max(0, Math.min(nextIndex, steps.length - 1));
    const targetStep = steps[boundedIndex];
    setStepIndex(boundedIndex);
    setIsOpen(true);

    if (targetStep?.route && !doesPathMatchStep(location.pathname, targetStep)) {
      navigate(targetStep.route);
    }
  }, [steps, location.pathname, navigate]);

  const completeTour = useCallback(() => {
    setIsOpen(false);
    if (storageRole) {
      markTourCompleted(userKey, undefined, storageRole);
    } else {
      markTourCompleted(userKey);
    }
  }, [userKey, storageRole]);

  const startTour = useCallback(() => {
    openAtStep(0);
  }, [openAtStep]);

  const nextStep = useCallback(() => {
    if (stepIndex >= totalSteps - 1) {
      completeTour();
      return;
    }
    openAtStep(stepIndex + 1);
  }, [stepIndex, totalSteps, completeTour, openAtStep]);

  const prevStep = useCallback(() => {
    if (stepIndex <= 0) {
      return;
    }
    openAtStep(stepIndex - 1);
  }, [stepIndex, openAtStep]);

  useEffect(() => {
    if (!isAuthenticated) {
      autoStartedUserRef.current = null;
      setIsOpen(false);
      return;
    }
    if (loading || !userKey) {
      return;
    }
    if (
      location.pathname.startsWith('/login')
      || location.pathname.startsWith('/register')
    ) {
      return;
    }
    const autoStartKey = `${userKey}:${tourRole}`;
    if (autoStartedUserRef.current === autoStartKey) {
      return;
    }
    autoStartedUserRef.current = autoStartKey;
    const completed = storageRole
      ? isTourCompleted(userKey, undefined, storageRole)
      : isTourCompleted(userKey);
    if (!completed) {
      openAtStep(0);
    } else {
      setIsOpen(false);
    }
  }, [isAuthenticated, loading, userKey, tourRole, storageRole, location.pathname, openAtStep]);

  const value = useMemo(() => ({
    isOpen,
    stepIndex,
    totalSteps,
    currentStep,
    startTour,
    nextStep,
    prevStep,
    skipTour: completeTour,
    finishTour: completeTour,
  }), [
    isOpen,
    stepIndex,
    totalSteps,
    currentStep,
    startTour,
    nextStep,
    prevStep,
    completeTour,
  ]);

  return (
    <TourContext.Provider value={value}>
      {children}
    </TourContext.Provider>
  );
}

export function useTour() {
  const context = useContext(TourContext);
  if (!context) {
    throw new Error('useTour must be used within TourProvider');
  }
  return context;
}
```

У `frontend/src/components/Layout.jsx` додати `data-tour="sidebar-admin-btn"` на `<NavLink ... className="sidebar__admin-btn...">`.

- [ ] **Step 4: Run targeted tests, lint, full test suite, and build**

```powershell
Set-Location frontend; npx vitest run src/tour/tourSteps.test.js src/tour/tourStorage.test.js src/components/tour/TourOverlay.rtl.test.jsx src/components/tour/TourIntegration.rtl.test.jsx; npm run lint; npm test; npm run build
```
Expected: усі тести зелені, `eslint src --max-warnings=0` без попереджень, `vite build` успішний.

- [ ] **Step 5: Commit Task 2**

```powershell
git add frontend/src/context/TourContext.jsx frontend/src/components/Layout.jsx frontend/src/components/tour/TourOverlay.rtl.test.jsx frontend/src/components/tour/TourIntegration.rtl.test.jsx
git commit -m "feat(tour): integrate curator tour profile in TourContext and Layout"
```
