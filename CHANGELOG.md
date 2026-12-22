# Changelog

Усі суттєві зміни проєкту документуються в цьому файлі (формат [Keep a Changelog](https://keepachangelog.com/uk/1.1.0/)).

## [Unreleased]

## [1.1.0] - 2026-12-22

### Added
- **OpenAPI 3 (`drf-spectacular`)**: інтерактивна документація API на `/api/schema/`, `/api/docs/`, `/api/redoc/`, схеми автентифікації `ApiKeyAuth` та `WidgetTokenAuth`, типізовані `SerializerMethodField`, уніфікований формат помилок і опційна пагінація списків.
- **RAG та Golden QA**: український нечіткий пошук `pg_trgm` у гібридному пошуку (RRF) та management-команда `python manage.py run_golden_eval` для регресійної оцінки.
- **Доступні сповіщення та діалоги (`Toast` + `ConfirmDialog`)**: `NotificationProvider`, `ToastContainer` і `ConfirmDialog` (`role="alertdialog"`) із заміною всіх `window.alert` / `window.confirm`.
- **Повне RTL та Playwright E2E покриття**:
  - Нові Vitest RTL-тести для `DocumentsRagSection`, `useWorkspaceDocuments`, `UsersPage` (CRUD + API key + захист самозняття прав), `ModelsPage` (SSE pull + delete) і `ProfileLayout` (logout).
  - Playwright Chromium E2E (`frontend/playwright.config.js`) для auth/RBAC, SSE-стрімінгу, embed-віджета, адмін-панелей (Workspaces, Backups, Telegram Bots, Users CRUD, Profile/Logout, Chats Info, RAG Documents) та окремий `e2e` job у CI.
- **Offline-ready асети**: локальний `frontend/public/favicon.svg` для SPA та `/embed.html`.
- **CI/CD посилення**: `pip-audit`, `backend-postgres` (PostgreSQL + pgvector + Redis) та розширені `compose` smoke-перевірки (`telegram_poller` healthcheck + CSP-перевірка `/embed.html`).

### Changed
- **Frontend архітектура і продуктивність**: винесено хуки `useWorkspaceChats` і `useChatWorkspaceModel`, спільний модуль `utils/format.js`, делегування `safeCopyToClipboard` у `copyTextToClipboard`, додано `jsconfig.json`, оптимізовано чанки (`ChatPage.jsx` і `TourOverlay.jsx` з lazy CSS-розбиттям, throttling markdown під час стрімінгу).
- **Backend надійність і продуктивність**: fail-closed Redis poll lock для `telegram_poller`, усунуто N+1 запити у workspaces, додано стрімінг CSV-експорту аналітики, виправлено таймзону `today`, відкладено видалення файлів до `on_commit`, прибрано невикористовувані налаштування й актуалізовано `README.md`.

### Security
- Закрито всі 122 Dependabot-алерти та 12 CodeQL-алертів: оновлено `Django` (`5.2.20`), `djangorestframework` (`3.18.3`), `requests` (`2.33.1`), `cryptography` (`50.0.2`), `python-dotenv` (`1.2.4`), `pypdf` (`6.21.4`), `vite` (`^6.4.6`), `vitest` (`^4.1.12`), `cross-spawn` (`>=7.1.1`) та `semver` (`6.3.2`).
- Суворіший CSP у `Caddyfile` (`'self'` без зовнішніх Google Fonts + `form-action 'self'` на `/embed.html`).
- Посилено `sanitize_csv_cell` проти CSV/Excel formula injection із leading whitespace/newlines.
- Посилено перевірки завантажень RAG, налаштувань проксі та прав доступу.
