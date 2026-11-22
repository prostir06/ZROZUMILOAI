# Дизайн інтерактивного продуктового туру (Product Tour)

**Date:** 2026-11-22  
**Status:** Approved for Spec Review  
**Scope:** Frontend (`frontend/src/tour/`, `frontend/src/context/TourContext.jsx`, `frontend/src/components/tour/TourOverlay.jsx`, `frontend/src/styles/tour.css`, `frontend/src/main.jsx`, `frontend/src/components/Layout.jsx`, `frontend/src/components/AdminLayout.jsx`, `frontend/src/pages/ChatPage.jsx`, `frontend/src/components/chat/ChatInput.jsx`, `frontend/src/pages/WorkspacesPage.jsx`, `frontend/src/pages/TelegramBotsPage.jsx`, `frontend/src/pages/WorkspaceChatsPage.jsx`, `frontend/src/pages/ModelsPage.jsx`)

---

## 1. Мета, вимоги та обраний підхід

Додати у веб-інтерфейс **ZROZUMILOAI** вбудований інтерактивний продуктовий тур (Product Tour), який знайомить нових користувачів і адміністраторів із ключовими можливостями платформи безпосередньо в реальному інтерфейсі.

### Підтверджені вимоги
1. **Рольова персоналізація сценаріїв:**
   - **Звичайний користувач (`!isAdmin`):** короткий сфокусований тур чатом із **5 кроків**.
   - **Адміністратор (`isAdmin === true`):** розширений багатосторінковий тур із **8 кроків**, що охоплює чат і ключові розділи адмін-панелі.
2. **Тригери запуску та збереження прогресу:**
   - **Автоматичний запуск:** один раз під час першої авторизованої сесії користувача, якщо тур ще не пройдено і користувач не перебуває на `/login` або `/register`.
   - **Ручний перезапуск:** у будь-який момент через компактну кнопку **`Гід`** у верхній панелі навігації (`.header__user`).
   - **Збереження стану:** у `localStorage` браузера з прив'язкою до версії туру та ідентифікатора користувача (`zrozumiloai_tour_completed_<version>_<userId>`).
3. **Багатосторінкова навігація:**
   - Натискання «Далі» / «Назад» (або `ArrowRight` / `ArrowLeft`) автоматично переводить користувача на маршрут наступного кроку через React Router (`useNavigate`), чекає монтування цільового елемента (`[data-tour="..."]`, включно з `React.lazy()`-сторінками адмінки) і підсвічує реальний елемент інтерфейсу.
4. **Обраний технічний підхід (Підхід A — власний легкий рушій):**
   - `TourContext` + `TourOverlay` (через `ReactDOM.createPortal(..., document.body)`) + чисті модулі кроків, позиціонування та збереження стану.
   - **0 нових npm-залежностей**: зберігається поточний статус `npm audit --omit=dev` (0 вразливостей) та сумісність із політикою ліцензій у CI, повна підтримка React 18.3, React Router 7.18, `React.lazy()`, CSS-змінних теми, ESLint 9 (`--max-warnings=0`) та Vitest/RTL.

### Межі рішення (Non-Goals / YAGNI)
- Жодних змін бекенду, моделей БД, міграцій або нових REST-ендпоінтів.
- Жодних сторонніх тур-бібліотек (`react-joyride`, `driver.js`, `shepherd.js`).
- Жодного автоматичного заповнення/відправки форм, створення тестових ботів/воркспейсів або надсилання реальних повідомлень у чат під час туру.
- Жодної аналітики/телеметрії проходження туру.

---

## 2. Сценарії туру та UX-поведінка

### 2.1. Сценарій для звичайного користувача (`USER_TOUR_STEPS`, 5 кроків)

| № | `id` | Заголовок (`title`) | Ціль (`target` / `data-tour`) | Позиція (`placement`) | Маршрут (`route`) | `matchPrefixes` | Зміст підказки (`description`) |
|---|---|---|---|---|---|---|---|
| 1 | `user-welcome` | Вітаємо у ZROZUMILOAI | `null` (центрована картка) | `'center'` | `'/'` | `['/', '/workspace/', '/chat/']` | Короткий гід робочим середовищем: де шукати курси, обирати модель, вести діалог із RAG-джерелами та керувати темою. |
| 2 | `user-sidebar` | Робочі простори та чати | `'sidebar-nav'` | `'right'` | `'/'` | `['/', '/workspace/', '/chat/']` | У бічній панелі зібрані призначені вам workspace із моделями та збережена історія ваших діалогів. |
| 3 | `user-chat-controls` | Модель і керування чатом | `'chat-controls'` | `'bottom'` | `'/'` | `['/', '/workspace/', '/chat/']` | Перемикайте доступну модель у поточному workspace або очищуйте / видаляйте діалог в один клік. |
| 4 | `user-chat-input` | Спілкування, джерела та оцінки | `'chat-input'` | `'top'` | `'/'` | `['/', '/workspace/', '/chat/']` | Вводьте запит (`Enter` — надіслати, `Shift+Enter` — новий рядок). Під відповідями доступні цитати RAG-документів, оцінки 👍/👎 і кнопка «Покликати людину». |
| 5 | `user-profile` | Профіль, тема і повтор гіда | `'header-profile'` | `'bottom'` | `null` | `[]` | Тут налаштовуються тема оформлення та пароль. Щоб переглянути цей гід знову, натисніть кнопку «Гід» у шапці. |

### 2.2. Сценарій для адміністратора (`ADMIN_TOUR_STEPS`, 8 кроків)

| № | `id` | Заголовок (`title`) | Ціль (`target` / `data-tour`) | Позиція (`placement`) | Маршрут (`route`) | `matchPrefixes` | Зміст підказки (`description`) |
|---|---|---|---|---|---|---|---|
| 1 | `admin-welcome` | Режим адміністратора ZROZUMILOAI | `null` (центрована картка) | `'center'` | `'/'` | `['/', '/workspace/', '/chat/']` | Знайомство з платформою: тестування моделей у чаті, моніторинг сервісів, керування workspaces, ботами Telegram та аналітикою. |
| 2 | `admin-chat` | Тестовий чат без обмежень | `'chat-input'` | `'top'` | `'/'` | `['/', '/workspace/', '/chat/']` | Адміністратор може обирати будь-який workspace або тестувати моделі напряму, перевіряючи відповіді й RAG-джерела. |
| 3 | `admin-dashboard` | Огляд системи та здоров'я | `'admin-nav'` | `'right'` | `'/admin/dashboard'` | `['/admin/dashboard']` | На панелі огляду зібрані статуси API, Ollama, Celery Worker, Telegram Poller, RAG-індексації та кількість запитів на передачу людині. |
| 4 | `admin-workspaces` | Workspaces, RAG та аналітика | `'workspaces-header'` | `'bottom'` | `'/admin/workspaces'` | `['/admin/workspaces']` | Створюйте робочі простори, налаштовуйте системний промпт, завантажуйте документи бази знань, переглядайте часову аналітику й прогалини знань. |
| 5 | `admin-telegram-bots` | Інтеграція з Telegram | `'telegram-bots-header'` | `'bottom'` | `'/admin/telegram-bots'` | `['/admin/telegram-bots']` | Підключайте токен бота, перевіряйте з'єднання та прив'язуйте бота до потрібного workspace без перезапуску сервісів. |
| 6 | `admin-chats-info` | Журнал чатів і експорт | `'chats-info-header'` | `'bottom'` | `'/admin/chats'` | `['/admin/chats']` | Фільтруйте звернення за каналом (Web, Telegram, Widget), датою, оцінками чи handoff, проводьте LLM-аналіз та експортуйте датасети. |
| 7 | `admin-models` | Моделі Ollama | `'models-header'` | `'bottom'` | `'/admin/models'` | `['/admin/models']` | Завантажуйте й керуйте локальними чат- та embedding-моделями Ollama безпосередньо з веб-інтерфейсу. |
| 8 | `admin-finish` | Тур завжди під рукою | `'header-tour-btn'` | `'bottom'` | `null` | `[]` | Тур завершено! За потреби ви завжди можете повторно запустити його кнопкою «Гід» у верхній панелі. |

### 2.3. Правила поведінки та UX-деталі
- **Індикатор прогресу:** у картці туру відображається текст **`Крок X із N`** (де `X = stepIndex + 1`, `N = steps.length`) і лінійна прогрес-смуга (`width: (X / N) * 100%`).
- **Керування карткою:**
  - Кнопка закриття **`×`** (`aria-label="Закрити тур"`) у правому верхньому куті картки.
  - Кнопка **`Пропустити`** у футері зліва (відображається на кроках `0 .. N - 2`; на останньому кроці прихована, щоб не дублювати кнопку «Завершити»).
  - Кнопка **`Назад`** (вимкнена через `disabled` на першому кроці `stepIndex === 0`, щоб не зсувати макет кнопок).
  - Основна кнопка **`Далі`** (на останньому кроці — **`Завершити`**).
- **Клавіатурна навігація:** під час активного туру обробляються:
  - `ArrowRight` → перехід до наступного кроку (або завершення на останньому кроці);
  - `ArrowLeft` → повернення на попередній крок (якщо `stepIndex > 0`);
  - `Escape` → закриття й збереження туру як пройденого.
- **Клік по затемненому фону (backdrop):** навмисно **не** закриває тур, щоб випадковий клік повз картку не переривав багатокрокову екскурсію. Закриття можливе лише явно («Пропустити», «Завершити», `×` або `Escape`).
- **Логіка маршрутизації (`doesPathMatchStep`):**
  - Якщо `step.route === null`, навігація не виконується (крок рендериться поверх поточної сторінки).
  - Якщо `step.route` задано, перехід на `navigate(step.route)` відбувається **лише тоді**, коли поточний `location.pathname` не підпадає під `step.matchPrefixes`:
    - для `'/'` перевіряється точний збіг `pathname === '/'`;
    - для префіксів із кінцевим `/` (наприклад, `'/workspace/'`, `'/chat/'`) перевіряється `pathname.startsWith(prefix)`;
    - для точних маршрутів адмін-панелі (`'/admin/dashboard'` тощо) перевіряється `pathname === prefix || pathname.startsWith(`${prefix}/`)`.
  - Це гарантує, що користувач, який уже перебуває в `/workspace/3` або `/chat/42`, при запуску туру залишається у своєму робочому чаті, не втрачаючи контекст.

---

## 3. Архітектура модулів та інтерфейси

Усі нові модулі групуються у `frontend/src/tour/`, `frontend/src/context/`, `frontend/src/components/tour/` та `frontend/src/styles/` із чітким розділенням на чисту логіку (тестується в Node без DOM) і React-інтеграцію (тестується в RTL/jsdom).

### 3.1. `frontend/src/tour/tourSteps.js`
- Експортує константи та функції:
  - `export const TOUR_VERSION = 'v1';` — при суттєвому оновленні UI достатньо збільшити версію до `'v2'`, щоб тур автоматично показався користувачам із новими підказками.
  - `export const USER_TOUR_STEPS = [...]` (5 кроків).
  - `export const ADMIN_TOUR_STEPS = [...]` (8 кроків).
  - `export function getTourSteps(isAdmin)` — повертає `isAdmin ? ADMIN_TOUR_STEPS : USER_TOUR_STEPS`.
  - `export function doesPathMatchStep(pathname, step)` — повертає `true`, якщо перехід на `step.route` не потрібен.

### 3.2. `frontend/src/tour/tourStorage.js`
- Ізольована робота з `localStorage` у форматі `zrozumiloai_tour_completed_${version}_${userId}`:
  - `export function getTourStorageKey(userId, version = TOUR_VERSION)` — повертає `null`, якщо `userId === null || userId === undefined || userId === ''`, інакше рядок ключа.
  - `export function isTourCompleted(userId, version = TOUR_VERSION)` — повертає `boolean` (`localStorage.getItem(key) === '1'`).
  - `export function markTourCompleted(userId, version = TOUR_VERSION)` — записує `'1'` у `localStorage`.
  - `export function resetTourCompletion(userId, version = TOUR_VERSION)` — видаляє ключ із `localStorage`.
- **Надійність:** кожна функція перевіряє наявність `typeof localStorage !== 'undefined'` та обгортає операцію в `try/catch` із `console.warn(...)` (ідентично до підходу у [presets.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/themes/presets.js) — UI ніколи не падає при блокуванні сховища).

### 3.3. `frontend/src/tour/tourPositioning.js`
Чистий геометричний модуль без залежності від DOM API (`document`/`window`):
- Константи:
  - `MOBILE_BREAKPOINT = 640`
  - `SPOTLIGHT_PADDING = 8`
  - `POPOVER_GAP = 12`
  - `VIEWPORT_MARGIN = 12`
- Функції:
  - `isRectVisibleInViewport(rect, viewport)` — повертає `true`, лише якщо `rect` має `width > 0`, `height > 0` та перетинається з видимим вікном (`rect.right > 0 && rect.left < viewport.width && rect.bottom > 0 && rect.top < viewport.height`).
  - `computeSpotlightRect(targetRect, padding = SPOTLIGHT_PADDING)` — повертає `{ top, left, width, height }` із врахуванням відступів (від'ємні координати обмежуються лише на рівні позиціонування поповера, тоді як підсвітка точно повторює контур елемента + padding).
  - `computePopoverPosition(targetRect, popoverSize, viewport, preferredPlacement = 'bottom')`:
    - Якщо `!targetRect` або `preferredPlacement === 'center'` або `viewport.width < MOBILE_BREAKPOINT`, повертає `{ mode: 'centered', top, left, placement: 'center' }` із центруванням поповера в межах `viewport` (із затисканням до `VIEWPORT_MARGIN`).
    - Інакше перевіряє пріоритетну сторону (`preferredPlacement`) та резервну послідовність напрямків (авто-фліп: `bottom ↔ top`, `right ↔ left`), обираючи перший варіант, який вміщується в межах `viewport` з урахуванням `VIEWPORT_MARGIN` і `POPOVER_GAP`.
    - Якщо жодна зі сторін не вміщується без перекриття, обирає сторону з найбільшим доступним простором та затискає (`clamp`) координати `top` / `left` у `[VIEWPORT_MARGIN, viewportSize - popoverDimension - VIEWPORT_MARGIN]`. Повертає `{ mode: 'anchored', top, left, placement }`.

### 3.4. `frontend/src/context/TourContext.jsx`
- Підключається у [main.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/main.jsx) усередині `<ChatProvider>` (що знаходиться всередині `<BrowserRouter>` та `<AuthProvider>`), тому має доступ до `useAuth()`, `useLocation()`, `useNavigate()`.
- Експортує `TourProvider` і хук `useTour()`.
- Значення контексту (мемоізоване через `useMemo`):
  - `isOpen` (`boolean`)
  - `stepIndex` (`number`)
  - `totalSteps` (`number`)
  - `currentStep` (`object | null`)
  - `startTour()` — запускає тур з кроку `0`, закриваючи попередній стан при потребі; якщо поточний крок вимагає іншого маршруту, виконує `navigate(step.route)`.
  - `nextStep()` — переходить до `stepIndex + 1` (і при потребі робить `navigate`) або викликає `finishTour()`, якщо це останній крок.
  - `prevStep()` — повертається до `stepIndex - 1` (і при потребі робить `navigate`).
  - `skipTour()` / `finishTour()` — закривають тур і викликають `markTourCompleted(userKey)` (де `userKey = user?.id ?? user?.username`).
- **Логіка автозапуску та життєвого циклу:**
  - `useEffect` відстежує `(isAuthenticated, authLoading, userKey, isAdmin, location.pathname)`:
    - Якщо `!isAuthenticated`: негайно закриває активний тур (`setIsOpen(false)`) та скидає `autoStartedUserRef` (щоб новий користувач після перелогіну міг отримати власну автоперевірку).
    - Якщо `authLoading || !isAuthenticated || !userKey`: нічого не запускає.
    - Якщо `location.pathname.startsWith('/login') || location.pathname.startsWith('/register')`: очікує завершення редиректу на основний додаток.
    - Якщо `autoStartedUserRef.current !== userKey`: запам'ятовує `userKey` в `ref` і перевіряє `!isTourCompleted(userKey)`. Якщо тур іще не пройдено — відкриває його з кроку `0`.

### 3.5. `frontend/src/components/tour/TourOverlay.jsx`
- Якщо `!isOpen || !currentStep`, не рендерить нічого (`return null`).
- Рендериться через `createPortal(..., document.body)` у декларативний оверлей поверх усього додатку.
- **Пошук та асинхронне очікування цілі (`[data-tour="<target>"]`):**
  - При зміні `(isOpen, currentStep, location.pathname)`:
    1. Якщо `!currentStep.target`, одразу встановлює `targetRect = null` (центрована картка).
    2. Інакше шукає `document.querySelector('[data-tour="' + currentStep.target + '"]')`.
    3. Якщо елемент іще не змонтований (наприклад, під час завантаження `React.lazy()`-сторінки в [App.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/App.jsx)), підписується на `MutationObserver(document.body, { childList: true, subtree: true })` з таймаутом **2500 мс** (`TARGET_WAIT_TIMEOUT_MS = 2500`).
    4. Коли елемент знайдено, зупиняє спостерігач і таймаут, перевіряє `typeof element.scrollIntoView === 'function'` і викликає `element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })`, після чого вимірює `getBoundingClientRect()`.
    5. Якщо `isRectVisibleInViewport(rect, viewport)` повертає `false` (або минув таймаут 2500 мс), встановлює `targetRect = null` і рендерить крок у центрованому режимі.
  - Підписується на `window.addEventListener('resize', measureTarget)` та `window.addEventListener('scroll', measureTarget, true)` і оновлює координати лише за фактичної зміни геометрії (без зайвих ре-рендерів і з детермінованою поведінкою в jsdom-тестах), щоб підсвітка та поповер не зсувалися при прокрутці або зміні розміру вікна.
  - Вимірює фактичні розміри поповера через `popoverRef` і обчислює `{ mode, top, left, placement }` через `computePopoverPosition(...)`.
- **Доступність (a11y) і керування фокусом:**
  - Діалог має `role="dialog"`, `aria-modal="true"`, `aria-labelledby="tour-step-title"`, `aria-describedby="tour-step-desc"`.
  - При відкритті зберігається `document.activeElement` у `previousFocusRef` і фокус переноситься всередину діалогу (`popoverRef.current?.focus({ preventScroll: true })`). При закритті фокус повертається на попередній елемент (якщо він ще в `document.body`).
  - Глобальний обробник `keydown` (`Escape` → `skipTour()`, `ArrowRight` → `nextStep()`, `ArrowLeft` → `prevStep()`), із пропуском стрілок, якщо фокус раптом перебуває на текстовому полі.

### 3.6. `frontend/src/styles/tour.css`
- Імпортується в [main.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/main.jsx) поруч із рештою стилів.
- Повторно використовує змінні тем із [base.css](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/styles/base.css) та [presets.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/themes/presets.js):
  - `.tour-backdrop` (`position: fixed; inset: 0; z-index: 2000;`) — легке затемнення `rgba(15, 23, 42, 0.52)`, коли ціль відсутня (центрований режим).
  - `.tour-spotlight` (`position: fixed; z-index: 2000; border-radius: var(--radius); pointer-events: none;`) — обвідка `2px solid var(--color-primary)` і великий зовнішній `box-shadow: 0 0 0 9999px rgba(15, 23, 42, 0.56)`, який створює ефект вирізу підсвітки навколо елемента та плавно переїжджає між кроками.
  - `.tour-popover` (`position: fixed; z-index: 2001; width: min(360px, calc(100vw - 24px)); background: var(--color-surface-solid); backdrop-filter: var(--glass-blur); border: 1px solid var(--color-border); border-radius: var(--radius-lg); box-shadow: var(--shadow);`).
  - `.header__tour-btn` — компактна pill-кнопка з невеликою іконкою знака питання / гіда та текстом `Гід` у стилі `.header__profile-btn`, помітна й адаптована під усі теми оформлення.
  - Повага до `@media (prefers-reduced-transparency: reduce)` та `@media (prefers-reduced-motion: reduce)`.

---

## 4. Точки інтеграції в існуючих компонентах

Зміни в існуючому коді мінімальні та ізольовані — додаються лише атрибути `data-tour`, одна кнопка запуску туру та обгортка провайдера:

| Файл | Точна зміна |
|---|---|
| [Layout.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/Layout.jsx) | Кнопка `Гід` (`className="header__tour-btn"`, `data-tour="header-tour-btn"`, `onClick={startTour}`) у `.header__user`; атрибут `data-tour="header-profile"` на `<NavLink to="/profile">`; атрибут `data-tour="sidebar-nav"` на `<nav className="sidebar ...">` |
| [ChatPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ChatPage.jsx) | Атрибут `data-tour="chat-controls"` на `<div className="chat-controls">` |
| [ChatInput.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/chat/ChatInput.jsx) | Атрибут `data-tour="chat-input"` на `<form className="chat-input">` |
| [AdminLayout.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/AdminLayout.jsx) | Атрибут `data-tour="admin-nav"` на `<aside className="admin-shell__nav">` |
| [WorkspacesPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/WorkspacesPage.jsx) | Атрибут `data-tour="workspaces-header"` на `<header className="page__header page__header--row">` |
| [TelegramBotsPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/TelegramBotsPage.jsx) | Атрибут `data-tour="telegram-bots-header"` на `<header className="page__header page__header--row">` |
| [WorkspaceChatsPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/WorkspaceChatsPage.jsx) | Атрибут `data-tour="chats-info-header"` на `<header className="page__header page__header--row">` |
| [ModelsPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ModelsPage.jsx) | Атрибут `data-tour="models-header"` на `<header className="page__header">` |
| [main.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/main.jsx) | Імпорт `./styles/tour.css`; обгортка `<TourProvider>` усередині `<ChatProvider>` навколо `<App />` та `<TourOverlay />` |

---

## 5. Обробка помилок і граничних випадків

1. **Збій або блокування `localStorage`:** усі виклики в `tourStorage.js` обгорнуті в `try/catch` із `console.warn(...)`; інтерфейс і навігація не падають.
2. **Відсутній цільовий елемент (наприклад, `NoWorkspacePage` у [ChatHomePage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ChatHomePage.jsx) або затримка `React.lazy()`):** після 2500 мс очікування `MutationObserver` автоматично зупиняється, і крок показується як центроване модальне вікно без зависання чи помилок.
3. **Прихований або позаекранний елемент (наприклад, закритий `.sidebar` через `transform: translateX(-100%)` на вузькому екрані):** `isRectVisibleInViewport(rect, viewport)` повертає `false`, тому замість «порожньої» підсвітки поза екраном поповер переходить у центрований режим.
4. **Вихід користувача (`logout`) під час відкритого туру:** `TourContext` відстежує перехід `isAuthenticated` у `false` і миттєво закриває тур, не записуючи завершення для порожнього `userId`.
5. **Швидке перемикання кроків (`Далі` / `Назад` під час асинхронного завантаження сторінки):** cleanup-функція ефекту в `TourOverlay` відключає попередній `MutationObserver` і скасовує активний `setTimeout`, унеможливлюючи стан гонитви (race condition).
6. **Середовища без `scrollIntoView` (jsdom / старі обгортки):** виклик виконується лише після перевірки `typeof targetEl.scrollIntoView === 'function'`.

---

## 6. Стратегія тестування та критерії приймання

### 6.1. Unit-тести (Vitest, середовище Node)
- **`frontend/src/tour/tourSteps.test.js`**
  - `getTourSteps(false)` повертає 5 кроків; `getTourSteps(true)` повертає 8 кроків.
  - У всіх кроках унікальні `id`, непорожні `title` та `description`, коректні значення `placement`.
  - `doesPathMatchStep` коректно розрізняє `'/'`, `'/workspace/12'`, `'/chat/5'`, `'/admin/workspaces'`, `route: null`.
- **`frontend/src/tour/tourStorage.test.js`**
  - Формування ключа `getTourStorageKey(42, 'v1') === 'zrozumiloai_tour_completed_v1_42'` та повернення `null` для порожнього `userId`.
  - Читання (`isTourCompleted`), запис (`markTourCompleted`), скидання (`resetTourCompletion`) та ізоляція між різними `userId` і версіями туру.
  - Стійкість до винятків `localStorage` (`getItem`/`setItem`/`removeItem` throw) із логуванням через `console.warn`.
- **`frontend/src/tour/tourPositioning.test.js`**
  - `isRectVisibleInViewport`: відсікає нульові розміри й off-screen прямокутники (`right <= 0` як у закритому `.sidebar`).
  - `computeSpotlightRect`: додає очікуваний `padding`.
  - `computePopoverPosition`: розміщення на обраній стороні, авто-фліп при нестачі місця, clamp у межах екрана, `mode: 'centered'` для `targetRect = null` або `viewport.width < 640`.

### 6.2. Інтерактивні RTL-тести (`// @vitest-environment jsdom`)
- **`frontend/src/components/tour/TourOverlay.rtl.test.jsx`**
  - Автоматичний старт при першій авторизованій сесії (і відсутність автостарту на `/login` або коли `localStorage` вже містить позначку завершення).
  - Натискання кнопки `Гід` повторно відкриває тур із першого кроку.
  - Проходження адмін-туру (`MemoryRouter`) перемикає маршрути (`/admin/dashboard` → `/admin/workspaces` → ...) та коректно знаходить асинхронно змонтований `[data-tour="..."]`.
  - Натискання «Пропустити», «Завершити», `×` або `Escape` закриває тур і зберігає позначку у `localStorage`.
  - Клавіші `ArrowRight` / `ArrowLeft` перемикають кроки.
  - Якщо цільовий `[data-tour="..."]` не з'являється в межах таймауту (перевіряється через `vi.useFakeTimers()`), діалог коректно показується у центрованому режимі.

### 6.3. Критерії приймання (Verification Gates)
- `npm run lint` (`eslint src --max-warnings=0`) — **0 помилок, 0 попереджень**.
- `npm test` — усі існуючі та нові тести (включно з RTL/jsdom) проходять зеленим.
- `npm run build` — успішна production-збірка Vite без попереджень.
- `git diff` чистий, без незапланованого рефакторингу та без нових npm-пакетів у `package.json`.
