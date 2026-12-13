# Chat Message Quick Actions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Додати під повідомленнями в чаті швидкі дії: копіювання відповіді асистента, перегенерація останньої відповіді та інлайн-редагування з повторним надсиланням останнього запиту користувача (`0` змін на backend).

**Architecture:** `ChatMessage.jsx` отримує пропи `canRegenerate`, `canEdit`, `actionsDisabled`, `onRegenerate`, `onEditMessage`, використовує існуючий `copyTextToClipboard` з `utils/chatExport.js` та інлайн-форму редагування. `ChatPage.jsx` виносить спільний `runAssistantStream` для `sendMessage`, `handleRegenerate` та `handleEditLastUserMessage`. `chat.css` додає стилі дій/редагування та приховує їх у `@media print`.

**Tech Stack:** React 18, Web Clipboard API (via `chatExport.js`), CSS3 custom properties, Vitest + React Testing Library.

## Global Constraints

- **0 змін на backend**, **0 міграцій БД**, **0 нових npm-залежностей**.
- Дотримуватися ESLint (`eslint src --max-warnings=0` = 0 помилок/попереджень), HTML5 і CSS3.
- PowerShell-команди на Windows (виконувати з каталогу `frontend`):
  - `Set-Location frontend; npx vitest run ...`
  - `Set-Location frontend; npm run lint`
  - `Set-Location frontend; npm test`
  - `Set-Location frontend; npm run build`

---

### Task 1: `ChatMessage` Copy, Regenerate & Inline Edit UI + Styles

**Files:**
- Modify: `frontend/src/components/chat/ChatMessage.jsx`
- Modify: `frontend/src/styles/chat.css`
- Modify: `frontend/src/components/chat/ChatMessage.test.jsx`

**Interfaces:**
- `ChatMessage({ message, onFeedback, onRequestHandoff, isStreaming = false, canRegenerate = false, canEdit = false, actionsDisabled = false, onRegenerate, onEditMessage })`

- [ ] **Step 1: Write failing tests in `frontend/src/components/chat/ChatMessage.test.jsx`**
  - Test assistant copy button calls `copyTextToClipboard(content)`, switches label to `Скопійовано ✓`, and displays `Не вдалося скопіювати` on failure.
  - Test regenerate button renders only when `canRegenerate=true` and `!isStreaming`, respects `actionsDisabled`, and invokes `onRegenerate`.
  - Test user edit button renders only when `canEdit=true`, opens inline textarea with current text, cancels on `Escape` (restoring focus to edit button), disables submit when blank, and submits trimmed text via `onEditMessage` on `Enter` (without Shift) or submit button.

- [ ] **Step 2: Run targeted Vitest to confirm failure**
  - `Set-Location frontend; npx vitest run src/components/chat/ChatMessage.test.jsx`

- [ ] **Step 3: Implement `ChatMessage.jsx` and `chat.css`**
  - In `ChatMessage.jsx`:
    - Import `copyTextToClipboard` from `../../utils/chatExport`.
    - Add copy state (`copied`, `copyError`, `copyTimerRef` cleaned up on unmount).
    - Render `.chat-feedback` for assistant messages whenever `!isStreaming && (hasContent || message.needsHandoff || message.logId)` with «Копіювати» (`Скопійовано ✓`), conditional «Перегенерувати», and existing feedback/handoff buttons.
    - Add inline edit state (`isEditing`, `draftText`, `editTextareaRef`, `editBtnRef`) on user messages when `canEdit` is true, automatically closing if `canEdit` becomes false, supporting `Enter` (without `Shift`) submit and `Escape` cancel with focus restoration.
  - In `chat.css`:
    - Add `.chat-feedback__status`, `.chat-message__actions`, `.chat-message__edit-btn`, `.chat-message__edit-form`, `.chat-message__edit-textarea`, `.chat-message__edit-actions` compatible with Light, Dark, and OLED themes.
    - Hide `.chat-message__actions` and `.chat-message__edit-form` inside `@media print`.

- [ ] **Step 4: Run targeted Vitest & ESLint**
  - `Set-Location frontend; npx vitest run src/components/chat/ChatMessage.test.jsx; npx eslint src/components/chat/ChatMessage.jsx src/components/chat/ChatMessage.test.jsx --max-warnings=0`

- [ ] **Step 5: Commit Task 1**
  - `git add frontend/src/components/chat/ChatMessage.jsx frontend/src/styles/chat.css frontend/src/components/chat/ChatMessage.test.jsx`
  - `git commit -m "feat(chat): add copy, regenerate and inline edit UI to ChatMessage"`

---

### Task 2: `ChatPage` Regenerate & Edit Handlers, Stream Refactor & Full Verification

**Files:**
- Modify: `frontend/src/pages/ChatPage.jsx`
- Modify: `frontend/src/pages/ChatPage.rtl.test.jsx`

**Interfaces:**
- `ChatPage` computes `lastUserIndex`, `lastAssistantIndex`, `actionsDisabled`, and passes `canRegenerate`, `canEdit`, `actionsDisabled`, `onRegenerate`, `onEditMessage` to `<ChatMessage>`.

- [ ] **Step 1: Write failing RTL tests in `frontend/src/pages/ChatPage.rtl.test.jsx`**
  - Test regenerating the last assistant response on `/chat/:chatId`: clicking `Перегенерувати відповідь` replaces the assistant bubble with the new streamed response via `api.chatStream` (sending clean `{ role, content }` history up to the last user message) without calling `api.createChat`.
  - Test editing the last user message on `/chat/:chatId`: clicking `Редагувати повідомлення`, updating the textarea, and submitting replaces the user message text, removes the previous assistant reply, and streams a new assistant response without calling `api.createChat`.

- [ ] **Step 2: Run targeted Vitest to confirm failure**
  - `Set-Location frontend; npx vitest run src/pages/ChatPage.rtl.test.jsx`

- [ ] **Step 3: Refactor `ChatPage.jsx`**
  - Extract `runAssistantStream(historyMessages, { chatTitle, createIfMissing })` shared by `sendMessage`, `handleRegenerate`, and `handleEditLastUserMessage`, mapping `historyMessages` to `{ role, content }` when calling `api.chatStream`.
  - Compute `lastUserIndex` and `lastAssistantIndex` (only when last message is `assistant` and `lastUserIndex >= 0` precedes it).
  - Wire `canRegenerate`, `canEdit`, `actionsDisabled`, `onRegenerate={handleRegenerate}`, `onEditMessage={handleEditLastUserMessage}` on `<ChatMessage>`.

- [ ] **Step 4: Run full frontend verification**
  - `Set-Location frontend; npm run lint; npm test; npm run build`

- [ ] **Step 5: Commit Task 2**
  - `git add frontend/src/pages/ChatPage.jsx frontend/src/pages/ChatPage.rtl.test.jsx`
  - `git commit -m "feat(chat): wire regenerate and edit-last-message flows in ChatPage"`
