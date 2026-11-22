# Interactive Product Tour Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a role-aware, multi-page interactive product tour (`user`: 5 steps; `admin`: 8 steps) to the ZROZUMILOAI frontend with first-session auto-launch, a header `Гід` replay button, a glassmorphic spotlight overlay, and zero new npm dependencies.

**Architecture:** Pure JavaScript modules (`tourSteps.js`, `tourStorage.js`, `tourPositioning.js`) isolate step declarations, versioned `localStorage` persistence, and viewport positioning geometry for fast Node unit tests. `TourContext` integrates with `AuthContext` and React Router 7 (`useNavigate` / `useLocation`) for role selection, first-session auto-launch, and multi-page navigation, while `TourOverlay` renders via `createPortal(..., document.body)` with `MutationObserver` + 2500 ms centered fallback for `React.lazy()` admin routes.

**Tech Stack:** React 18.3.1, React Router 7.18.6, Vite 5.4.11, CSS3 custom properties, ESLint 9 (`--max-warnings=0`), Vitest 2.1.9 + React Testing Library 16.3.3 (`// @vitest-environment jsdom`).

## Global Constraints

- Zero new npm packages in `frontend/package.json` (`npm audit --omit=dev` must remain at 0 vulnerabilities).
- Zero backend changes.
- ESLint 9 passes cleanly with `npm run lint` (`eslint src --max-warnings=0`, 0 errors / 0 warnings; React hooks `exhaustive-deps` and `no-unused-vars` enforced).
- Every `localStorage` access is wrapped in `try/catch` with `console.warn` (never silent catch blocks, never crashes UI if storage is blocked).
- All user-facing UI copy matches `docs/superpowers/specs/2026-11-22-product-tour-design.md` in Ukrainian.
- Every React Testing Library file begins with `// @vitest-environment jsdom`, imports `@testing-library/jest-dom/vitest`, and calls `cleanup()` in `afterEach`.
- Backdrop clicks do NOT dismiss the tour; dismissal is explicit via `Пропустити`, `Завершити`, `×`, or `Escape`, and always calls `markTourCompleted`.
- All frontend test/lint/build commands run from `frontend/` using PowerShell-safe separate commands (no `&&` chaining in Windows PowerShell 5.1).

---

## File Structure Map

- Create: `frontend/src/tour/tourSteps.js` — `TOUR_VERSION`, role step arrays (`USER_TOUR_STEPS`, `ADMIN_TOUR_STEPS`), `getTourSteps`, `doesPathMatchStep`
- Create: `frontend/src/tour/tourSteps.test.js` — Node unit tests for step definitions & route matching
- Create: `frontend/src/tour/tourStorage.js` — versioned `localStorage` persistence (`getTourStorageKey`, `isTourCompleted`, `markTourCompleted`, `resetTourCompletion`)
- Create: `frontend/src/tour/tourStorage.test.js` — Node unit tests for storage & error handling
- Create: `frontend/src/tour/tourPositioning.js` — pure spotlight/popover geometry (`isRectVisibleInViewport`, `computeSpotlightRect`, `computePopoverPosition`)
- Create: `frontend/src/tour/tourPositioning.test.js` — Node unit tests for positioning, auto-flip, clamping & fallbacks
- Create: `frontend/src/context/TourContext.jsx` — `TourProvider` and `useTour()` state & navigation controller
- Create: `frontend/src/components/tour/TourOverlay.jsx` — portal spotlight + accessible dialog card + `MutationObserver` & keyboard shortcuts
- Create: `frontend/src/styles/tour.css` — theme-aware spotlight, popover & `.header__tour-btn` styles
- Create: `frontend/src/components/tour/TourOverlay.rtl.test.jsx` — RTL/jsdom tests for auto-launch, replay, multi-page navigation, keyboard, fallback, and logout
- Create: `frontend/src/components/icons/TourIcon.jsx` — compact header icon for `Гід` button
- Create: `frontend/src/components/tour/TourIntegration.rtl.test.jsx` — RTL/jsdom integration test verifying real `Layout` / `AdminLayout` / `ChatInput` hooks
- Modify: `frontend/src/components/Layout.jsx:1-91` — add `Гід` button (`data-tour="header-tour-btn"`), `data-tour="header-profile"`, `data-tour="sidebar-nav"`
- Modify: `frontend/src/pages/ChatPage.jsx:384` — add `data-tour="chat-controls"`
- Modify: `frontend/src/components/chat/ChatInput.jsx:78` — add `data-tour="chat-input"`
- Modify: `frontend/src/components/AdminLayout.jsx:16` — add `data-tour="admin-nav"`
- Modify: `frontend/src/pages/WorkspacesPage.jsx:19` — add `data-tour="workspaces-header"`
- Modify: `frontend/src/pages/TelegramBotsPage.jsx:289` — add `data-tour="telegram-bots-header"`
- Modify: `frontend/src/pages/WorkspaceChatsPage.jsx:311` — add `data-tour="chats-info-header"`
- Modify: `frontend/src/pages/ModelsPage.jsx:95` — add `data-tour="models-header"`
- Modify: `frontend/src/main.jsx:1-31` — import `./styles/tour.css`, mount `<TourProvider>` and `<TourOverlay />` inside `<ChatProvider>`

---

### Task 1: Tour Step Definitions, Route Matching & Storage

**Files:**
- Create: `frontend/src/tour/tourSteps.js`
- Create: `frontend/src/tour/tourStorage.js`
- Test: `frontend/src/tour/tourSteps.test.js`
- Test: `frontend/src/tour/tourStorage.test.js`

**Interfaces:**
- Consumes: browser `localStorage` (guarded via `typeof localStorage !== 'undefined'`).
- Produces:
  - From `frontend/src/tour/tourSteps.js`:
    - `TOUR_VERSION: 'v1'`
    - `USER_TOUR_STEPS: Array<TourStep>` (5 steps)
    - `ADMIN_TOUR_STEPS: Array<TourStep>` (8 steps)
    - `getTourSteps(isAdmin: boolean) => Array<TourStep>`
    - `doesPathMatchStep(pathname: string, step: TourStep | null) => boolean`
  - From `frontend/src/tour/tourStorage.js`:
    - `getTourStorageKey(userId: string | number | null | undefined, version?: string) => string | null`
    - `isTourCompleted(userId: string | number | null | undefined, version?: string) => boolean`
    - `markTourCompleted(userId: string | number | null | undefined, version?: string) => void`
    - `resetTourCompletion(userId: string | number | null | undefined, version?: string) => void`

- [ ] **Step 1: Write the failing unit tests for steps and storage**

Create `frontend/src/tour/tourSteps.test.js`:
```js
import { describe, expect, it } from 'vitest';
import {
  ADMIN_TOUR_STEPS,
  doesPathMatchStep,
  getTourSteps,
  TOUR_VERSION,
  USER_TOUR_STEPS,
} from './tourSteps.js';

const VALID_PLACEMENTS = new Set(['center', 'top', 'bottom', 'left', 'right']);

describe('tourSteps', () => {
  it('defines expected version and role-specific step counts', () => {
    expect(TOUR_VERSION).toBe('v1');
    expect(USER_TOUR_STEPS).toHaveLength(5);
    expect(ADMIN_TOUR_STEPS).toHaveLength(8);
    expect(getTourSteps(false)).toBe(USER_TOUR_STEPS);
    expect(getTourSteps(true)).toBe(ADMIN_TOUR_STEPS);
  });

  it('has unique IDs, non-empty Ukrainian copy, and valid placements across all steps', () => {
    for (const steps of [USER_TOUR_STEPS, ADMIN_TOUR_STEPS]) {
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

  it('matches routes without interrupting open workspace or chat threads', () => {
    const welcomeUserStep = USER_TOUR_STEPS[0];
    expect(doesPathMatchStep('/', welcomeUserStep)).toBe(true);
    expect(doesPathMatchStep('/workspace/12', welcomeUserStep)).toBe(true);
    expect(doesPathMatchStep('/chat/5', welcomeUserStep)).toBe(true);
    expect(doesPathMatchStep('/profile/appearance', welcomeUserStep)).toBe(false);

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

Create `frontend/src/tour/tourStorage.test.js`:
```js
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getTourStorageKey,
  isTourCompleted,
  markTourCompleted,
  resetTourCompletion,
} from './tourStorage.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
  };
}

describe('tourStorage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('builds versioned keys and ignores null/undefined/empty userIds', () => {
    expect(getTourStorageKey(42, 'v1')).toBe('zrozumiloai_tour_completed_v1_42');
    expect(getTourStorageKey(0, 'v1')).toBe('zrozumiloai_tour_completed_v1_0');
    expect(getTourStorageKey(null, 'v1')).toBeNull();
    expect(getTourStorageKey(undefined, 'v1')).toBeNull();
    expect(getTourStorageKey('', 'v1')).toBeNull();
  });

  it('tracks completion per user and version independently', () => {
    vi.stubGlobal('localStorage', createMemoryStorage());

    expect(isTourCompleted(7)).toBe(false);
    markTourCompleted(7);
    expect(isTourCompleted(7)).toBe(true);
    expect(isTourCompleted(8)).toBe(false);
    expect(isTourCompleted(7, 'v2')).toBe(false);

    resetTourCompletion(7);
    expect(isTourCompleted(7)).toBe(false);
  });

  it('logs console.warn and never throws when localStorage throws', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('localStorage', {
      getItem() {
        throw new Error('storage blocked');
      },
      setItem() {
        throw new Error('quota exceeded');
      },
      removeItem() {
        throw new Error('remove blocked');
      },
    });

    expect(isTourCompleted(5)).toBe(false);
    expect(() => markTourCompleted(5)).not.toThrow();
    expect(() => resetTourCompletion(5)).not.toThrow();
    expect(warnSpy).toHaveBeenCalledTimes(3);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run from `frontend/`:
```powershell
npx vitest run src/tour/tourSteps.test.js src/tour/tourStorage.test.js
```
Expected: FAIL because `./tourSteps.js` and `./tourStorage.js` do not exist yet.

- [ ] **Step 3: Implement `tourSteps.js` and `tourStorage.js`**

Create `frontend/src/tour/tourSteps.js`:
```js
/** Поточна версія сценаріїв туру; підвищення скидає статус проходження для всіх користувачів. */
export const TOUR_VERSION = 'v1';

const CHAT_MATCH_PREFIXES = ['/', '/workspace/', '/chat/'];

export const USER_TOUR_STEPS = [
  {
    id: 'user-welcome',
    title: 'Вітаємо у ZROZUMILOAI',
    description:
      'Короткий гід робочим середовищем: де шукати курси, обирати модель, вести діалог із RAG-джерелами та керувати темою.',
    target: null,
    placement: 'center',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'user-sidebar',
    title: 'Робочі простори та чати',
    description:
      'У бічній панелі зібрані призначені вам workspace із моделями та збережена історія ваших діалогів.',
    target: 'sidebar-nav',
    placement: 'right',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'user-chat-controls',
    title: 'Модель і керування чатом',
    description:
      'Перемикайте доступну модель у поточному workspace або очищуйте / видаляйте діалог в один клік.',
    target: 'chat-controls',
    placement: 'bottom',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'user-chat-input',
    title: 'Спілкування, джерела та оцінки',
    description:
      'Вводьте запит (Enter — надіслати, Shift+Enter — новий рядок). Під відповідями доступні цитати RAG-документів, оцінки 👍/👎 і кнопка «Покликати людину».',
    target: 'chat-input',
    placement: 'top',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'user-profile',
    title: 'Профіль, тема і повтор гіда',
    description:
      'Тут налаштовуються тема оформлення та пароль. Щоб переглянути цей гід знову, натисніть кнопку «Гід» у шапці.',
    target: 'header-profile',
    placement: 'bottom',
    route: null,
    matchPrefixes: [],
  },
];

export const ADMIN_TOUR_STEPS = [
  {
    id: 'admin-welcome',
    title: 'Режим адміністратора ZROZUMILOAI',
    description:
      'Знайомство з платформою: тестування моделей у чаті, моніторинг сервісів, керування workspaces, ботами Telegram та аналітикою.',
    target: null,
    placement: 'center',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'admin-chat',
    title: 'Тестовий чат без обмежень',
    description:
      'Адміністратор може обирати будь-який workspace або тестувати моделі напряму, перевіряючи відповіді й RAG-джерела.',
    target: 'chat-input',
    placement: 'top',
    route: '/',
    matchPrefixes: CHAT_MATCH_PREFIXES,
  },
  {
    id: 'admin-dashboard',
    title: 'Огляд системи та здоровʼя',
    description:
      'На панелі огляду зібрані статуси API, Ollama, Celery Worker, Telegram Poller, RAG-індексації та кількість запитів на передачу людині.',
    target: 'admin-nav',
    placement: 'right',
    route: '/admin/dashboard',
    matchPrefixes: ['/admin/dashboard'],
  },
  {
    id: 'admin-workspaces',
    title: 'Workspaces, RAG та аналітика',
    description:
      'Створюйте робочі простори, налаштовуйте системний промпт, завантажуйте документи бази знань, переглядайте часову аналітику й прогалини знань.',
    target: 'workspaces-header',
    placement: 'bottom',
    route: '/admin/workspaces',
    matchPrefixes: ['/admin/workspaces'],
  },
  {
    id: 'admin-telegram-bots',
    title: 'Інтеграція з Telegram',
    description:
      'Підключайте токен бота, перевіряйте зʼєднання та привʼязуйте бота до потрібного workspace без перезапуску сервісів.',
    target: 'telegram-bots-header',
    placement: 'bottom',
    route: '/admin/telegram-bots',
    matchPrefixes: ['/admin/telegram-bots'],
  },
  {
    id: 'admin-chats-info',
    title: 'Журнал чатів і експорт',
    description:
      'Фільтруйте звернення за каналом (Web, Telegram, Widget), датою, оцінками чи handoff, проводьте LLM-аналіз та експортуйте датасети.',
    target: 'chats-info-header',
    placement: 'bottom',
    route: '/admin/chats',
    matchPrefixes: ['/admin/chats'],
  },
  {
    id: 'admin-models',
    title: 'Моделі Ollama',
    description:
      'Завантажуйте й керуйте локальними чат- та embedding-моделями Ollama безпосередньо з веб-інтерфейсу.',
    target: 'models-header',
    placement: 'bottom',
    route: '/admin/models',
    matchPrefixes: ['/admin/models'],
  },
  {
    id: 'admin-finish',
    title: 'Тур завжди під рукою',
    description:
      'Тур завершено! За потреби ви завжди можете повторно запустити його кнопкою «Гід» у верхній панелі.',
    target: 'header-tour-btn',
    placement: 'bottom',
    route: null,
    matchPrefixes: [],
  },
];

/**
 * Повертає набір кроків туру відповідно до ролі користувача.
 * @param {boolean} isAdmin
 */
export function getTourSteps(isAdmin) {
  return isAdmin ? ADMIN_TOUR_STEPS : USER_TOUR_STEPS;
}

/**
 * Перевіряє, чи відповідає поточний pathname маршруту кроку.
 * Кроки з route === null не вимагають переходу.
 * @param {string} pathname
 * @param {object | null} step
 */
export function doesPathMatchStep(pathname, step) {
  if (!step || !step.route) {
    return true;
  }
  const prefixes = Array.isArray(step.matchPrefixes) && step.matchPrefixes.length > 0
    ? step.matchPrefixes
    : [step.route];

  return prefixes.some((prefix) => {
    if (prefix === '/') {
      return pathname === '/';
    }
    if (prefix.endsWith('/')) {
      return pathname.startsWith(prefix);
    }
    return pathname === prefix || pathname.startsWith(`${prefix}/`);
  });
}
```

Create `frontend/src/tour/tourStorage.js`:
```js
import { TOUR_VERSION } from './tourSteps.js';

const KEY_PREFIX = 'zrozumiloai_tour_completed';

/**
 * Формує версіонований ключ localStorage для конкретного користувача.
 * @param {string | number | null | undefined} userId
 * @param {string} [version]
 */
export function getTourStorageKey(userId, version = TOUR_VERSION) {
  if (userId === null || userId === undefined || userId === '') {
    return null;
  }
  return `${KEY_PREFIX}_${version}_${userId}`;
}

/**
 * Перевіряє, чи проходив користувач поточну версію туру.
 * @param {string | number | null | undefined} userId
 * @param {string} [version]
 */
export function isTourCompleted(userId, version = TOUR_VERSION) {
  const key = getTourStorageKey(userId, version);
  if (!key || typeof localStorage === 'undefined') {
    return false;
  }
  try {
    return localStorage.getItem(key) === '1';
  } catch (err) {
    console.warn('Failed to read product tour status from localStorage:', err);
    return false;
  }
}

/**
 * Позначає тур як пройдений (після завершення або явного пропуску).
 * @param {string | number | null | undefined} userId
 * @param {string} [version]
 */
export function markTourCompleted(userId, version = TOUR_VERSION) {
  const key = getTourStorageKey(userId, version);
  if (!key || typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.setItem(key, '1');
  } catch (err) {
    console.warn('Failed to save product tour status to localStorage:', err);
  }
}

/**
 * Скидає позначку проходження туру для вказаного користувача.
 * @param {string | number | null | undefined} userId
 * @param {string} [version]
 */
export function resetTourCompletion(userId, version = TOUR_VERSION) {
  const key = getTourStorageKey(userId, version);
  if (!key || typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.removeItem(key);
  } catch (err) {
    console.warn('Failed to reset product tour status in localStorage:', err);
  }
}
```

- [ ] **Step 4: Run tests and lint to verify pass**

Run from `frontend/`:
```powershell
npx vitest run src/tour/tourSteps.test.js src/tour/tourStorage.test.js
npm run lint
```
Expected: Both test files PASS and `npm run lint` exits 0 with 0 warnings.

- [ ] **Step 5: Commit Task 1**

```powershell
git add frontend/src/tour/tourSteps.js frontend/src/tour/tourStorage.js frontend/src/tour/tourSteps.test.js frontend/src/tour/tourStorage.test.js
git commit -m "feat(tour): add tour step definitions, route matching, and storage"
```

---

### Task 2: Pure Spotlight & Popover Positioning Geometry

**Files:**
- Create: `frontend/src/tour/tourPositioning.js`
- Test: `frontend/src/tour/tourPositioning.test.js`

**Interfaces:**
- Consumes: plain rect (`{ top, left, width, height, right?, bottom? }`), popover size (`{ width, height }`), viewport (`{ width, height }`).
- Produces:
  - `MOBILE_BREAKPOINT = 640`
  - `SPOTLIGHT_PADDING = 8`
  - `POPOVER_GAP = 12`
  - `VIEWPORT_MARGIN = 12`
  - `isRectVisibleInViewport(rect, viewport) => boolean`
  - `computeSpotlightRect(targetRect, padding?) => { top, left, width, height } | null`
  - `computePopoverPosition(targetRect, popoverSize, viewport, preferredPlacement?) => { mode: 'anchored' | 'centered', top: number, left: number, placement: string }`

- [ ] **Step 1: Write the failing unit tests for tour positioning**

Create `frontend/src/tour/tourPositioning.test.js`:
```js
import { describe, expect, it } from 'vitest';
import {
  computePopoverPosition,
  computeSpotlightRect,
  isRectVisibleInViewport,
  MOBILE_BREAKPOINT,
  POPOVER_GAP,
  SPOTLIGHT_PADDING,
  VIEWPORT_MARGIN,
} from './tourPositioning.js';

const DESKTOP = { width: 1280, height: 800 };
const POPOVER = { width: 340, height: 200 };

describe('tourPositioning', () => {
  it('validates element visibility in viewport and rejects off-screen/zero rects', () => {
    expect(
      isRectVisibleInViewport({ top: 100, left: 20, right: 260, bottom: 500, width: 240, height: 400 }, DESKTOP),
    ).toBe(true);
    // Схований off-canvas .sidebar на мобільних (transform: translateX(-100%))
    expect(
      isRectVisibleInViewport({ top: 64, left: -240, right: 0, bottom: 600, width: 240, height: 536 }, DESKTOP),
    ).toBe(false);
    expect(
      isRectVisibleInViewport({ top: 10, left: 10, right: 10, bottom: 50, width: 0, height: 40 }, DESKTOP),
    ).toBe(false);
    expect(
      isRectVisibleInViewport({ top: 900, left: 10, right: 100, bottom: 950, width: 90, height: 50 }, DESKTOP),
    ).toBe(false);
    expect(isRectVisibleInViewport(null, DESKTOP)).toBe(false);
  });

  it('computes padded spotlight rectangle', () => {
    const rect = computeSpotlightRect({ top: 100, left: 200, width: 300, height: 50 });
    expect(rect).toEqual({
      top: 100 - SPOTLIGHT_PADDING,
      left: 200 - SPOTLIGHT_PADDING,
      width: 300 + SPOTLIGHT_PADDING * 2,
      height: 50 + SPOTLIGHT_PADDING * 2,
    });
    expect(computeSpotlightRect(null)).toBeNull();
  });

  it('returns centered placement when target is null, off-screen, or viewport is mobile', () => {
    const centeredFromNull = computePopoverPosition(null, POPOVER, DESKTOP, 'bottom');
    expect(centeredFromNull).toEqual({
      mode: 'centered',
      placement: 'center',
      top: (DESKTOP.height - POPOVER.height) / 2,
      left: (DESKTOP.width - POPOVER.width) / 2,
    });

    const target = { top: 100, left: 40, right: 300, bottom: 160, width: 260, height: 60 };
    const mobileViewport = { width: MOBILE_BREAKPOINT - 10, height: 700 };
    const centeredMobile = computePopoverPosition(target, POPOVER, mobileViewport, 'right');
    expect(centeredMobile.mode).toBe('centered');
    expect(centeredMobile.placement).toBe('center');

    const offscreen = { top: 64, left: -240, right: 0, bottom: 500, width: 240, height: 436 };
    const centeredOffscreen = computePopoverPosition(offscreen, POPOVER, DESKTOP, 'right');
    expect(centeredOffscreen.mode).toBe('centered');
  });

  it('uses preferred placement when space permits and flips when clipped', () => {
    const midTarget = { top: 200, left: 400, right: 700, bottom: 250, width: 300, height: 50 };
    const below = computePopoverPosition(midTarget, POPOVER, DESKTOP, 'bottom');
    expect(below.mode).toBe('anchored');
    expect(below.placement).toBe('bottom');
    expect(below.top).toBe(midTarget.bottom + SPOTLIGHT_PADDING + POPOVER_GAP);

    // Ціль біля нижнього краю — bottom не вміщується, авто-фліп у top
    const bottomTarget = { top: 720, left: 400, right: 700, bottom: 770, width: 300, height: 50 };
    const flippedTop = computePopoverPosition(bottomTarget, POPOVER, DESKTOP, 'bottom');
    expect(flippedTop.mode).toBe('anchored');
    expect(flippedTop.placement).toBe('top');
    expect(flippedTop.top).toBe(bottomTarget.top - SPOTLIGHT_PADDING - POPOVER_GAP - POPOVER.height);

    // Ціль біля правого краю — right не вміщується, авто-фліп у left
    const rightEdgeTarget = { top: 200, left: 1020, right: 1240, bottom: 260, width: 220, height: 60 };
    const flippedLeft = computePopoverPosition(rightEdgeTarget, POPOVER, DESKTOP, 'right');
    expect(flippedLeft.mode).toBe('anchored');
    expect(flippedLeft.placement).toBe('left');
    expect(flippedLeft.left).toBe(rightEdgeTarget.left - SPOTLIGHT_PADDING - POPOVER_GAP - POPOVER.width);
  });

  it('clamps coordinates inside viewport margins when space is constrained', () => {
    const tightViewport = { width: 700, height: 320 };
    const tallTarget = { top: 80, left: 120, right: 420, bottom: 260, width: 300, height: 180 };
    const pos = computePopoverPosition(tallTarget, POPOVER, tightViewport, 'bottom');

    expect(pos.mode).toBe('anchored');
    expect(pos.left).toBeGreaterThanOrEqual(VIEWPORT_MARGIN);
    expect(pos.left + POPOVER.width).toBeLessThanOrEqual(tightViewport.width - VIEWPORT_MARGIN);
    expect(pos.top).toBeGreaterThanOrEqual(VIEWPORT_MARGIN);
    expect(pos.top + POPOVER.height).toBeLessThanOrEqual(tightViewport.height - VIEWPORT_MARGIN);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from `frontend/`:
```powershell
npx vitest run src/tour/tourPositioning.test.js
```
Expected: FAIL because `./tourPositioning.js` does not exist.

- [ ] **Step 3: Implement `tourPositioning.js`**

Create `frontend/src/tour/tourPositioning.js`:
```js
export const MOBILE_BREAKPOINT = 640;
export const SPOTLIGHT_PADDING = 8;
export const POPOVER_GAP = 12;
export const VIEWPORT_MARGIN = 12;

const PLACEMENT_ORDER = {
  bottom: ['bottom', 'top', 'right', 'left'],
  top: ['top', 'bottom', 'right', 'left'],
  right: ['right', 'left', 'bottom', 'top'],
  left: ['left', 'right', 'bottom', 'top'],
};

function clamp(value, min, max) {
  if (max < min) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

/**
 * Перевіряє, чи має елемент ненульовий розмір і хоча б частково видимий у вікні.
 * Відсіює закриту off-canvas бічну панель (transform: translateX(-100%)).
 */
export function isRectVisibleInViewport(rect, viewport) {
  if (!rect || !viewport || rect.width <= 0 || rect.height <= 0) {
    return false;
  }
  const right = rect.right ?? rect.left + rect.width;
  const bottom = rect.bottom ?? rect.top + rect.height;
  return (
    right > 0
    && rect.left < viewport.width
    && bottom > 0
    && rect.top < viewport.height
  );
}

/**
 * Обчислює прямокутник підсвітки з урахуванням внутрішнього відступу.
 */
export function computeSpotlightRect(targetRect, padding = SPOTLIGHT_PADDING) {
  if (!targetRect) {
    return null;
  }
  return {
    top: targetRect.top - padding,
    left: targetRect.left - padding,
    width: targetRect.width + padding * 2,
    height: targetRect.height + padding * 2,
  };
}

function candidateCoords(spotlight, popoverSize, placement) {
  const gap = POPOVER_GAP;
  const spotlightBottom = spotlight.top + spotlight.height;
  const spotlightRight = spotlight.left + spotlight.width;

  switch (placement) {
    case 'top':
      return {
        top: spotlight.top - gap - popoverSize.height,
        left: spotlight.left + (spotlight.width - popoverSize.width) / 2,
      };
    case 'right':
      return {
        top: spotlight.top + (spotlight.height - popoverSize.height) / 2,
        left: spotlightRight + gap,
      };
    case 'left':
      return {
        top: spotlight.top + (spotlight.height - popoverSize.height) / 2,
        left: spotlight.left - gap - popoverSize.width,
      };
    case 'bottom':
    default:
      return {
        top: spotlightBottom + gap,
        left: spotlight.left + (spotlight.width - popoverSize.width) / 2,
      };
  }
}

function fitsAxisAndViewport(coords, popoverSize, viewport, placement) {
  const minX = VIEWPORT_MARGIN;
  const maxX = viewport.width - VIEWPORT_MARGIN - popoverSize.width;
  const minY = VIEWPORT_MARGIN;
  const maxY = viewport.height - VIEWPORT_MARGIN - popoverSize.height;

  if (placement === 'top' || placement === 'bottom') {
    return coords.top >= minY && coords.top <= maxY;
  }
  return coords.left >= minX && coords.left <= maxX;
}

function availableSpaceForPlacement(spotlight, viewport, placement) {
  const spotlightBottom = spotlight.top + spotlight.height;
  const spotlightRight = spotlight.left + spotlight.width;
  switch (placement) {
    case 'top':
      return spotlight.top - VIEWPORT_MARGIN - POPOVER_GAP;
    case 'bottom':
      return viewport.height - spotlightBottom - VIEWPORT_MARGIN - POPOVER_GAP;
    case 'left':
      return spotlight.left - VIEWPORT_MARGIN - POPOVER_GAP;
    case 'right':
    default:
      return viewport.width - spotlightRight - VIEWPORT_MARGIN - POPOVER_GAP;
  }
}

/**
 * Обчислює позицію діалогу туру: біля цілі з авто-фліпом або по центру екрана.
 */
export function computePopoverPosition(
  targetRect,
  popoverSize,
  viewport,
  preferredPlacement = 'bottom',
) {
  const safeViewport = {
    width: Math.max(viewport?.width || 0, 320),
    height: Math.max(viewport?.height || 0, 240),
  };
  const safePopover = {
    width: Math.min(popoverSize?.width || 340, safeViewport.width - VIEWPORT_MARGIN * 2),
    height: popoverSize?.height || 220,
  };

  if (
    !targetRect
    || preferredPlacement === 'center'
    || safeViewport.width < MOBILE_BREAKPOINT
    || !isRectVisibleInViewport(targetRect, safeViewport)
  ) {
    return {
      mode: 'centered',
      placement: 'center',
      top: clamp(
        (safeViewport.height - safePopover.height) / 2,
        VIEWPORT_MARGIN,
        safeViewport.height - safePopover.height - VIEWPORT_MARGIN,
      ),
      left: clamp(
        (safeViewport.width - safePopover.width) / 2,
        VIEWPORT_MARGIN,
        safeViewport.width - safePopover.width - VIEWPORT_MARGIN,
      ),
    };
  }

  const spotlight = computeSpotlightRect(targetRect, SPOTLIGHT_PADDING);
  const order = PLACEMENT_ORDER[preferredPlacement] || PLACEMENT_ORDER.bottom;

  let chosenPlacement = null;
  let chosenCoords = null;

  for (const placement of order) {
    const raw = candidateCoords(spotlight, safePopover, placement);
    if (fitsAxisAndViewport(raw, safePopover, safeViewport, placement)) {
      chosenPlacement = placement;
      chosenCoords = raw;
      break;
    }
  }

  if (!chosenPlacement) {
    chosenPlacement = order.reduce((best, current) => (
      availableSpaceForPlacement(spotlight, safeViewport, current)
        > availableSpaceForPlacement(spotlight, safeViewport, best)
        ? current
        : best
    ), order[0]);
    chosenCoords = candidateCoords(spotlight, safePopover, chosenPlacement);
  }

  return {
    mode: 'anchored',
    placement: chosenPlacement,
    top: clamp(
      chosenCoords.top,
      VIEWPORT_MARGIN,
      safeViewport.height - safePopover.height - VIEWPORT_MARGIN,
    ),
    left: clamp(
      chosenCoords.left,
      VIEWPORT_MARGIN,
      safeViewport.width - safePopover.width - VIEWPORT_MARGIN,
    ),
  };
}
```

- [ ] **Step 4: Run test and lint to verify pass**

Run from `frontend/`:
```powershell
npx vitest run src/tour/tourPositioning.test.js
npm run lint
```
Expected: All tests PASS and `npm run lint` exits 0 with 0 warnings.

- [ ] **Step 5: Commit Task 2**

```powershell
git add frontend/src/tour/tourPositioning.js frontend/src/tour/tourPositioning.test.js
git commit -m "feat(tour): add pure spotlight and popover positioning module"
```

---

### Task 3: `TourContext`, `TourOverlay` Portal Component & `tour.css`

**Files:**
- Create: `frontend/src/context/TourContext.jsx`
- Create: `frontend/src/components/tour/TourOverlay.jsx`
- Create: `frontend/src/styles/tour.css`
- Test: `frontend/src/components/tour/TourOverlay.rtl.test.jsx`

**Interfaces:**
- Consumes:
  - `useAuth()` from `frontend/src/context/AuthContext.jsx` (`{ user, loading, isAuthenticated, isAdmin }`)
  - `useLocation`, `useNavigate` from `react-router-dom`
  - `getTourSteps`, `doesPathMatchStep` from `frontend/src/tour/tourSteps.js`
  - `isTourCompleted`, `markTourCompleted` from `frontend/src/tour/tourStorage.js`
  - `isRectVisibleInViewport`, `computeSpotlightRect`, `computePopoverPosition` from `frontend/src/tour/tourPositioning.js`
- Produces:
  - `TourProvider`, `useTour` from `frontend/src/context/TourContext.jsx` returning `{ isOpen, stepIndex, totalSteps, currentStep, startTour, nextStep, prevStep, skipTour, finishTour }`
  - `TARGET_WAIT_TIMEOUT_MS` (`2500`), default export `TourOverlay` from `frontend/src/components/tour/TourOverlay.jsx`

- [ ] **Step 1: Write the failing RTL/jsdom tests for `TourContext` and `TourOverlay`**

Create `frontend/src/components/tour/TourOverlay.rtl.test.jsx`:
```jsx
// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as AuthContextModule from '../../context/AuthContext';
import { TourProvider, useTour } from '../../context/TourContext';
import { getTourStorageKey } from '../../tour/tourStorage';
import TourOverlay, { TARGET_WAIT_TIMEOUT_MS } from './TourOverlay';

function makeVisibleRect(overrides = {}) {
  return {
    top: 140,
    left: 100,
    right: 420,
    bottom: 200,
    width: 320,
    height: 60,
    x: 100,
    y: 140,
    toJSON() {
      return this;
    },
    ...overrides,
  };
}

function TourTriggerButton() {
  const { startTour } = useTour();
  return (
    <button type="button" data-tour="header-tour-btn" onClick={startTour}>
      Гід
    </button>
  );
}

function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="location-path">{location.pathname}</div>;
}

function DelayedWorkspacesHeader({ delayMs = 30 }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);

  if (!ready) {
    return <div>Завантаження...</div>;
  }
  return (
    <header data-tour="workspaces-header">
      <h2>Workspaces</h2>
    </header>
  );
}

describe('TourContext + TourOverlay RTL', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  function renderTourApp({
    authState = { user: { id: 10, username: 'teacher' }, loading: false, isAuthenticated: true, isAdmin: false },
    initialEntries = ['/'],
  } = {}) {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue(authState);
    return render(
      <MemoryRouter initialEntries={initialEntries}>
        <TourProvider>
          <TourTriggerButton />
          <LocationDisplay />
          <Routes>
            <Route path="/login" element={<div>Login</div>} />
            <Route
              path="/"
              element={(
                <div>
                  <nav data-tour="sidebar-nav">Sidebar</nav>
                  <div data-tour="chat-controls">Controls</div>
                  <form data-tour="chat-input">Input</form>
                  <a href="/profile" data-tour="header-profile">Profile</a>
                </div>
              )}
            />
            <Route
              path="/admin/dashboard"
              element={<aside data-tour="admin-nav">Admin Nav</aside>}
            />
            <Route
              path="/admin/workspaces"
              element={<DelayedWorkspacesHeader />}
            />
            <Route path="/admin/telegram-bots" element={<div data-tour="telegram-bots-header" />} />
            <Route path="/admin/chats" element={<div data-tour="chats-info-header" />} />
            <Route path="/admin/models" element={<div data-tour="models-header" />} />
          </Routes>
          <TourOverlay />
        </TourProvider>
      </MemoryRouter>,
    );
  }

  it('auto-launches once for new user, skips /login, and supports manual replay', () => {
    const loginRender = renderTourApp({ initialEntries: ['/login'] });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    loginRender.unmount();

    const firstRender = renderTourApp();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Крок 1 із 5')).toBeInTheDocument();
    expect(screen.getByText('Вітаємо у ZROZUMILOAI')).toBeInTheDocument();

    // Натискання backdrop не закриває тур
    const backdrop = document.querySelector('.tour-backdrop');
    expect(backdrop).not.toBeNull();
    fireEvent.click(backdrop);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Кнопка «Пропустити» закриває і зберігає у localStorage
    fireEvent.click(screen.getByRole('button', { name: 'Пропустити' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(localStorage.getItem(getTourStorageKey(10))).toBe('1');
    firstRender.unmount();

    // При повторному вході тур не відкривається автоматично
    renderTourApp();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Кнопка «Гід» відкриває тур з 1-го кроку
    fireEvent.click(screen.getByRole('button', { name: 'Гід' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Крок 1 із 5')).toBeInTheDocument();
  });

  it('navigates admin across lazy routes and anchors via MutationObserver', async () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
      if (this.hasAttribute?.('data-tour')) {
        return makeVisibleRect();
      }
      return makeVisibleRect({ top: 0, left: 0, width: 340, height: 220 });
    });

    renderTourApp({
      authState: { user: { id: 1, username: 'admin' }, loading: false, isAuthenticated: true, isAdmin: true },
    });

    expect(screen.getByText('Крок 1 із 8')).toBeInTheDocument();

    // Крок 2: чат (/)
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 2 із 8')).toBeInTheDocument();
    expect(screen.getByTestId('location-path')).toHaveTextContent('/');

    // Крок 3: адмін-дашборд (/admin/dashboard)
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 3 із 8')).toBeInTheDocument();
    expect(screen.getByTestId('location-path')).toHaveTextContent('/admin/dashboard');

    // Крок 4: Workspaces (/admin/workspaces) монтується асинхронно
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 4 із 8')).toBeInTheDocument();
    expect(screen.getByTestId('location-path')).toHaveTextContent('/admin/workspaces');

    const header = await screen.findByText('Workspaces');
    expect(header).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toHaveAttribute('data-tour-mode', 'anchored');
    });
    expect(document.querySelector('.tour-spotlight')).not.toBeNull();
  });

  it('supports keyboard ArrowRight, ArrowLeft, and Escape shortcuts', () => {
    renderTourApp();
    expect(screen.getByText('Крок 1 із 5')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(screen.getByText('Крок 2 із 5')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    expect(screen.getByText('Крок 1 із 5')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(localStorage.getItem(getTourStorageKey(10))).toBe('1');
  });

  it('falls back to centered card if target never mounts before timeout', () => {
    vi.useFakeTimers();
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: { id: 55, username: 'empty-user' },
      loading: false,
      isAuthenticated: true,
      isAdmin: false,
    });

    render(
      <MemoryRouter initialEntries={['/']}>
        <TourProvider>
          <Routes>
            <Route path="/" element={<div>Без workspace</div>} />
          </Routes>
          <TourOverlay />
        </TourProvider>
      </MemoryRouter>,
    );

    // Крок 1 -> Крок 2 ('sidebar-nav' відсутній у DOM)
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 2 із 5')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(TARGET_WAIT_TIMEOUT_MS + 50);
    });

    expect(screen.getByRole('dialog')).toHaveAttribute('data-tour-mode', 'centered');
    expect(document.querySelector('.tour-spotlight')).toBeNull();
  });

  it('completes cleanly on last step and closes immediately on logout', () => {
    const authMock = {
      user: { id: 19, username: 'u19' },
      loading: false,
      isAuthenticated: true,
      isAdmin: false,
    };
    const authSpy = vi.spyOn(AuthContextModule, 'useAuth').mockImplementation(() => authMock);

    const { rerender } = render(
      <MemoryRouter initialEntries={['/']}>
        <TourProvider>
          <TourTriggerButton />
          <TourOverlay />
        </TourProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Пройти всі 5 кроків до Завершити
    for (let i = 0; i < 4; i += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    }
    expect(screen.getByText('Крок 5 із 5')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Пропустити' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Завершити' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(localStorage.getItem(getTourStorageKey(19))).toBe('1');

    // Відкрити вручну та розлогінитись
    fireEvent.click(screen.getByRole('button', { name: 'Гід' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    authSpy.mockReturnValue({
      user: null,
      loading: false,
      isAuthenticated: false,
      isAdmin: false,
    });
    rerender(
      <MemoryRouter initialEntries={['/']}>
        <TourProvider>
          <TourTriggerButton />
          <TourOverlay />
        </TourProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from `frontend/`:
```powershell
npx vitest run src/components/tour/TourOverlay.rtl.test.jsx
```
Expected: FAIL because `TourContext.jsx` and `TourOverlay.jsx` do not exist.

- [ ] **Step 3: Implement `TourContext.jsx`, `TourOverlay.jsx`, and `tour.css`**

Create `frontend/src/context/TourContext.jsx`:
```jsx
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { doesPathMatchStep, getTourSteps } from '../tour/tourSteps';
import { isTourCompleted, markTourCompleted } from '../tour/tourStorage';

const TourContext = createContext(null);

export function TourProvider({ children }) {
  const { user, loading, isAuthenticated, isAdmin } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [isOpen, setIsOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const autoStartedUserRef = useRef(null);

  const userKey = user?.id ?? user?.username ?? null;
  const steps = useMemo(() => getTourSteps(Boolean(isAdmin)), [isAdmin]);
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

  const finishTour = useCallback(() => {
    setIsOpen(false);
    markTourCompleted(userKey);
  }, [userKey]);

  const skipTour = useCallback(() => {
    setIsOpen(false);
    markTourCompleted(userKey);
  }, [userKey]);

  const startTour = useCallback(() => {
    openAtStep(0);
  }, [openAtStep]);

  const nextStep = useCallback(() => {
    if (stepIndex >= totalSteps - 1) {
      finishTour();
      return;
    }
    openAtStep(stepIndex + 1);
  }, [stepIndex, totalSteps, finishTour, openAtStep]);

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
    if (autoStartedUserRef.current === userKey) {
      return;
    }
    autoStartedUserRef.current = userKey;
    if (!isTourCompleted(userKey)) {
      openAtStep(0);
    }
  }, [isAuthenticated, loading, userKey, location.pathname, openAtStep]);

  const value = useMemo(() => ({
    isOpen,
    stepIndex,
    totalSteps,
    currentStep,
    startTour,
    nextStep,
    prevStep,
    skipTour,
    finishTour,
  }), [
    isOpen,
    stepIndex,
    totalSteps,
    currentStep,
    startTour,
    nextStep,
    prevStep,
    skipTour,
    finishTour,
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

Create `frontend/src/components/tour/TourOverlay.jsx`:
```jsx
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { useTour } from '../../context/TourContext';
import {
  computePopoverPosition,
  computeSpotlightRect,
  isRectVisibleInViewport,
} from '../../tour/tourPositioning';

export const TARGET_WAIT_TIMEOUT_MS = 2500;

const DEFAULT_POPOVER_SIZE = { width: 340, height: 220 };

function getViewportSize() {
  return {
    width: window.innerWidth || document.documentElement.clientWidth || 1024,
    height: window.innerHeight || document.documentElement.clientHeight || 768,
  };
}

function areRectsEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.top === b.top
    && a.left === b.left
    && a.width === b.width
    && a.height === b.height
  );
}

function measureVisibleElement(selector) {
  const element = document.querySelector(selector);
  if (!element) {
    return { element: null, rect: null };
  }
  const raw = element.getBoundingClientRect();
  const viewport = getViewportSize();
  if (!isRectVisibleInViewport(raw, viewport)) {
    return { element, rect: null };
  }
  return {
    element,
    rect: {
      top: raw.top,
      left: raw.left,
      right: raw.right,
      bottom: raw.bottom,
      width: raw.width,
      height: raw.height,
    },
  };
}

function TourOverlay() {
  const {
    isOpen,
    stepIndex,
    totalSteps,
    currentStep,
    nextStep,
    prevStep,
    skipTour,
    finishTour,
  } = useTour();
  const location = useLocation();

  const [targetRect, setTargetRect] = useState(null);
  const [viewport, setViewport] = useState(() => (
    typeof window !== 'undefined' ? getViewportSize() : { width: 1280, height: 800 }
  ));
  const [popoverSize, setPopoverSize] = useState(DEFAULT_POPOVER_SIZE);

  const popoverRef = useRef(null);
  const previousFocusRef = useRef(null);
  const wasOpenRef = useRef(false);

  const updateTargetMeasurement = useCallback((selector, shouldScroll = false) => {
    const element = document.querySelector(selector);
    if (!element) {
      setTargetRect(null);
      return false;
    }
    if (shouldScroll && typeof element.scrollIntoView === 'function') {
      element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }
    const { rect } = measureVisibleElement(selector);
    setTargetRect((prev) => (areRectsEqual(prev, rect) ? prev : rect));
    return true;
  }, []);

  const currentPath = location.pathname;

  useEffect(() => {
    if (!isOpen || !currentStep || !currentPath) {
      setTargetRect(null);
      return undefined;
    }

    if (!currentStep.target) {
      setTargetRect(null);
      return undefined;
    }

    const selector = `[data-tour="${currentStep.target}"]`;
    let observer = null;
    let timeoutId = null;
    let settled = false;

    const handleViewportChange = () => {
      setViewport(getViewportSize());
      const { rect } = measureVisibleElement(selector);
      setTargetRect((prev) => (areRectsEqual(prev, rect) ? prev : rect));
    };

    if (updateTargetMeasurement(selector, true)) {
      settled = true;
    } else if (typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => {
        if (!settled && updateTargetMeasurement(selector, true)) {
          settled = true;
          if (timeoutId !== null) {
            window.clearTimeout(timeoutId);
            timeoutId = null;
          }
          observer?.disconnect();
          observer = null;
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      timeoutId = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          observer?.disconnect();
          observer = null;
          setTargetRect(null);
        }
      }, TARGET_WAIT_TIMEOUT_MS);
    }

    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);

    return () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      observer?.disconnect();
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [isOpen, currentStep, currentPath, updateTargetMeasurement]);

  useLayoutEffect(() => {
    if (!isOpen || !currentStep || !popoverRef.current) {
      return;
    }
    const measured = popoverRef.current.getBoundingClientRect();
    const nextSize = {
      width: measured.width > 0 ? measured.width : DEFAULT_POPOVER_SIZE.width,
      height: measured.height > 0 ? measured.height : DEFAULT_POPOVER_SIZE.height,
    };
    setPopoverSize((prev) => (
      prev.width === nextSize.width && prev.height === nextSize.height ? prev : nextSize
    ));
  }, [isOpen, currentStep, targetRect, viewport]);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      previousFocusRef.current = document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
      wasOpenRef.current = true;
      popoverRef.current?.focus({ preventScroll: true });
      return;
    }
    if (!isOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      const prevEl = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prevEl && document.body.contains(prevEl) && typeof prevEl.focus === 'function') {
        prevEl.focus({ preventScroll: true });
      }
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        skipTour();
        return;
      }
      const target = event.target;
      const isEditingText = target instanceof HTMLElement && (
        target.tagName === 'INPUT'
        || target.tagName === 'TEXTAREA'
        || target.tagName === 'SELECT'
        || target.isContentEditable
      );
      if (isEditingText) {
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        nextStep();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        prevStep();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, skipTour, nextStep, prevStep]);

  const position = useMemo(() => computePopoverPosition(
    targetRect,
    popoverSize,
    viewport,
    currentStep?.placement || 'bottom',
  ), [targetRect, popoverSize, viewport, currentStep?.placement]);

  const spotlightRect = useMemo(() => (
    position.mode === 'anchored' ? computeSpotlightRect(targetRect) : null
  ), [position.mode, targetRect]);

  if (!isOpen || !currentStep || typeof document === 'undefined') {
    return null;
  }

  const isLastStep = stepIndex >= totalSteps - 1;
  const progressPercent = totalSteps > 0
    ? Math.round(((stepIndex + 1) / totalSteps) * 100)
    : 0;

  return createPortal(
    <div className="tour-layer">
      <div
        className={position.mode === 'centered' ? 'tour-backdrop' : 'tour-click-shield'}
        aria-hidden="true"
      />

      {spotlightRect && (
        <div
          className="tour-spotlight"
          aria-hidden="true"
          style={{
            top: `${spotlightRect.top}px`,
            left: `${spotlightRect.left}px`,
            width: `${spotlightRect.width}px`,
            height: `${spotlightRect.height}px`,
          }}
        />
      )}

      <div
        ref={popoverRef}
        className={`tour-popover tour-popover--${position.mode}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-step-title"
        aria-describedby="tour-step-desc"
        data-tour-mode={position.mode}
        data-tour-step={currentStep.id}
        tabIndex={-1}
        style={{
          top: `${position.top}px`,
          left: `${position.left}px`,
        }}
      >
        <div className="tour-popover__header">
          <span className="tour-popover__counter">
            Крок {stepIndex + 1} із {totalSteps}
          </span>
          <button
            type="button"
            className="tour-popover__close"
            onClick={skipTour}
            aria-label="Закрити тур"
            title="Закрити тур"
          >
            ×
          </button>
        </div>

        <div className="tour-popover__progress" aria-hidden="true">
          <div
            className="tour-popover__progress-bar"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        <h3 id="tour-step-title" className="tour-popover__title">
          {currentStep.title}
        </h3>
        <p id="tour-step-desc" className="tour-popover__description">
          {currentStep.description}
        </p>

        <div className="tour-popover__footer">
          <div className="tour-popover__footer-left">
            {!isLastStep && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={skipTour}
              >
                Пропустити
              </button>
            )}
          </div>
          <div className="tour-popover__footer-actions">
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={prevStep}
              disabled={stepIndex === 0}
            >
              Назад
            </button>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={isLastStep ? finishTour : nextStep}
            >
              {isLastStep ? 'Завершити' : 'Далі'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default TourOverlay;
```

Create `frontend/src/styles/tour.css`:
```css
/* Interactive Product Tour Overlay & Header Trigger */

.header__tour-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  height: 2.25rem;
  padding: 0 0.75rem;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius);
  background: var(--btn-ghost-bg);
  color: var(--color-text);
  font-family: var(--font);
  font-size: 0.875rem;
  font-weight: 500;
  cursor: pointer;
  transition: all var(--transition);
}

.header__tour-btn:hover {
  background: var(--btn-ghost-hover);
  border-color: color-mix(in srgb, var(--color-primary) 35%, transparent);
  color: var(--color-primary);
}

.header__tour-btn:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.tour-layer {
  position: fixed;
  inset: 0;
  z-index: 2000;
  pointer-events: none;
}

.tour-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2000;
  background: rgba(15, 23, 42, 0.54);
  backdrop-filter: blur(2px);
  -webkit-backdrop-filter: blur(2px);
  pointer-events: auto;
}

.tour-click-shield {
  position: fixed;
  inset: 0;
  z-index: 2000;
  background: transparent;
  pointer-events: auto;
}

.tour-spotlight {
  position: fixed;
  z-index: 2000;
  border-radius: var(--radius);
  border: 2px solid var(--color-primary);
  box-shadow:
    0 0 0 9999px rgba(15, 23, 42, 0.56),
    0 0 0 4px var(--color-primary-soft);
  pointer-events: none;
  transition:
    top 0.22s ease,
    left 0.22s ease,
    width 0.22s ease,
    height 0.22s ease;
}

.tour-popover {
  position: fixed;
  z-index: 2001;
  width: min(360px, calc(100vw - 24px));
  padding: 1.125rem 1.25rem;
  background: var(--color-surface-solid);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow);
  color: var(--color-text);
  pointer-events: auto;
  outline: none;
}

.tour-popover__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.5rem;
}

.tour-popover__counter {
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--color-primary);
}

.tour-popover__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.75rem;
  height: 1.75rem;
  border: none;
  border-radius: var(--radius);
  background: transparent;
  color: var(--color-text-muted);
  font-size: 1.25rem;
  line-height: 1;
  cursor: pointer;
  transition: background var(--transition), color var(--transition);
}

.tour-popover__close:hover {
  background: var(--color-primary-soft);
  color: var(--color-text);
}

.tour-popover__progress {
  width: 100%;
  height: 4px;
  border-radius: 999px;
  background: var(--color-border-subtle);
  overflow: hidden;
  margin-bottom: 0.875rem;
}

.tour-popover__progress-bar {
  height: 100%;
  border-radius: 999px;
  background: var(--color-primary);
  transition: width 0.22s ease;
}

.tour-popover__title {
  font-size: 1.0625rem;
  font-weight: 700;
  color: var(--color-text);
  margin-bottom: 0.375rem;
}

.tour-popover__description {
  font-size: 0.9rem;
  line-height: 1.5;
  color: var(--color-text-muted);
  margin-bottom: 1.125rem;
}

.tour-popover__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding-top: 0.75rem;
  border-top: 1px solid var(--color-border-subtle);
}

.tour-popover__footer-left,
.tour-popover__footer-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

@media (max-width: 640px) {
  .header__tour-btn {
    padding: 0 0.625rem;
    font-size: 0.8125rem;
  }

  .tour-popover {
    width: calc(100vw - 24px);
    padding: 1rem;
  }
}

@media (prefers-reduced-transparency: reduce) {
  .tour-backdrop {
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    background: rgba(15, 23, 42, 0.72);
  }

  .tour-popover {
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .tour-spotlight,
  .tour-popover__progress-bar {
    transition: none;
  }
}
```

- [ ] **Step 4: Run RTL tests and lint to verify pass**

Run from `frontend/`:
```powershell
npx vitest run src/components/tour/TourOverlay.rtl.test.jsx
npm run lint
```
Expected: All RTL tests PASS and `npm run lint` exits 0 with 0 warnings.

- [ ] **Step 5: Commit Task 3**

```powershell
git add frontend/src/context/TourContext.jsx frontend/src/components/tour/TourOverlay.jsx frontend/src/styles/tour.css frontend/src/components/tour/TourOverlay.rtl.test.jsx
git commit -m "feat(tour): implement TourContext, TourOverlay portal, and tour styles"
```

---

### Task 4: Integrate `data-tour` Hooks, Header `Гід` Button & App Entrypoint

**Files:**
- Create: `frontend/src/components/icons/TourIcon.jsx`
- Modify: `frontend/src/components/Layout.jsx:1-91`
- Modify: `frontend/src/pages/ChatPage.jsx:384`
- Modify: `frontend/src/components/chat/ChatInput.jsx:78`
- Modify: `frontend/src/components/AdminLayout.jsx:16`
- Modify: `frontend/src/pages/WorkspacesPage.jsx:19`
- Modify: `frontend/src/pages/TelegramBotsPage.jsx:289`
- Modify: `frontend/src/pages/WorkspaceChatsPage.jsx:311`
- Modify: `frontend/src/pages/ModelsPage.jsx:95`
- Modify: `frontend/src/main.jsx:1-31`
- Test: `frontend/src/components/tour/TourIntegration.rtl.test.jsx`

**Interfaces:**
- Consumes: `useTour` and `TourProvider` from `frontend/src/context/TourContext.jsx`, `TourOverlay` from `frontend/src/components/tour/TourOverlay.jsx`.
- Produces: complete live integration in header, sidebar, chat, admin panel, and `main.jsx`.

- [ ] **Step 1: Write the failing RTL integration test across real components**

Create `frontend/src/components/tour/TourIntegration.rtl.test.jsx`:
```jsx
// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as AuthContextModule from '../../context/AuthContext';
import * as ChatContextModule from '../../context/ChatContext';
import { TourProvider } from '../../context/TourContext';
import * as WorkspaceContextModule from '../../context/WorkspaceContext';
import { markTourCompleted } from '../../tour/tourStorage';
import AdminLayout from '../AdminLayout';
import ChatInput from '../chat/ChatInput';
import Layout from '../Layout';
import TourOverlay from './TourOverlay';

describe('Product Tour integration across Layout, AdminLayout, and ChatInput', () => {
  beforeEach(() => {
    localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('wires data-tour targets and launches tour via header Гід button', () => {
    // Позначаємо тур пройденим, щоб перевірити саме ручний запуск кнопкою «Гід»
    markTourCompleted(1);

    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: { id: 1, username: 'admin' },
      loading: false,
      isAuthenticated: true,
      isAdmin: true,
    });
    vi.spyOn(ChatContextModule, 'useChats').mockReturnValue({
      chats: [],
      loading: false,
    });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [],
      loading: false,
    });

    render(
      <MemoryRouter initialEntries={['/']}>
        <TourProvider>
          <Routes>
            <Route path="/" element={<Layout />}>
              <Route
                index
                element={<ChatInput input="" setInput={() => {}} onSubmit={() => {}} />}
              />
              <Route path="admin" element={<AdminLayout />}>
                <Route path="dashboard" element={<div>Dashboard</div>} />
              </Route>
            </Route>
          </Routes>
          <TourOverlay />
        </TourProvider>
      </MemoryRouter>,
    );

    expect(document.querySelector('[data-tour="sidebar-nav"]')).not.toBeNull();
    expect(document.querySelector('[data-tour="header-profile"]')).not.toBeNull();
    expect(document.querySelector('[data-tour="chat-input"]')).not.toBeNull();
    const guideBtn = document.querySelector('[data-tour="header-tour-btn"]');
    expect(guideBtn).not.toBeNull();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(guideBtn);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Крок 1 із 8')).toBeInTheDocument();

    // Крок 2 -> Чат
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 2 із 8')).toBeInTheDocument();

    // Крок 3 -> Адмін-навігація (/admin/dashboard)
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 3 із 8')).toBeInTheDocument();
    expect(document.querySelector('[data-tour="admin-nav"]')).not.toBeNull();
  });
});
```

- [ ] **Step 2: Run integration test to verify it fails**

Run from `frontend/`:
```powershell
npx vitest run src/components/tour/TourIntegration.rtl.test.jsx
```
Expected: FAIL because `Layout.jsx` does not yet render `data-tour="header-tour-btn"`, `data-tour="sidebar-nav"`, `data-tour="header-profile"`, etc.

- [ ] **Step 3: Create `TourIcon.jsx` and add hooks + `TourProvider` across components**

Create `frontend/src/components/icons/TourIcon.jsx`:
```jsx
function TourIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

export default TourIcon;
```

In `frontend/src/components/Layout.jsx`:
- Import `useTour` and `TourIcon` (after `ProfileIcon` import around line 8):
```jsx
import { useTour } from '../context/TourContext';
import TourIcon from './icons/TourIcon';
```
- Call `const { startTour } = useTour();` inside `Layout()` alongside `useAuth()`.
- Update `.header__user` (around lines 72–82):
```jsx
          <div className="header__user">
            <span className="header__username">{user?.username}</span>
            <button
              type="button"
              className="header__tour-btn"
              onClick={startTour}
              data-tour="header-tour-btn"
              aria-label="Інтерактивний гід"
              title="Запустити інтерактивний гід"
            >
              <TourIcon />
              <span>Гід</span>
            </button>
            <NavLink
              to="/profile"
              className={`header__profile-btn${isProfileSection ? ' header__profile-btn--active' : ''}`}
              data-tour="header-profile"
              aria-label="Налаштування профілю"
              title="Налаштування профілю"
            >
              <ProfileIcon />
            </NavLink>
          </div>
```
- Add `data-tour="sidebar-nav"` on `<nav>` (around line 87):
```jsx
        <nav
          className={`sidebar ${menuOpen ? 'sidebar--open' : ''}`}
          aria-label="Головна навігація"
          data-tour="sidebar-nav"
        >
```

Add single `data-tour` attributes in existing views:
- `frontend/src/pages/ChatPage.jsx` line 384:
```jsx
        <div className="chat-controls" data-tour="chat-controls">
```
- `frontend/src/components/chat/ChatInput.jsx` line 78:
```jsx
    <form className="chat-input" onSubmit={handleSubmit} data-tour="chat-input">
```
- `frontend/src/components/AdminLayout.jsx` line 16:
```jsx
      <aside className="admin-shell__nav" aria-label="Адміністрування" data-tour="admin-nav">
```
- `frontend/src/pages/WorkspacesPage.jsx` line 19:
```jsx
      <header className="page__header page__header--row" data-tour="workspaces-header">
```
- `frontend/src/pages/TelegramBotsPage.jsx` line 289:
```jsx
      <header className="page__header page__header--row" data-tour="telegram-bots-header">
```
- `frontend/src/pages/WorkspaceChatsPage.jsx` line 311:
```jsx
      <header className="page__header page__header--row" data-tour="chats-info-header">
```
- `frontend/src/pages/ModelsPage.jsx` line 95:
```jsx
      <header className="page__header" data-tour="models-header">
```

Update `frontend/src/main.jsx`:
```jsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import TourOverlay from './components/tour/TourOverlay';
import { AuthProvider } from './context/AuthContext';
import { ChatProvider } from './context/ChatContext';
import { ThemeProvider } from './context/ThemeContext';
import { TourProvider } from './context/TourContext';
import { WorkspaceProvider } from './context/WorkspaceContext';
import { applyThemeVars, loadThemeState, resolveThemeVars } from './themes/presets';
import './styles/index.css';
import './styles/chat.css';
import './styles/markdown.css';
import './styles/analytics.css';
import './styles/tour.css';

applyThemeVars(resolveThemeVars(loadThemeState()));

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <WorkspaceProvider>
            <ChatProvider>
              <TourProvider>
                <App />
                <TourOverlay />
              </TourProvider>
            </ChatProvider>
          </WorkspaceProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
```

- [ ] **Step 4: Run full frontend verification gates**

Run from `frontend/`:
```powershell
npm run lint
npm test
npm run build
```
Run from repo root:
```powershell
git diff frontend/package.json
```
Expected:
- `npm run lint` exits 0 with 0 errors and 0 warnings.
- `npm test` runs all test files (existing 36 + 5 new tour test files) and exits 0.
- `npm run build` completes Vite production build cleanly.
- `git diff frontend/package.json` produces empty output (0 new dependencies).

- [ ] **Step 5: Commit Task 4**

```powershell
git add frontend/src/components/icons/TourIcon.jsx frontend/src/components/Layout.jsx frontend/src/pages/ChatPage.jsx frontend/src/components/chat/ChatInput.jsx frontend/src/components/AdminLayout.jsx frontend/src/pages/WorkspacesPage.jsx frontend/src/pages/TelegramBotsPage.jsx frontend/src/pages/WorkspaceChatsPage.jsx frontend/src/pages/ModelsPage.jsx frontend/src/main.jsx frontend/src/components/tour/TourIntegration.rtl.test.jsx
git commit -m "feat(tour): wire header guide button, data-tour hooks, and TourProvider"
```
