# Changelog

Усі суттєві зміни проєкту документуються в цьому файлі (формат [Keep a Changelog](https://keepachangelog.com/uk/1.1.0/)).

## [Unreleased]

## [1.2.0] - 2026-12-26

### Security
- **Шифрування секретів HKDF v2**: оновлено `workspaces/crypto.py` до HKDF-SHA256 (`enc:v2:`) із явним `SecretDecryptionError`.
- **Token-only автентифікація віджета**: повністю видалено застарілу браузерну автентифікацію `data-api-key` — залишено лише workspace-обмежений `data-widget-token` (`wt_...`) та обмеження протоколів `http:`/`https:` у `widget.js`.
- **Meilisearch SSRF-захист**: блокування приватних, loopback, link-local, CGNAT (`100.64.0.0/10`) IP, внутрішніх Docker-хостів та HTTP-редиректів `3xx` через pooled `requests.Session` з `allow_redirects=False`.
- **Auth throttling fail-safe**: додано локальний in-memory fallback для `ClientIPScopedRateThrottle` при збої Redis із коректною `HTTP 429` (`Retry-After`).
- **CodeQL #3, #4 (`backend/llm/chat.py`)**: усунуто витік тексту винятків у JSON/SSE відповідях `_provider_error_response()`.
- **Оновлення залежностей та образів**: оновлено `pypdf==7.2.0`, `jsdom@31.3.0`, базові образи (`node:24.15.0-alpine`, `caddy:2.11.9-alpine`) та додано `apt-get upgrade -y` у `backend/Dockerfile` (`0` CRITICAL/HIGH CVE у `backend`, `0` уразливостей у `pip-audit` та `npm audit`).

### Changed
- **DB/HTTP пули та ресурси**: переведено `CONN_MAX_AGE=0` для gevent, додано `HTTPAdapter(pool_connections=16, pool_maxsize=64)`, `release_idle_db_connection()` у streaming/non-streaming `run_chat` та `telegram_poller`, а також лінивий fork-безпечний fallback-пул індексації в `workspaces/rag/tasks.py`.
- **Compliance та CI/CD**: закріплено версії Docker-образів, додано fail-closed CI-гейти ліцензій (`pip-licenses`, `license-checker-rseidelsohn`) і Trivy, оновлено `NOTICE` та перейменовано шаблон `TemplateTutor`.
- **Тести**: переведено фронтенд-тести хуків (`useChatStream`, `useChatSession`) на `jsdom` + `renderHook`, оновлено E2E-контракти та додано тести ізоляції, секретів і регресій.

### Fixed
- **ACID-транзакції та індексація**: атомарні транзакції та `select_for_update()` для ACID-бекапів (включно з rollback медіа та очищенням застарілих `workspace_documents` при restore), RAG-індексації, дедуплікації міграції `0020_documentchunk_unique_doc_chunk`, ротації ключів/паролів і захисту останнього superuser.
- **Telegram poller і pgvector**: виправлено обробку `DatabaseError` у `telegram_poller` (скидання ключа дедуплікації для retry), гонку історії та `/new` у `telegram/handlers.py`, а також кешування `_HNSW_CAPS` у `vector_search.py` при транзієнтних помилках БД.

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
