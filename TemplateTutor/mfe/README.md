# Open edX Learning MFE — footer slot для віджета ZrozumiloAI

Legacy LMS тема (`zrozumilo/lms`) **не** покриває Learning MFE (Tutor 21+).
Для MFE потрібен frontend plugin з `org.openedx.frontend.layout.footer` (FPF).

## Швидкий шлях (рекомендовано)

1. Додайте посилання «Підтримка» у footer MFE на ваш ZrozumiloAI URL
   (наприклад `https://chat.example.com`), або
2. Підключіть `widget.js` через custom frontend plugin (див. нижче).

## Автоматичне підключення через Tutor plugin (Turnkey)

Починаючи з версії з підтримкою `tutormfe`, [`../tutorzrozumilo/plugin.py`](../tutorzrozumilo/plugin.py) автоматично додає патч `mfe-env-config-buildtime-learning` для слота `org.openedx.frontend.layout.footer.v1` у Learning MFE:

1. Увімкніть плагін: `tutor plugins enable zrozumilo`
2. Задайте параметри `ZROZUMILOAI_WIDGET_JS_URL`, `ZROZUMILOAI_WIDGET_TOKEN`, `ZROZUMILOAI_WIDGET_ORIGIN` (опційно `ZROZUMILOAI_MFE_ENABLED: true`).
3. Перезберіть MFE-образ: `tutor images build mfe && tutor local launch`

Віджет автоматично визначає `course-v1:...` із URL та оновлює `openedxCourseId` при SPA-переходах (`pushState`/`replaceState`/`popstate`).

## Мінімальний frontend plugin (ручне підключення)

Каталог-приклад: [`footer-plugin.example.jsx`](footer-plugin.example.jsx).

Ідея: у slot `footer` (або `footer_slot`) динамічно підключити `widget.js` через `useEffect` (як у `footer-plugin.example.jsx`, із `dataset.zrozumiloWidget = '1'` та `dataset.openedxCourseId`), а при SPA-переході між курсами оновити `dataset.openedxCourseId` і надіслати подію `zrozumiloai-course-change`:

```js
existingScript.dataset.openedxCourseId = nextCourseId;
window.dispatchEvent(new CustomEvent('zrozumiloai-course-change', { detail: { courseId: nextCourseId } }));
```

Для програмного очищення віджета при демонтажі доступний `window.ZrozumiloAIWidget?.destroy()`.

Кроки (загальна схема для `@edx/frontend-component-footer` / FPF):

1. Створіть npm-пакет plugin з `env.config.js` / `module.config.js` за документацією Tutor MFE.
2. Зареєструйте slot для footer.
3. Зберіть Learning MFE з plugin і задеплойте через Tutor (`tutor config` + rebuild MFE image).

Змінні:

| Env | Приклад |
|-----|---------|
| `ZROZUMILOAI_WIDGET_JS_URL` | `https://chat.example.com/widget.js` |
| `ZROZUMILOAI_WIDGET_TOKEN` | `wt_...` (з адмінки Workspaces) |
| `ZROZUMILOAI_WIDGET_ORIGIN` | `https://chat.example.com` (для CSP у `tutorzrozumilo/plugin.py`) |

## Перевірка

- Legacy LMS: віджет у `body-extra.html` після `settheme zrozumilo`.
- Learning MFE: footer slot містить script tag / кнопку підтримки.
- CSP LMS/MFE дозволяє `script-src` / `connect-src` origin чату (див. `tutorzrozumilo/plugin.py`).

## Обмеження

- Цей репозиторій не шипить готовий published npm MFE plugin — лише приклад і docs.
- CMS/Studio theme не входить у scope (див. основний README).
