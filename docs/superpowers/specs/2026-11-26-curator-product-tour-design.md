# Дизайн інтерактивного гіда (Product Tour) для куратора

**Date:** 2026-11-26
**Status:** Approved for Implementation Planning
**Scope:**
- Frontend: [tourSteps.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/tour/tourSteps.js), [tourStorage.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/tour/tourStorage.js), [TourContext.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/context/TourContext.jsx), [Layout.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/Layout.jsx)
- Tests: [tourSteps.test.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/tour/tourSteps.test.js), [tourStorage.test.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/tour/tourStorage.test.js), [TourOverlay.rtl.test.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/tour/TourOverlay.rtl.test.jsx), [TourIntegration.rtl.test.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/tour/TourIntegration.rtl.test.jsx)

---

## 1. Мета, вимоги та обраний підхід

Додати спеціалізований інтерактивний гід (Product Tour) для ролі **куратора (`isCurator`)**, щоб викладачі одразу бачили повний робочий маршрут: від призначених workspace та тестування чату до інструментів у **«Кабінеті куратора»** (`Workspaces`: RAG-документи, FAQ-підказки, аналітика та `Chats Info`: журнал чатів, `handoff`, LLM-аналіз, експорт датасетів).

### Ключові рішення
1. **Нульові зміни на backend (`0 змін у Django / 0 міграцій / 0 нових пакетів`).**
2. **Окремий профіль кроків (`CURATOR_TOUR_STEPS` — 7 кроків)** поверх існуючої архітектури [TourOverlay.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/tour/TourOverlay.jsx) та [TourContext.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/context/TourContext.jsx).
3. **Роль-залежний ключ збереження у `localStorage` для куратора:**
   - Формат для куратора: `zrozumiloai_tour_completed_${version}_curator_${userId}` (`zrozumiloai_tour_completed_v1_curator_42`).
   - Формат для студента та адміністратора залишається без змін (`zrozumiloai_tour_completed_v1_${userId}`), щоб **не показувати** повторний тур чинним користувачам, які вже його закрили, але при підвищенні користувача до куратора авто-тур спрацює рівно 1 раз.
4. **Межі рішення (Non-Goals / YAGNI):**
   - Не змінювати `TOUR_VERSION` (`'v1'`) і не змінювати кроків `USER_TOUR_STEPS` або `ADMIN_TOUR_STEPS`.
   - Не переносити стан туру на сервер.

---

## 2. Сценарій `CURATOR_TOUR_STEPS` та API `tourSteps.js`

### 2.1. Кроки куратора (`CURATOR_TOUR_STEPS`, 7 кроків)

1. **`curator-welcome`**
   - `title`: `'Кабінет куратора ZROZUMILOAI'`
   - `description`: `'Огляд інструментів викладача: тестування призначених курсів, керування базою знань RAG, аналітика звернень та робота із журналом чатів.'`
   - `target`: `null`, `placement`: `'center'`
   - `route`: `'/'`, `matchPrefixes`: `['/', '/workspace/', '/chat/', '/admin/workspaces', '/admin/chats']` *(не перекидає куратора, якщо він запустив гід у чаті або вже всередині «Кабінету куратора»; зі сторонніх маршрутів на кшталт `/profile` спрямовує на `/`)*
2. **`curator-sidebar`**
   - `title`: `'Призначені workspace та пошук чатів'`
   - `description`: `'У бічній панелі зібрані закріплені за вами workspace із моделями, а також швидкий пошук, перейменування й видалення діалогів.'`
   - `target`: `'sidebar-nav'`, `placement`: `'right'`
   - `route`: `'/'`, `matchPrefixes`: `['/', '/workspace/', '/chat/']`
3. **`curator-chat`**
   - `title`: `'Тестування чату, RAG та експорт'`
   - `description`: `'Перевіряйте якість відповідей у призначених курсах, переглядайте цитати RAG-документів, оцінки й експортуйте діалог у Markdown, текст або PDF.'`
   - `target`: `'chat-input'`, `placement`: `'top'`
   - `route`: `'/'`, `matchPrefixes`: `['/', '/workspace/', '/chat/']`
4. **`curator-cabinet-entry`**
   - `title`: `'Вхід у «Кабінет куратора»'`
   - `description`: `'Натисніть цю кнопку в нижній частині панелі, щоб перейти до керування призначеними курсами та аналітикою студентів.'`
   - `target`: `'sidebar-admin-btn'`, `placement`: `'right'`
   - `route`: `null`, `matchPrefixes`: `[]`
5. **`curator-workspaces`**
   - `title`: `'Workspaces, RAG, FAQ та аналітика'`
   - `description`: `'Редагуйте системний промпт, завантажуйте й переіндексуйте документи бази знань (RAG), налаштовуйте FAQ-підказки та відстежуйте прогалини знань.'`
   - `target`: `'workspaces-header'`, `placement`: `'bottom'`
   - `route`: `'/admin/workspaces'`, `matchPrefixes`: `['/admin/workspaces']`
6. **`curator-chats-info`**
   - `title`: `'Журнал чатів і handoff'`
   - `description`: `'Переглядайте звернення з Web, Telegram та віджетів, позначайте запити «Покликати людину» як вирішені, запускайте LLM-аналіз і експортуйте датасети.'`
   - `target`: `'chats-info-header'`, `placement`: `'bottom'`
   - `route`: `'/admin/chats'`, `matchPrefixes`: `['/admin/chats']`
7. **`curator-finish`**
   - `title`: `'Профіль і повторний запуск гіда'`
   - `description`: `'Тур завершено! У профілі можна змінити тему або пароль, а цей гід завжди доступний кнопкою «Гід» у шапці.'`
   - `target`: `'header-tour-btn'`, `placement`: `'bottom'`
   - `route`: `null`, `matchPrefixes`: `[]`

### 2.2. Допоміжні функції
- **`getTourRole({ isAdmin = false, isCurator = false } = {})`**
  - Повертає `'admin'`, якщо `isAdmin` істинне (пріоритет адміна вищий за куратора);
  - інакше `'curator'`, якщо `isCurator` істинне;
  - інакше `'user'`.
- **`getTourSteps(roleOrIsAdmin = false)`**
  - Якщо передано рядок: `'admin' -> ADMIN_TOUR_STEPS`, `'curator' -> CURATOR_TOUR_STEPS`, інакше `USER_TOUR_STEPS`.
  - Якщо передано обʼєкт (`{ isAdmin, isCurator }`): делегує в `getTourSteps(getTourRole(roleOrIsAdmin))`.
  - Якщо передано boolean (`isAdmin`): `true -> ADMIN_TOUR_STEPS`, `false -> USER_TOUR_STEPS` (повна зворотна сумісність).

---

## 3. Сховище, `TourContext.jsx` та якір у `Layout.jsx`

### 3.1. [tourStorage.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/tour/tourStorage.js)
- `getTourStorageKey(userId, version = TOUR_VERSION, role = null)`:
  - Перевірка `userId` без змін (`null | undefined | '' -> null`).
  - Якщо `role === 'curator'` → `` `${KEY_PREFIX}_${version}_curator_${userId}` ``.
  - Інакше → `` `${KEY_PREFIX}_${version}_${userId}` ``.
- `isTourCompleted(userId, version = TOUR_VERSION, role = null)`, `markTourCompleted(userId, version = TOUR_VERSION, role = null)` і `resetTourCompletion(userId, version = TOUR_VERSION, role = null)` передають `role` до `getTourStorageKey`.

### 3.2. [TourContext.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/context/TourContext.jsx)
- Отримує `isCurator` з `useAuth()` (`const { user, loading, isAuthenticated, isAdmin, isCurator } = useAuth();`).
- Визначає:
  - `const tourRole = getTourRole({ isAdmin: Boolean(isAdmin), isCurator: Boolean(isCurator) });`
  - `const storageRole = tourRole === 'curator' ? 'curator' : null;`
  - `const steps = useMemo(() => getTourSteps(tourRole), [tourRole]);`
- `autoStartedUserRef`: порівнює й зберігає складений маркер `` `${userKey}:${tourRole}` ``. Якщо роль користувача змінюється на `'curator'`, `isTourCompleted(userKey, TOUR_VERSION, 'curator')` перевіряється незалежно від студентського туру.
- У `completeTour`: викликає `markTourCompleted(userKey, TOUR_VERSION, storageRole)`.

### 3.3. [Layout.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/Layout.jsx)
- На `<NavLink ... className="sidebar__admin-btn...">` у футері сайдбару додати атрибут `data-tour="sidebar-admin-btn"`.

---

## 4. План тестування та верифікації

1. [tourSteps.test.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/tour/tourSteps.test.js): кількість кроків `CURATOR_TOUR_STEPS` (`7`), унікальні ID, валідні `placement`, непорожні українські тексти, тестування `getTourRole` та всіх варіантів виклику `getTourSteps`, перевірка `doesPathMatchStep` для `/workspace/3`, `/admin/workspaces`, `/admin/chats`.
2. [tourStorage.test.js](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/tour/tourStorage.test.js): перевірка `zrozumiloai_tour_completed_v1_curator_<id>`, незалежності від ключа без ролі (`user`/`admin`) та зворотної сумісності.
3. [TourOverlay.rtl.test.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/tour/TourOverlay.rtl.test.jsx): автозапуск 7-крокового туру куратора, збереження в ключ `curator` (без зачіпання студентського/звичайного ключа), сценарій зміни ролі на куратора.
4. [TourIntegration.rtl.test.jsx](file:///d:/Antigravity/ZROZUMILOAI/frontend/src/components/tour/TourIntegration.rtl.test.jsx): інтеграція кураторського туру з `Layout` + `AdminLayout` (`data-tour="sidebar-admin-btn"`, `data-tour="workspaces-header"`, `data-tour="chats-info-header"`).
5. Повний прогін: `npm run lint`, `npm test`, `npm run build`.
