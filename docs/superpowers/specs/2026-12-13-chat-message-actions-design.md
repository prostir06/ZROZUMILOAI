# Дизайн швидких дій над повідомленнями в чаті

**Date:** 2026-12-13
**Status:** Approved for Implementation Planning
**Scope:**
- Frontend (`0` змін на backend, `0` нових пакетів): [ChatMessage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/chat/ChatMessage.jsx), [ChatPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ChatPage.jsx), [chat.css](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/styles/chat.css)
- Tests: [ChatMessage.test.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/chat/ChatMessage.test.jsx), [ChatPage.rtl.test.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ChatPage.rtl.test.jsx)

---

## 1. Мета, вимоги та межі рішення

Надати користувачам веб-чату три щоденні швидкі дії без перезавантаження сторінки та без змін на backend:
1. **Скопіювати відповідь** асистента (сирий Markdown-текст конкретного повідомлення).
2. **Перегенерувати останню відповідь** асистента на основі того самого контексту.
3. **Редагувати й повторно надіслати останнє повідомлення користувача** інлайн прямо в бульбашці, замінюючи останню відповідь новою.

### Межі (Non-Goals / YAGNI)
- Редагування дозволено лише для **останнього** повідомлення користувача (не для довільного повідомлення в середині історії, щоб уникати випадкової втрати частини діалогу).
- Без версіонування «каруселі» відповідей (`1/2`, `2/2`) і без змін у `embed`-віджеті.

---

## 2. UI-компонент `ChatMessage.jsx`

### 2.1. Нові пропи
- `canRegenerate = false` — чи дозволено показати кнопку «Перегенерувати» на цьому повідомленні асистента.
- `canEdit = false` — чи дозволено показати кнопку «Редагувати» на цьому повідомленні користувача.
- `actionsDisabled = false` — блокує «Перегенерувати» та «Редагувати» під час `loading` / `streaming` або коли не обрано модель/workspace.
- `onRegenerate` — `() => void | Promise<void>`
- `onEditMessage` — `(nextText: string) => void | Promise<void>`

### 2.2. Повідомлення асистента (`role === 'assistant'`)
- Панель `.chat-feedback` відображається коли `!isStreaming && (hasContent || message.needsHandoff || message.logId)` (де `hasContent = content.trim().length > 0`).
- Кнопки в `.chat-feedback`:
  - Якщо `hasContent`:
    - **«Копіювати»** (тимчасово **«Скопійовано ✓»** протягом `2000 мс`): `aria-label="Скопіювати відповідь"`. Викликає `copyTextToClipboard(content)` з [chatExport.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/utils/chatExport.js); при помилці логує `console.error` і встановлює повідомлення `Не вдалося скопіювати` в `<span className="chat-feedback__status" role="status" aria-live="polite">`. Таймер скидання очищається при unmount.
  - Якщо `canRegenerate`:
    - **«Перегенерувати»**: `aria-label="Перегенерувати відповідь"`, `disabled={actionsDisabled}`, викликає `onRegenerate?.()` через `Promise.resolve(...).catch(...)`.
  - Існуючі `needsHandoff`, `👍`, `👎`, `До людини` — без змін.

### 2.3. Повідомлення користувача (`role === 'user'`)
- Коли `canEdit && !isEditing`:
  - Під контентом у бульбашці (або у `.chat-message__actions`) показується компактна кнопка **«Редагувати»** (`aria-label="Редагувати повідомлення"`, `disabled={actionsDisabled}`).
- Режим редагування (`isEditing === true`):
  - Рендериться `<form className="chat-message__edit-form" onSubmit={handleEditSubmit}>`:
    - `<textarea ref={editTextareaRef} className="chat-message__edit-textarea" value={draftText} maxLength={16000} rows={3} aria-label="Редагувати текст повідомлення" disabled={actionsDisabled} ... />`
    - Автофокус при відкритті; `Enter` (без `Shift`) надсилає форму, `Escape` скасовує і повертає фокус на кнопку «Редагувати».
    - Блок `.chat-message__edit-actions`:
      - Кнопка **«Надіслати»** (`type="submit"`, `className="btn btn--primary btn--sm"`, `disabled={actionsDisabled || !draftText.trim()}`).
      - Кнопка **«Скасувати»** (`type="button"`, `className="btn btn--ghost btn--sm"`, `onClick={cancelEdit}`).
  - Якщо `canEdit` стає `false` (наприклад, перемкнувся чат або почався стрім) — режим редагування автоматично закривається.

---

## 3. Логіка в `ChatPage.jsx`

1. **Виділення спільного `runAssistantStream(historyMessages, { chatTitle })`:**
   - Уникає дублювання `startStream` між `sendMessage`, `handleRegenerate` та `handleEditLastUserMessage`.
   - Запускає `api.chatStream(selectedModel, historyMessages, handleChunk, workspaceId, { signal })`, оновлює останній слот асистента через `onChunk` / `onSources` / `onMeta` / `onError` і викликає `refreshChats()` у `onDone`.
   - `sendMessage` як і раніше створює чат (`api.createChat`), якщо `!activeChatId`, а `handleRegenerate` та `handleEditLastUserMessage` працюють із поточним `chatId` (якщо чат ще не збережено, теж створюють його аналогічно `sendMessage`).
2. **Індекси дій:**
   - `lastAssistantIndex`: `messages.length > 0 && messages[messages.length - 1].role === 'assistant' ? messages.length - 1 : -1` (і при цьому перед ним є хоча б одне `user`-повідомлення).
   - `lastUserIndex`: останній індекс у `messages`, де `msg.role === 'user'` (може бути останнім або передостаннім, зокрема якщо попередня відповідь впала або була зупинена).
3. **`handleRegenerate`:**
   - Перевіряє `!selectedModel || loading || streaming || (workspaceLocked && !selectedWorkspaceId)` і наявність `lastUserIndex >= 0`.
   - `baseMessages = messages.slice(0, lastUserIndex + 1)` — відкидає попередню відповідь асистента.
   - Встановлює `setMessages([...baseMessages, { role: 'assistant', content: '' }])` і запускає `runAssistantStream(baseMessages, { chatTitle: title })`.
4. **`handleEditLastUserMessage(nextText)`:**
   - Перевіряє `trimmed = nextText?.trim()` та guard-умови.
   - `baseMessages = [...messages.slice(0, lastUserIndex), { role: 'user', content: trimmed }]` — замінює текст останнього питання користувача й відкидає попередню відповідь після нього.
   - Встановлює `setMessages([...baseMessages, { role: 'assistant', content: '' }])` і запускає `runAssistantStream(baseMessages, { chatTitle: title })`.
5. **Очищення `messages` для API:**
   - На бекенд `api.chatStream` надсилаємо `{ role, content }` без зайвих клієнтських метаданих (`sources`, `logId`, `feedback`, `needsHandoff`) — точніше, `historyMessages.map(({ role, content }) => ({ role, content }))` у `chatStream`, щоб уникнути зайвого payload при регенерації довгих діалогів.

---

## 4. Стилі (`frontend/src/styles/chat.css`)

- `.chat-feedback__status` — компактний статус помилки/копіювання.
- `.chat-message__actions` — компактний рядок дій під текстом у бульбашці користувача (вирівняний праворуч, напівпрозорий до hover/focus, завжди видимий на touch).
- `.chat-message__edit-form`, `.chat-message__edit-textarea`, `.chat-message__edit-actions` — контрастне поле редагування на фоні бульбашки користувача для Light, Dark і OLED тем.
- У `@media print`: додати `.chat-message__actions` і `.chat-message__edit-form` до `display: none !important;`.

---

## 5. План тестування

1. [ChatMessage.test.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/chat/ChatMessage.test.jsx):
   - Кнопка «Копіювати» викликає `copyTextToClipboard`, показує `Скопійовано ✓`, при помилці показує `Не вдалося скопіювати`.
   - Кнопка «Перегенерувати» рендериться лише коли `canRegenerate=true` і `!isStreaming`, викликає `onRegenerate`, блокується при `actionsDisabled=true`.
   - Кнопка «Редагувати» на user-повідомленні відкриває форму, `Escape` скасовує, порожній текст блокує «Надіслати», сабміт викликає `onEditMessage(trimmed)`.
2. [ChatPage.rtl.test.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ChatPage.rtl.test.jsx):
   - Перегенерація останньої відповіді на `/chat/:chatId`: замінює відповідь новою через `api.chatStream` без повторного `api.createChat`.
   - Редагування останнього запиту користувача: замінює текст питання та генерує нову відповідь через `api.chatStream` без дублювання чату.
3. Повні перевірки: `npm run lint`, `npm test`, `npm run build`.
