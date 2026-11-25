# Дизайн експорту діалогу у веб-чаті

**Date:** 2026-11-25
**Status:** Approved for Implementation Planning
**Scope:**
- Frontend: [chatExport.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/utils/chatExport.js), [ChatExportMenu.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/chat/ChatExportMenu.jsx), [ChatPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ChatPage.jsx), [chat.css](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/styles/chat.css)
- Tests: `frontend/src/utils/chatExport.test.js`, `frontend/src/components/chat/ChatExportMenu.rtl.test.jsx`, [ChatPage.rtl.test.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ChatPage.rtl.test.jsx)

---

## 1. Мета, вимоги та обраний підхід

Додати у веб-чат **ZROZUMILOAI** зручний експорт активного або збереженого діалогу у форматі конспекту заняття — як для студентів і викладачів, так і для адміністраторів.

### Обраний підхід (Підхід A — 100% клієнтський експорт)
1. **Нульове навантаження на інфраструктуру:**
   - **0 змін на backend**, **0 міграцій БД**, **0 нових npm-залежностей**.
   - Працює однаково для збережених чатів (`/chat/:chatId`) та щойно розпочатих незбережених сесій (`/workspace/:workspaceId`, `/`).
   - Кирилиця, Markdown-розмітка, блоки коду та джерела RAG зберігаються без спотворень.
2. **Доступні формати та дії у меню «Експорт ▾»:**
   - `Завантажити Markdown (.md)`
   - `Завантажити текст (.txt)`
   - `Скопіювати як Markdown` (із тимчасовою візуальною індикацією `Скопійовано ✓` на ~2 с та повідомленням для скрінрідерів)
   - `Друк / Зберегти як PDF` (`window.print()` зі спеціалізованими `@media print` стилями)
3. **Повний вміст конспекту:**
   - Заголовок діалогу, назва workspace (якщо обраний), назва моделі (якщо обрана), дата й час експорту (`uk-UA`), усі непорожні повідомлення користувача та асистента, а також перелік джерел RAG під відповідями асистента (`document_name` / `documentName` / `source` + релевантність у `%`, аналогічно до [SourceCitations.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/chat/SourceCitations.jsx)).
4. **Межі рішення (Non-Goals / YAGNI):**
   - Жодних серверних PDF-генераторів або нових API-ендпоінтів.
   - Без експорту діалогу в JSON (JSON/JSONL/Alpaca вже існують у `Chats Info` для аналітики).
   - Без змін у embed-віджеті та без додаткової телеметрії кліків експорту.

---

## 2. Утиліти форматування та вивантаження (`frontend/src/utils/chatExport.js`)

Чистий модуль без React-залежностей із сімома експортованими функціями:

1. **`formatSourceLabel(source)`**
   - Формує рядок за назвою (`source?.document_name || source?.documentName || source?.source || 'Джерело'`) і числовим `score` (якщо `typeof score === 'number' && !Number.isNaN(score)`: `pct = score <= 1 ? Math.round(score * 100) : Math.round(score)`, додається ` (${pct}%)`).
   - Повертає рядок формату `<Назва> (<pct>%)` або `<Назва>`.

2. **`hasExportableMessages(messages)`**
   - Повертає `true`, якщо `Array.isArray(messages)` містить хоча б одне повідомлення з непорожнім `String(msg?.content ?? '').trim()`.

3. **`buildExportFilename(title, extension, exportedAt = new Date())`**
   - Видаляє заборонені символи файлових систем `[\\/:*?"<>|]`, стискає пробіли в `-`, прибирає крайні дефіси/крапки, зберігає кирилицю та латиницю/цифри, обрізає базову назву до 60 символів.
   - Якщо назва порожня або дорівнює лише спецсимволам — використовує `chat`.
   - Додає локальну дату `YYYY-MM-DD` (або дату з `exportedAt`), повертаючи `<slug>-YYYY-MM-DD.<extension>` (наприклад, `що-таке-квант-2026-11-25.md`).

4. **`formatChatAsMarkdown({ title, workspaceName, modelName, messages, exportedAt = new Date() })`**
   - Формує конспект:
     - Заголовок: `# <title || 'Новий чат'>`
     - Метадані: рядки `- **Workspace:** <workspaceName>` (якщо непорожній), `- **Модель:** <modelName>` (якщо непорожній), `- **Експортовано:** <dd.mm.yyyy, hh:mm>` (`uk-UA`).
     - Роздільник `---`.
     - Кожне повідомлення з непорожнім `content`:
       - `## Ви` (для `role === 'user'`) або `## Помічник` (інакше);
       - сирий Markdown-контент (`msg.content.trim()`), зберігаючи блоки коду, формули, списки;
       - для відповідей асистента з непорожнім масивом `msg.sources` — підблок `**Джерела:**` зі списком `- <formatSourceLabel(src)>`.

5. **`formatChatAsText({ title, workspaceName, modelName, messages, exportedAt = new Date() })`**
   - Формує plain-text документ:
     - Заголовок, під ним лінія `=` (фіксованої або відповідної довжини), метадані (`Workspace: ...`, `Модель: ...`, `Експортовано: ...`), порожній рядок.
     - Повідомлення розділені порожніми рядками у форматі:
       `Ви:` або `Помічник:` + з нового рядка текст повідомлення + за наявності джерел рядок `Джерела:` зі списком `- <formatSourceLabel(src)>`.

6. **`downloadTextFile(content, filename, mimeType = 'text/plain')`**
   - Створює `new Blob([content], { type: `${mimeType};charset=utf-8` })`, генерує `URL.createObjectURL(blob)`, додає тимчасовий `<a href=... download={filename}>`, викликає `.click()`, і в блоці `finally` завжди прибирає посилання з DOM та викликає `URL.revokeObjectURL(url)`.

7. **`copyTextToClipboard(text)` (async)**
   - Якщо доступний `navigator?.clipboard?.writeText`, викликає `await navigator.clipboard.writeText(text)`.
   - Інакше (наприклад, при відкритті по HTTP на локальній мережі без Secure Context) використовує fallback: створює тимчасовий `readonly` `<textarea>`, встановлює `value = text`, виділяє його (`select()`) та викликає `document.execCommand('copy')`, видаляючи `<textarea>` у `finally`. Якщо обидва способи недоступні або повертають `false` — кидає `Error('Не вдалося скопіювати діалог')`.

---

## 3. UI-компонент `ChatExportMenu.jsx` та інтеграція у `ChatPage.jsx`

### 3.1. `frontend/src/components/chat/ChatExportMenu.jsx`
- **Пропи:** `{ title, workspaceName = '', modelName = '', messages = [], disabled = false }`.
- **Стан і блокування:**
  - `isDisabled = disabled || !hasExportableMessages(messages)` — коли чат порожній або триває `loading` / `streaming`, кнопка неактивна (`disabled`), а відкрите меню автоматично закривається, якщо стан перейшов у `isDisabled`.
- **Тригер та меню:**
  - Контейнер `<div className="dropdown chat-export" ref={containerRef}>`.
  - Кнопка-тригер: `type="button"`, `className="btn btn--ghost"`, `disabled={isDisabled}`, `aria-expanded={open}`, `aria-haspopup="menu"`. Текст: `'Скопійовано ✓'` протягом 2000 мс після успішного копіювання, інакше `'Експорт ▾'`.
  - Випадний список `.dropdown__menu.chat-export__menu` (`role="menu"`) із 4 кнопками `.dropdown__item` (`role="menuitem"`):
    1. `Завантажити Markdown (.md)` → `formatChatAsMarkdown` + `downloadTextFile(..., buildExportFilename(title, 'md'), 'text/markdown')`
    2. `Завантажити текст (.txt)` → `formatChatAsText` + `downloadTextFile(..., buildExportFilename(title, 'txt'), 'text/plain')`
    3. `Скопіювати як Markdown` → `formatChatAsMarkdown` + `await copyTextToClipboard(...)`, показує `'Скопійовано ✓'` і оновлює `statusMessage`
    4. `Друк / Зберегти як PDF` → закриває меню та викликає `window.print()` через `requestAnimationFrame` (або `setTimeout(..., 0)` якщо `requestAnimationFrame` відсутній), щоб відкрите меню не потрапило на сторінку друку.
- **Доступність та закриття:**
  - Закривається на `mousedown` поза `containerRef`, натискання `Escape` та після вибору будь-якого пункту.
  - Поруч рендериться візуально прихований (або делікатний при помилці) блок `role="status"` з `aria-live="polite"` для оголошення успішного копіювання чи повідомлення про помилку копіювання (`Не вдалося скопіювати`).
  - Таймер скидання `'Скопійовано ✓'` очищається на unmount.

### 3.2. Інтеграція у [ChatPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ChatPage.jsx)
- У `.chat-controls` (перед кнопкою `Видалити` / `Очистити`) додати:
  ```jsx
  <ChatExportMenu
    title={title}
    workspaceName={activeWorkspace?.name || ''}
    modelName={selectedModel}
    messages={messages}
    disabled={loading || streaming}
  />
  ```
- Одразу під `<header className="page__header page__header--row">` додати елемент `.chat-print-meta` (прихований на екрані через CSS, видимий лише у `@media print`), що виводить інформацію для PDF-друку:
  - `Workspace: <activeWorkspace.name>` (якщо обраний)
  - `Модель: <selectedModel>` (якщо обрана)
  - `Дата: <поточна дата експорту/друку>`.

---

## 4. Стилі (`frontend/src/styles/chat.css`)

1. **Екранні стилі для меню експорту:**
   - `.chat-export__menu`: `min-width: 15.5rem; max-width: calc(100vw - 2rem);` — щоб довгі українські назви пунктів не переносились і не виходили за межі екрана на мобільних (390px).
   - `.chat-export__error`: компактне повідомлення про помилку копіювання, якщо буфер обміну заблокований.
   - `.chat-export__sr-status`: visually-hidden (`position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap;`) для оголошень скрінрідера про копіювання.
   - `.chat-print-meta`: `display: none;` у звичайному перегляді.
2. **Стилі для друку (`@media print`):**
   - Приховати навігаційні та інтерактивні елементи: `.header`, `.sidebar`, `.sidebar-overlay`, `.chat-controls`, `.chat-input`, `.chat-scroll-bottom`, `.chat-feedback`, `.chat-workspace-meta`, `.tour-layer`, `.chat-export__sr-status`, `.chat-export__error`.
   - Показати `.chat-print-meta` (`display: flex; gap: 1.5rem; flex-wrap: wrap; font-size: 0.875rem; margin-bottom: 1rem; color: #374151;`).
   - Скинути скрол-контейнери, щоб друкувалася вся стрічка діалогу без обрізання:
     `.layout, .layout__body, .main-content, .page--chat, .chat-container, .chat-messages { display: block; width: auto; height: auto; max-height: none; overflow: visible; padding: 0; margin: 0; border: none; box-shadow: none; background: transparent; backdrop-filter: none; }`
   - Задати світлу читабельну типографіку (`background: #ffffff; color: #111827;` на `body`, повідомленнях і `pre`/`code`), легкі рамки `1px solid #d1d5db` навколо повідомлень та `pre`, і `white-space: pre-wrap; word-break: break-word;` для коду.
   - Додати `break-inside: avoid;` на `.chat-citations`, `.chat-print-meta`, `.chat-message__role`.

---

## 5. Стратегія тестування

- **`frontend/src/utils/chatExport.test.js`:**
  - `buildExportFilename`: кирилиця, спецсимволи `\ / : * ?`, обрізка довгих назв, дефолт при порожній/символьній назві, формат дати `YYYY-MM-DD`.
  - `hasExportableMessages`: порожній масив, пробіли/streaming-заглушка без контенту, валідні повідомлення.
  - `formatChatAsMarkdown` і `formatChatAsText`: наявність заголовка, `Workspace`, `Модель`, `Дата`, пропуск метаданих коли порожні, формування `Ви`/`Помічник`, додавання `Джерела` із відсотками релевантності, пропуск порожніх повідомлень.
  - `downloadTextFile`: створення `Blob`, клік `<a download>`, очищення DOM і виклик `URL.revokeObjectURL` навіть у разі збою.
  - `copyTextToClipboard`: використання `navigator.clipboard.writeText` та fallback на `document.execCommand('copy')` коли `navigator.clipboard` відсутній.
- **`frontend/src/components/chat/ChatExportMenu.rtl.test.jsx`:**
  - Кнопка `Експорт ▾` disabled при порожньому чаті або `disabled={true}`.
  - Відкриття/закриття меню (повторний клік, поза елементом, `Escape`).
  - Запуск `.md` та `.txt` завантаження, виклик копіювання з тимчасовим текстом `Скопійовано ✓`, обробка помилки копіювання, закриття меню й виклик `window.print()`.
- **`frontend/src/pages/ChatPage.rtl.test.jsx`:**
  - Інтеграційна перевірка: на порожньому `ChatPage` кнопка `Експорт` заблокована (`disabled`); при завантаженому діалозі з повідомленнями — активна та відкриває пункти меню.
