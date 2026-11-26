# Дизайн пошуку та керування діалогами в сайдбарі

**Date:** 2026-11-26
**Status:** Approved for Implementation Planning
**Scope:**
- Frontend: [ChatContext.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/context/ChatContext.jsx), `frontend/src/utils/sidebarChats.js`, `frontend/src/components/SidebarChatItem.jsx`, [Layout.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/Layout.jsx), [ChatPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ChatPage.jsx), [layout.css](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/styles/layout.css)
- Tests: `frontend/src/utils/sidebarChats.test.js`, `frontend/src/context/ChatContext.rtl.test.jsx`, `frontend/src/components/SidebarChatItem.rtl.test.jsx`, `frontend/src/components/Layout.rtl.test.jsx`, [ChatPage.rtl.test.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ChatPage.rtl.test.jsx)

---

## 1. Мета, вимоги та обраний підхід

Надати користувачам усіх ролей (студент, куратор, адміністратор) швидкий спосіб знаходити потрібні збережені діалоги у боковій панелі, перейменовувати їх інлайн та видаляти без переходу на сторінку чату і без системних `window.confirm` діалогів.

### Ключові рішення
1. **Нульові зміни на backend (`0 змін у Django / 0 міграцій`):**
   - `PATCH /api/chats/<chat_id>/` (`api.updateChat`) і `DELETE /api/chats/<chat_id>/` (`api.deleteChat`) уже реалізовані та захищені через `get_user_chat_queryset(user)` у [views.py](file:///d:/Antigravity/ZROZUMILOAI/backend/chats/views.py).
   - Поле `Chat.title` у [models.py](file:///d:/Antigravity/ZROZUMILOAI/backend/chats/models.py) має `max_length=200`, тож інлайн-поле перейменування обмежуємо `maxLength={200}`.
   - Пошук виконується миттєво на клієнті по вже завантаженому списку `chats` із [ChatContext.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/context/ChatContext.jsx) — за назвою діалогу (`chat.title`) та назвою відповідного `workspace`.
2. **Уніфікація рендеру діалогів у сайдбарі:**
   - Зараз у [Layout.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/Layout.jsx) містяться 4 окремі блоки розмітки чатів (вкладені чати студента/куратора, вкладені чати адміна, чати без workspace, fallback-список збережених чатів).
   - Всі 4 блоки замінюються єдиним перевикористовуваним компонентом `SidebarChatItem.jsx`.
3. **Межі рішення (Non-Goals / YAGNI):**
   - Без серверного повнотекстового пошуку по тілу повідомлень (`GET /api/chats/?q=...`).
   - Без drag-and-drop переміщення чатів між workspace чи масового виділення чекбоксами.
   - Без змін у маршрутах або у віджеті `embed.html`.

---

## 2. Логіка стану та фільтрації

### 2.1. Розширення `ChatContext.jsx`
Додати два мемоізовані методи до `ChatProvider`:

1. **`renameChat(chatId, newTitle)`**
   - Нормалізує назву: `const trimmed = String(newTitle || '').trim().slice(0, 200);`
   - Якщо `trimmed` порожній — кидає `new Error('Назва чату не може бути порожньою')`.
   - Викликає `const updated = await api.updateChat(chatId, { title: trimmed });`
   - Локально оновлює `chats` без повного перезапиту списку: замінює елемент із `String(chat.id) === String(chatId)` на `{ ...chat, title: updated?.title ?? trimmed, updated_at: updated?.updated_at ?? chat.updated_at }`.
   - Повертає оновлений об'єкт чату.
2. **`deleteChat(chatId)`**
   - Викликає `await api.deleteChat(chatId);`
   - Видаляє чат із `chats`: `setChats((prev) => prev.filter((chat) => String(chat.id) !== String(chatId)))`.
   - Повертає `true`.

Обидва методи експортуються у `value` контексту разом з `{ chats, loading, error, refreshChats, renameChat, deleteChat }`.

### 2.2. Чистий модуль фільтрації `frontend/src/utils/sidebarChats.js`
Функція **`filterSidebarChats(chats, workspaces, rawQuery)`**:
- `const normalizedQuery = String(rawQuery || '').trim().toLowerCase();`
- Якщо `!normalizedQuery`:
  - повертає `{ filteredChats: chats, matchingWorkspaceIds: new Set(workspaces.map((ws) => String(ws.id))), isFiltering: false }`.
- При непорожньому запиті:
  - будує `workspaceNameById` з `workspaces` (`String(ws.id) -> String(ws.name || '').toLowerCase()`);
  - визначає `matchingWorkspaceIds`: множина `String(ws.id)` тих workspace, чия назва містить `normalizedQuery` **або** які мають хоча б один відповідний чат;
  - `filteredChats`: чати, у яких `String(chat.title || '').toLowerCase().includes(normalizedQuery)` **або** назва їхнього `workspace` містить `normalizedQuery` (тобто якщо користувач шукає назву предмета/workspace, під ним залишаються всі його чати).
- Повертає `{ filteredChats, matchingWorkspaceIds, isFiltering: true }`.

---

## 3. UI-компонент `SidebarChatItem.jsx`

**Файл:** `frontend/src/components/SidebarChatItem.jsx`

### Пропи
- `chat`: об'єкт `{ id, title, updated_at, workspace }`
- `nested = false`: додає модифікатор `sidebar__chat-row--nested` / `sidebar__chat-link--nested`
- `onSelect`: викликається при кліку на `NavLink` (закриває мобільне меню у `Layout.jsx`)
- `onRename(chatId, title)`: async callback (`ChatContext.renameChat`)
- `onDelete(chat)`: async callback (обгортка з `ChatContext.deleteChat` + перевірка редіректу)

### Режими рядка (3 стани: `'idle' | 'rename' | 'confirm-delete'`)

1. **`idle` (звичайний режим):**
   - `<div className={...}>` містить `<NavLink to={/chat/${chat.id}} className="sidebar__chat-link" onClick={onSelect} title={chat.title}>` (заголовок `.sidebar__chat-title` та дата `.sidebar__chat-meta`).
   - Поруч (поза `NavLink`, щоб кліки не запускали навігацію) — блок `.sidebar__chat-actions` із двома компактними кнопками (`type="button"`):
     - `✎` (`aria-label="Перейменувати чат"`, `title="Перейменувати"`) → перемикає у стан `'rename'`, встановлює `draftTitle = chat.title || ''`, скидає `actionError`.
     - `×` (`aria-label="Видалити чат"`, `title="Видалити"`) → перемикає у стан `'confirm-delete'`, скидає `actionError`.
   - Видимість `.sidebar__chat-actions`: на десктопі з'являється при `:hover` або `:focus-within` на `.sidebar__chat-row` (і коли меню активне), на touch-пристроях (`@media (hover: none), (max-width: 768px)`) — завжди видима.

2. **`rename` (інлайн-перейменування):**
   - Рендериться `<form className="sidebar__chat-rename" onSubmit={handleRenameSubmit}>` із:
     - `<input ref={inputRef} className="sidebar__chat-rename-input" type="text" maxLength={200} value={draftTitle} onChange={...} onKeyDown={...} aria-label="Нова назва чату" disabled={submitting} />`
     - `✓` (`type="submit"`, `aria-label="Зберегти назву"`, `disabled={submitting}`)
     - `×` (`type="button"`, `aria-label="Скасувати перейменування"`, `onClick={cancelAction}`, `disabled={submitting}`)
   - При вході в `'rename'` `useEffect` фокусує `inputRef` та викликає `.select()`.
   - Клавіша `Escape` скасовує редагування без збереження.
   - Порожнє (після `trim()`) або ідентичне поточному `chat.title` значення при сабміті просто виходить у `'idle'` без запиту до API.
   - При помилці API залишається у `'rename'` (або показує `.sidebar__chat-error` з текстом `err.message || 'Не вдалося перейменувати чат'`).

3. **`confirm-delete` (інлайн-підтвердження видалення):**
   - Рендериться `<div className="sidebar__chat-confirm" onKeyDown={...}>` із текстом `Видалити?` та двома компактними кнопками:
     - `Так` (`type="button"`, `aria-label="Підтвердити видалення"`, `disabled={submitting}`) → викликає `await onDelete(chat)`.
     - `Ні` (`type="button"`, `aria-label="Скасувати видалення"`, `disabled={submitting}`) → повертає у `'idle'`.
   - Клавіша `Escape` повертає у `'idle'`.
   - При вході в `'confirm-delete'` фокус переноситься на кнопку підтвердження або скасування (безпечніше — на `Ні` або контейнер, щоб випадковий Enter не видалив без підтвердження, а Tab/клік працювали передбачувано).
   - Якщо `onDelete` кидає помилку — показує `.sidebar__chat-error` (`err.message || 'Не вдалося видалити чат'`) і залишає рядок у доступному стані.

---

## 4. Пошук і редірект при видаленні в `Layout.jsx`

1. **Пошуковий рядок у сайдбарі:**
   - Стан `const [searchQuery, setSearchQuery] = useState('');`.
   - Блок `.sidebar__search` розміщується зверху над списком у `.sidebar` (одразу перед `.sidebar__nav--scroll`, щоб пошук був фіксований і не скролився разом зі списком чатів), показується коли `chats.length > 0`.
   - Містить `<input type="search" className="sidebar__search-input" value={searchQuery} onChange={...} placeholder="Пошук чатів…" aria-label="Пошук чатів" />` та кнопку очищення `×` (`aria-label="Очистити пошук"`), коли `searchQuery` не порожній. Натискання `Escape` у полі пошуку очищає запит.
2. **Відображення результатів:**
   - `filterSidebarChats(chats, workspaces, searchQuery)` повертає `{ filteredChats, matchingWorkspaceIds, isFiltering }`.
   - Групи `chatsByWorkspace` та `orphanChats` будуються з `filteredChats`.
   - У режимі `isFiltering`:
     - Workspace показується, лише якщо `matchingWorkspaceIds.has(String(workspace.id))` (тобто або його назва збіглася, або всередині є знайдені чати).
     - Якщо `filteredChats.length === 0` та немає жодного `matchingWorkspaceIds`, у списку показується `<li className="sidebar__empty">Нічого не знайдено</li>`.
3. **Редірект при видаленні активного чату:**
   - У `Layout.jsx`:
     ```javascript
     const handleDeleteChat = useCallback(async (chat) => {
       await deleteChat(chat.id);
       const activeMatch = location.pathname.match(/^\/chat\/(\d+)$/);
       if (activeMatch && String(chat.id) === activeMatch[1]) {
         const target = chat.workspace ? `/workspace/${chat.workspace}` : '/';
         navigate(target, { replace: true });
         closeMenu();
       }
     }, [deleteChat, location.pathname, navigate]);
     ```
   - Якщо видалено неактивний чат — користувач залишається на поточному маршруті, мобільне меню залишається відкритим.

---

## 5. Синхронізація назви у `ChatPage.jsx`

У [ChatPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ChatPage.jsx):
- `const { chats = [], refreshChats } = useChats();` (дефолт `[]` зберігає зворотну сумісність з існуючими моками тестів, які повертають лише `{ refreshChats }`).
- Коли користувач перебуває на `/chat/:chatId` (`!loadingChat && !streaming`), відстежуємо чат у `chats`:
  - Якщо `activeSidebarChat?.title` змінився і відрізняється від локального `title`, оновлюємо `setTitle(activeSidebarChat.title)`.
  - Щоб ця зовнішня синхронізація не провокувала зайвий autosave `PATCH`, використовуємо ref `syncedTitleRef`: перед `setTitle(activeSidebarChat.title)` записуємо `syncedTitleRef.current = activeSidebarChat.title`, а в `useEffect` автозбереження при `syncedTitleRef.current === title` скидаємо ref у `null` і виходимо без запуску таймера. Подальші зміни `messages` або `selectedModel` зберігаються у штатному режимі.

---

## 6. Стилі та тестування

### Стилі (`frontend/src/styles/layout.css`)
- Класи `.sidebar__search`, `.sidebar__search-input`, `.sidebar__search-clear`, `.sidebar__chat-row`, `.sidebar__chat-row--nested`, `.sidebar__chat-actions`, `.sidebar__chat-action-btn`, `.sidebar__chat-action-btn--danger`, `.sidebar__chat-rename`, `.sidebar__chat-rename-input`, `.sidebar__chat-confirm`, `.sidebar__chat-confirm-btn`, `.sidebar__chat-error`.
- Використання існуючих CSS-змінних (`--input-bg`, `--input-bg-focus`, `--color-border-subtle`, `--color-surface-hover`, `--color-primary`, `--color-primary-soft`, `--color-text`, `--color-text-muted`, `--color-danger`) гарантує коректний вигляд у Light, Dark і OLED темах.
- Кнопка видалення не спотворює ширину `.sidebar`: `.sidebar__chat-row` використовує `display: flex; align-items: center; min-width: 0;`, а `.sidebar__chat-link` має `flex: 1; min-width: 0;`.

### План тестування
1. `frontend/src/utils/sidebarChats.test.js` — фільтрація за назвою чату (регістронезалежна, кирилиця), фільтрація за назвою workspace, збереження чатів знайденого workspace, порожній/пробільний запит, відсутність збігів.
2. `frontend/src/context/ChatContext.rtl.test.jsx` — `renameChat` (успіх, оновлення списку, валідація порожньої назви, обрізка до 200 символів), `deleteChat` (успіх, видалення зі списку, прокидання помилки API).
3. `frontend/src/components/SidebarChatItem.rtl.test.jsx` — рендер, перехід по `NavLink`, інлайн-перейменування (`Enter`, `✓`, `Escape`, ігнор порожньої/незмінної назви, показ помилки API), інлайн-видалення (`Видалити?` → `Так` / `Ні`, `Escape`, показ помилки API).
4. `frontend/src/components/Layout.rtl.test.jsx` — поле пошуку (фільтрація, приховування порожніх груп, `Нічого не знайдено`, очищення кнопкою `×` / `Escape`), редірект на `/workspace/:id` або `/` при видаленні активного чату, відсутність редіректу при видаленні іншого чату, робота для адміна, куратора й студента.
5. [ChatPage.rtl.test.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ChatPage.rtl.test.jsx) — оновлення заголовка відкритого чату при зміні назви у `ChatContext` без зайвого `api.updateChat`.
6. Повний прогін: `npm run lint`, `npm test`, `npm run build`.
