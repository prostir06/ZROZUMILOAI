# Дизайн FAQ-чіпів та привітання у веб-чаті

**Date:** 2026-11-23  
**Status:** Approved for Spec Review  
**Scope:** Backend (`backend/workspaces/serializers.py`, `backend/workspaces/tests/test_my_workspaces_faq.py`), Frontend (`frontend/src/components/chat/ChatEmptyState.jsx`, `frontend/src/components/chat/ChatEmptyState.rtl.test.jsx`, `frontend/src/pages/ChatPage.jsx`, `frontend/src/pages/ChatPage.rtl.test.jsx`, `frontend/src/context/WorkspaceContext.jsx`, `frontend/src/pages/WorkspacesPage.jsx`, `frontend/src/pages/workspaces/useWorkspacesAdmin.js`, `frontend/src/pages/workspaces/useWorkspacesAdmin.test.jsx`, `frontend/src/pages/workspaces/WorkspaceModal.jsx`, `frontend/src/styles/chat.css`)

---

## 1. Мета, вимоги та обраний підхід

Додати у порожній веб-чат **ZROZUMILOAI** привітальну картку активного workspace і швидкі клікабельні чіпи FAQ, щоб нові користувачі та студенти одразу бачили призначення асистента й могли запустити типовий діалог в один клік (аналогічно до Telegram-бота та embed-віджета).

### Підтверджені вимоги
1. **Єдине джерело конфігурації (Підхід A):**
   - Повністю перевикористовуються наявні поля [Workspace.embed_greeting](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/models.py#L69-L74) і [Workspace.embed_faq_questions](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/models.py#L75-L79), які вже налаштовуються в адмінці та застосовуються в Telegram-боті й embed-віджеті.
   - **0 міграцій БД**, **0 нових npm-залежностей**, **0 додаткових HTTP-запитів** при перемиканні workspace у бічній панелі (дані приходять у складі `GET /api/workspaces/my/`).
2. **Миттєва відправка в один клік:**
   - Натискання на FAQ-чіп негайно надсилає текст питання в поточний чат через існуючий конвеєр створення діалогу та потокової генерації (RAG + Meilisearch + Ollama), прибираючи порожній стан одразу після додавання першого повідомлення.
3. **Поведінка за порожніх або відсутніх налаштувань:**
   - Якщо `activeWorkspace` обраний і `embed_greeting` порожній, показується дефолтне привітання **`Вітаю! Я Помічник workspace «<Назва>».`** (аналогічно до [widget_views.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/widget_views.py#L50-L52)).
   - Якщо `embed_faq_questions` для workspace порожній — блок FAQ-чіпів **не рендериться** (без синтетичних заглушок).
   - Якщо адміністратор перебуває в режимі **«Без workspace»** (`!activeWorkspace`) — рендериться лаконічне запрошення **`Напишіть повідомлення, щоб почати розмову`** без картки та чіпів.

### Межі рішення (Non-Goals / YAGNI)
- Жодних нових полів БД або міграцій (`web_greeting`, `web_faq_questions`).
- Жодних окремих API-ендпоінтів або додаткових клієнтських запитів конфігу чату.
- Жодної телеметрії кліків по FAQ-чіпах.
- Після появи хоча б одного повідомлення (`messages.length > 0`) привітальна картка і чіпи не відображаються.

---

## 2. UX та поведінка

### 2.1. Стани порожнього чату (`messages.length === 0`)
1. **Активний workspace без FAQ-питань:**
   - Внутрішня область `.chat-messages` показує центровану картку `.chat-empty__card`:
     - аватар помічника (`/zrozumilo-assistant.png`, `width={44}`, `height={44}`, декоративний `alt=""`);
     - текст привітання `.chat-empty__greeting`: `activeWorkspace.embed_greeting` (якщо непорожній) або `Вітаю! Я Помічник workspace «${workspace.name}».`;
     - короткий підпис `.chat-empty__hint`: **`Напишіть повідомлення, щоб почати розмову`**.
2. **Активний workspace із налаштованими FAQ (`faqQuestions.length > 0`):**
   - Та сама картка `.chat-empty__card` з аватаром і привітанням;
   - підпис `.chat-empty__hint`: **`Оберіть швидке питання або напишіть своє нижче`**;
   - контейнер `<div className="chat-faq" role="group" aria-label="Швидкі питання">` зі списком кнопок `<button type="button" className="chat-faq__chip">` (до 8 питань).
3. **Режим адміністратора «Без workspace» (`!activeWorkspace`):**
   - Простий текстовий стан `.chat-empty` з `<p>Напишіть повідомлення, щоб почати розмову</p>` без аватара і чіпів.

### 2.2. Інтерактивність і блокування чіпів
- Чіпи мають атрибут `disabled={isChatDisabled}`, де `isChatDisabled = !selectedModel || (workspaceLocked && !selectedWorkspaceId) || loading || streaming`.
- Клік по активному чіпу:
  1. викликає `handleSelectFaq(question) -> sendMessage(question)`;
  2. блокує повторне натискання на час `loading`/`streaming`;
  3. переходить до потокової відповіді (`messages.length === 2`), прибираючи `<ChatEmptyState />`.
- `sendMessage(rawText, { clearInput = false } = {})` розділяє відправку з форми та з чіпа:
  - `handleSend` передає `{ clearInput: true }`, очищуючи поле вводу після запуску відправки;
  - `handleSelectFaq(question)` передає `{ clearInput: false }`, одразу відправляючи текст чіпа без підстановки у `<textarea>` і без втрати невідправленої чернетки користувача.

### 2.3. Уточнення підписів у формі workspace
У [WorkspaceModal.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/workspaces/WorkspaceModal.jsx#L93-L103):
- поле `workspace_embed_greeting`: **`Привітання чату / віджета (опційно)`**;
- поле `workspace_embed_faq`: **`Швидкі питання FAQ (чат, Telegram, віджет — по одному на рядок)`**.

---

## 3. Backend (`backend/workspaces/`)

### 3.1. Розширення `WorkspaceBriefSerializer` ([serializers.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/serializers.py#L252-L265))
Додати до `WorkspaceBriefSerializer` два read-only обчислювані поля:
- `embed_greeting = serializers.SerializerMethodField()`
- `embed_faq_questions = serializers.SerializerMethodField()`

У `Meta.fields` включити:
```python
(
    'id',
    'name',
    'system_prompt',
    'temperature',
    'model_names',
    'llm_provider',
    'embed_greeting',
    'embed_faq_questions',
)
```

Спільний чистий хелпер нормалізації FAQ `normalize_faq_questions(raw_faq)` у [serializers.py](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/serializers.py):
- якщо `not isinstance(raw_faq, list)`, повертає `[]`;
- пропускає нерядкові значення (`if not isinstance(item, str): continue`), обрізає пробіли (`item.strip()`), відкидає порожні, видаляє точні дублікати зі збереженням порядку, обрізає кожен рядок до 200 символів і лімітує список до перших **8** елементів;
- `WorkspaceSerializer.validate_embed_faq_questions` зберігає попередню перевірку типу (`ValidationError('FAQ має бути списком рядків')` для значень, що не є `list` / `None` / `''`) і далі делегує нормалізацію елементів у `normalize_faq_questions`;
- `WorkspaceBriefSerializer.get_embed_faq_questions(obj)` безпечно повертає `normalize_faq_questions(obj.embed_faq_questions)` (`[]` для неспискових значень у БД);
- `WorkspaceBriefSerializer.get_embed_greeting(obj)` повертає `obj.embed_greeting.strip()` якщо значення є рядком, інакше `''`.

Жодних змін прав доступу: [MyWorkspacesView](file:///d:/Antigravity/ZROZUMILOAI/backend/workspaces/views.py#L13-L21) (`GET /api/workspaces/my/`) уже доступний будь-якому `IsAuthenticated` користувачу лише для його призначених workspace (або всіх для `is_staff`).

---

## 4. Frontend архітектура та модулі

### 4.1. `frontend/src/components/chat/ChatEmptyState.jsx`
Експортує константу, чистий хелпер і презентаційний компонент:
- `export const MAX_FAQ_CHIPS = 8;`
- `export const DEFAULT_EMPTY_HINT = 'Напишіть повідомлення, щоб почати розмову';`
- `export function resolveWorkspaceWelcome(workspace)`:
  - Якщо `!workspace`: повертає `{ isWorkspace: false, greeting: DEFAULT_EMPTY_HINT, faqQuestions: [] }`.
  - Якщо `workspace` передано:
    - `customGreeting = typeof workspace.embed_greeting === 'string' ? workspace.embed_greeting.trim() : ''`;
    - `greeting = customGreeting || (workspace.name ? \`Вітаю! Я Помічник workspace «\${workspace.name}».\` : DEFAULT_EMPTY_HINT)`;
    - `faqQuestions`: фільтрує масив `workspace.embed_faq_questions` (якщо це масив), залишає рядки (`typeof item === 'string'`), застосовує `item.trim()`, відкидає порожні рядки та дублікати зі збереженням порядку, обмежує до `MAX_FAQ_CHIPS` (`8`).
    - повертає `{ isWorkspace: true, greeting, faqQuestions }`.
- `export default function ChatEmptyState({ workspace = null, disabled = false, onSelectFaq })`:
  - У режимі `!isWorkspace` рендерить `<div className="chat-empty"><p>{greeting}</p></div>`.
  - У режимі `isWorkspace` рендерить `.chat-empty` з `.chat-empty__card` (аватар, привітання, підказка й умовний список `.chat-faq` кнопок `.chat-faq__chip`).

### 4.2. Оновлення [ChatPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/ChatPage.jsx)
- Виділити спільну функцію `sendMessage(rawText, { clearInput = false } = {})`:
  - Перевіряє `!rawText?.trim() || !selectedModel || loading || streaming || (workspaceLocked && !selectedWorkspaceId)` → ранній `return`.
  - Формує `userMessage = { role: 'user', content: rawText.trim() }`, оновлює `messages`, опційно викликає `setInput('')` (коли `clearInput === true`), встановлює заголовок `buildChatTitle(userMessage.content)` для нового чату, створює чат через `api.createChat` за потреби та запускає `startStream`.
- `handleSend(event)` викликає `event?.preventDefault?.(); return sendMessage(input, { clearInput: true });`.
- `handleSelectFaq(question)` викликає `sendMessage(question, { clearInput: false });`.
- `isChatDisabled = !selectedModel || (workspaceLocked && !selectedWorkspaceId) || loading || streaming`.
- Замість статичного `<div className="chat-empty">...</div>` при `messages.length === 0` рендерить:
  `<ChatEmptyState workspace={activeWorkspace} disabled={isChatDisabled} onSelectFaq={handleSelectFaq} />`.

### 4.3. Синхронізація контексту після змін в адмінці
- **[WorkspaceContext.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/context/WorkspaceContext.jsx):** додати експорт `export function useOptionalWorkspaces() { return useContext(WorkspaceContext); }`, який повертає `null` поза `WorkspaceProvider` (зберігаючи сувору помилку у `useWorkspaces()` і не ламаючи ізольовані тести [WorkspacesPage.rtl.test.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/WorkspacesPage.rtl.test.jsx) та [useWorkspacesAdmin.test.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/workspaces/useWorkspacesAdmin.test.jsx)).
- **[useWorkspacesAdmin.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/workspaces/useWorkspacesAdmin.js):** приймати опційний колбек `onWorkspacesChange = null` у параметрах хука; після успішного створення/оновлення (`handleSubmit`) або видалення (`handleDelete`) викликати `await onWorkspacesChange?.()`, але в `try/catch` (або безпечний виклик) без поломки адмінського списку, якщо оновлення контексту не встигло або викинуло помилку (помилку логувати через `console.warn`).
- **[WorkspacesPage.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/pages/WorkspacesPage.jsx):** отримувати `const workspaceContext = useOptionalWorkspaces();` і передавати `useWorkspacesAdmin({ onWorkspacesChange: workspaceContext?.refreshWorkspaces })`.

### 4.4. Стилі ([chat.css](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/styles/chat.css))
- Розширити `.chat-empty` для вертикального центрування `.chat-empty__card` із комфортним відступом (`padding: 1.5rem 1rem`).
- `.chat-empty__card`: компактна картка (`max-width: 560px; width: 100%; text-align: center;`), фон `var(--color-surface-solid)`, рамка `1px solid var(--color-border-subtle)`, скруглення `var(--radius-lg)`, м'яка тінь `var(--shadow-soft)`.
- `.chat-empty__avatar`: `width: 44px; height: 44px; border-radius: 50%; object-fit: cover; margin: 0 auto 0.75rem;`.
- `.chat-empty__greeting`: `font-size: 1rem; font-weight: 600; color: var(--color-text); line-height: 1.5;`.
- `.chat-empty__hint`: `font-size: 0.875rem; color: var(--color-text-muted); margin-top: 0.375rem;`.
- `.chat-faq`: `display: flex; flex-wrap: wrap; justify-content: center; gap: 0.5rem; margin-top: 1.125rem;`.
- `.chat-faq__chip`:
  - оформлення під усі теми (`background: var(--btn-ghost-bg); color: var(--color-text); border: 1px solid var(--color-border-subtle); border-radius: 999px; padding: 0.5rem 0.9rem; font-size: 0.875rem; line-height: 1.35; white-space: normal; text-align: left; cursor: pointer; transition: all var(--transition);`);
  - hover/focus-visible: `border-color: var(--color-primary); background: var(--color-primary-soft); color: var(--color-primary);` + `outline: 2px solid var(--color-primary); outline-offset: 2px;`;
  - disabled: `opacity: 0.5; cursor: not-allowed;` без hover-ефекту;
  - повага до `@media (prefers-reduced-motion: reduce)` (`transition: none;`).

---

## 5. Обробка помилок і граничних випадків

1. **Пошкоджені або надлишкові дані FAQ у БД чи API:** і `WorkspaceBriefSerializer`, і `resolveWorkspaceWelcome` перевіряють тип `list` / `Array.isArray`, фільтрують нерядкові або порожні значення, дедуплікують і лімітують до 8 чіпів.
2. **Подвійний клік або відправка під час стрімінгу:** захищено одночасно через `disabled={isChatDisabled}` на кнопках і перевірку `loading || streaming` усередині `sendMessage`.
3. **Користувач без вибраної моделі або без workspace:** чіпи лишаються видимими для ознайомлення (якщо workspace обрано), але неактивними (`disabled`), запобігаючи некоректним API-викликам.
4. **Довгі питання на вузьких екранах (`390px`):** `max-width: 100%; white-space: normal; word-break: break-word;` у `.chat-faq__chip` гарантують перенос рядків без горизонтального скролу.
5. **Помилка фонового оновлення `refreshWorkspaces` після збереження в адмінці:** загорнута в `try/catch` із `console.warn`, щоб форма адмінки завжди коректно закривалась після успішного `PATCH`/`POST`/`DELETE`.

---

## 6. Стратегія тестування та критерії приймання

### 6.1. Backend (`backend/workspaces/tests/test_my_workspaces_faq.py`)
- Перевірка `GET /api/workspaces/my/` для призначеного користувача й адміна:
  - повертаються поля `embed_greeting` і `embed_faq_questions`;
  - кастомне привітання обрізається по краях, порожнє лишається `''`;
  - FAQ список фільтрує порожні рядки, прибирає дублікати й обрізається до 8 елементів;
  - неспискове значення (`None` / словник) безпечно серіалізується як `[]`.

### 6.2. Frontend (`Vitest` + `React Testing Library`)
- **`frontend/src/components/chat/ChatEmptyState.rtl.test.jsx`** (`// @vitest-environment jsdom`):
  - Unit-перевірки `resolveWorkspaceWelcome` (`null`, дефолтне привітання, кастомне привітання, дедуплікація та ліміт 8);
  - компонент рендерить дефолтне привітання без блоку чіпів, коли `embed_faq_questions` порожній;
  - рендерить кастомне привітання + групу «Швидкі питання» і викликає `onSelectFaq(question)` при кліку;
  - блокує клік при `disabled={true}`.
- **`frontend/src/pages/ChatPage.rtl.test.jsx`:**
  - Додаткові тести: відображення привітання та FAQ-чіпів у порожньому чаті workspace; клік по FAQ-чіпу викликає `api.createChat` + `api.chatStream` з текстом чіпа, рендерить відповідь і прибирає порожній стан; при відсутності моделей чіпи мають атрибут `disabled`.
- **`frontend/src/pages/workspaces/useWorkspacesAdmin.test.jsx`:**
  - Додатковий тест: виклик `onWorkspacesChange` після збереження та видалення workspace, а також стійкість до відхилення промісу `onWorkspacesChange` (`console.warn`).

### 6.3. Критерії приймання (Verification Gates)
- Django tests для `workspaces`: усі тести проходять зеленим.
- `npm run lint` (`eslint src --max-warnings=0`): **0 помилок, 0 попереджень**.
- `npm test`: усі тести frontend проходять зеленим.
- `npm run build`: чиста production-збірка Vite.
- `git diff`: жодних нових файлів міграцій у `backend/workspaces/migrations/` і жодних змін у `frontend/package.json`.
