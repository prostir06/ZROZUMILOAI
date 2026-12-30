# Changelog

Усі суттєві зміни проєкту документуються в цьому файлі (формат [Keep a Changelog](https://keepachangelog.com/uk/1.1.0/)).

## [Unreleased]

## [1.4.1] - 2026-12-30

### Security
- **Embed Markdown ReDoS (`embed/utils.js`)**: замінено вкладені квантифікатори в URL-регексі на лінійний `O(n)` патерн (закрито CodeQL `#16`).
- **`scripts/ensure_admin.sh`**: замінено `source .env` на безпечний построковий парсер, щоб значення з пробілами (`EMBED_FRAME_ANCESTORS`) не виконувались як команди shell.

### Fixed
- **Таймаути та стабільність запитів (`base.js`, `docker-compose.prod.yml`)**:
  - Розширено фронтенд-таймаут до `300s` для `POST /chats/logs/analysis/`, `/ollama/models/pull/`, `/backups/` та `/rag-golden/run/` із нормалізацією query-рядка та українізацією повідомлення.
  - Вирівняно `PROD_GUNICORN_TIMEOUT` (`120s → 300s`) у `docker-compose.prod.yml`, додано `CELERY_BROKER_URL`/`CELERY_RESULT_BACKEND` для `telegram_poller` і закоментовано `POSTGRES_CONN_MAX_AGE` у `.env.example` для коректної роботи `gevent`.
- **UI, Embed та Backups**:
  - Виправлено сигнатуру `useDialogFocusTrap({ isOpen, containerRef, onClose })` у `WorkspaceChatDetailModal.jsx` (відновлено роботу `Escape` та Tab focus-trap).
  - У `DashboardPage.jsx` `/api/health/` переведено на `api.request('/health/')`.
  - У `widget.js` виправлено перевірку 15s таймауту завантаження iframe через прапорець `readyReceived`; у `footer-plugin.example.jsx` усунуто гонку `async`-скрипта при зміні `courseId`.
  - Додано `min-height: 100dvh` для `.auth-page`, `DEBUG`-логування `OSError` у `_stream_restore_psql`, lock `backups:scheduled_lock` у `manage.py create_backup` та дозвіл на оновлену ліцензію `numpy:2.6.0` у CI.

### Docs & Tests
- Синхронізовано `SECURITY.md`, `README.md`, `docs/ARCHITECTURE.md`, `docs/ops/vps-runbook.md`, `TemplateTutor/mfe/README.md` та `.env.example`.
- Додано unit-тести для таймаутів `base.js`, `Escape` у `WorkspaceChatDetailModal`, `widget.js` timeout, `TelegramBotsPage` alert та `sse.js` `AbortError` (`466` frontend-тестів).

## [1.4.0] - 2026-12-29

### Added
- **UX для кураторів і адміністраторів (`WorkspaceChatDetailModal.jsx`, `UsersPage.jsx`, `RegisterPage.jsx`)**: модальне вікно перегляду повного діалогу (`prompt`/`response`) з 1-кліковим додаванням запитання до Golden QA Set, візуальним фідбеком копіювання API-ключа (`Скопійовано ✓`) і кнопкою копіювання ключа після реєстрації.
- **Embed Widget v2 та Open edX MFE (`embed/utils.js`, `embed-app.js`, `widget.js`, `footer-plugin.example.jsx`)**: безпечне форматування Markdown (inline `<code>`, `**bold**`, `http(s)://` посилання з підтримкою дужок у URL, списки `• `), збереження історії в `sessionStorage` за хешованим ключем токена та курсом, динамічна синхронізація `courseId` через подію `zrozumiloai-course-change` і `window.ZrozumiloAIWidget.destroy()`.
- **Telegram Webhook, Celery-доставка та retention (`workspaces/telegram/webhook_views.py`, `tasks.py`, `chats/tasks.py`)**: неблокуючий webhook-ендпоінт із `ScopedRateThrottle`, лімітом тіла `128 KiB`, дедуплікацією `update_id`, прокиданням `request_id` у Celery-воркер і політикою очищення старих `TelegramChatSession`.
- **Планові бекапи та потоковий restore (`backups/tasks.py`, `backups/engine/postgres.py`)**: Celery-задача `create_scheduled_backup` із розподіленим lock і ротацією архівів, а також потокове відновлення PostgreSQL через `stdin` `psql` без дублювання SQL-файлу на диску.
- **Якість коду та тестування (`eslint.config.js`, `playwright.config.js`)**: розширено ESLint (`--max-warnings=0`) на `public/widget.js` та `e2e/`, додано мобільний профіль `mobile-chromium` (`Pixel 5`) і скрипт `npm run test:e2e:mobile`.

### Changed
- **Інкрементальний RAG re-ingest (`workspaces/rag/ingest.py`)**: diff-оновлення `DocumentChunk` за `content_hash` із збереженням PK незмінних чанків, легковаговим `.values()` без повторного читання 768-float векторів під `select_for_update()` та збереженням `READY`-чанків при збої повторної індексації.
- **Продуктивність, інфраструктура та архітектура (`ssrf.py`, `observability.py`, `docker-compose.yml`, `ci.yml`)**: спільний SSRF-безпечний HTTP-транспорт, типізовані помилки LLM, оновлення `gunicorn==23.0.0`, індекс `WorkspaceChatLog.feedback`, кешування списку моделей і Prometheus-метрик, розділення Redis DB (cache/results/broker), `no-new-privileges:true` і ротація логів у Docker, кешування Buildx/Playwright у CI.

### Fixed
- **Безпека та надійність**: усунуто pipe deadlock, приховування `BrokenPipeError` і ризик `\!`-метакоманд у `_stream_restore_psql`, захищено `sessionStorage` від `SecurityError` у cross-origin iframe, виправлено `href` attribute breakout у Markdown-парсері embed-віджета, додано `inactivityTimeoutMs: 90000` SSE watchdog і захист від витоку таймерів/подвійного сабміту.
- **Логіка й UI (`/ui-code-review`, `/review-full`)**: виправлено фільтр `workspace_id` у `WorkspaceChatLogAnalysisView`, врахування `TELEGRAM_CHAT_SLOT_WAIT_SECONDS=0`, TOCTOU при очищенні Telegram-сесій, а також оформлення `WorkspaceChatDetailModal`, `role="alert"` у `renderStatus`, `44×44px` touch-targets і `100dvh` у мобільному віджеті.

### Tests
- Розширено покриття до **724** backend-тестів та **460** frontend-тестів (**75** файлів) з перевірками граничних і негативних сценаріїв.

## [1.3.1] - 2026-12-27

### Fixed
- **Резервне копіювання під Gunicorn `gevent` (`backups/views.py`, `backups/services.py`)**: прибрано запуск `pg_dump` у нативному `threadpool` (що викликало `TypeError` на дочірніх процесах під `gevent.monkey.patch_all()`), натомість синхронні `archive.pack_archive()` і файловий `sqlite.dump_sqlite()` винесено у `gevent.get_hub().threadpool` через `_run_blocking_in_threadpool()`, щоб не блокувати event loop.
- **UI та доступність (`/ui-code-review` і `/review-full`)**:
  - Виправлено втрату фокусу та автоскрол при введенні тексту в `WorkspaceModal.jsx` (ref для `onFormCancel` + `useCallback` для `resetForm` у `useWorkspacesAdmin.js`) та додано захист від закриття форми по `Escape`, коли відкрито `ConfirmDialog`.
  - Виправлено конфлікт `onClick` і `onMouseEnter`/`onFocus` у `TimelineChart.jsx` через розділення `pinnedIndex` та `hoveredIndex`.
  - Виправлено роботу `isMountedRef` у `ChatExportMenu.jsx` під React 18 `<StrictMode>`.
  - Усунено приховування банера помилки `DashboardPage.jsx` при живому `/api/health/` і відновлено контекст у `console.error`.
  - Відновлено прокидання помилок піну чату в `Layout.jsx` для коректного відображення в `SidebarChatItem.jsx`.
  - Додано захист від подвійного сабміту (`if (loading) return;`) у `PasswordPage.jsx` і `RegisterPage.jsx`, блокування всіх кнопок видалення під час активного видалення в `UsersPage.jsx` та очищення/ізоляцію модальних помилок у `TelegramBotsPage.jsx`.
  - Покращено обробку `handleFeedback` в `embed-app.js` (екранування `logId` через `CSS.escape`, очищення `#embed-status` після успішної повторної спроби, контраст `--color-on-primary` у `embed-dom.js`).

### Changed
- Видалено застарілі історичні плани та специфікації з `docs/superpowers/`.

### Tests
- Додано регресійні тести для `_run_blocking_in_threadpool` (`test_services.py`), а також для клієнтської валідації, double-submit guard-ів, помилок API, фокусу `WorkspaceModal`, `TimelineChart` і `applyThemeColor` у фронтенді (`73` файли, `441` тест).

## [1.3.0] - 2026-12-27

### Added
- **OpenAI-сумісний LLM-провайдер (`backend/llm/openai_compat_provider.py`, `WorkspaceModal.jsx`)**: підтримка `vLLM`, `LiteLLM` та віддалених GPU-кластерів (`llm_provider=openai_compat`, `openai_base_url`, шифрування `openai_api_key` через `enc:v2:`) із адаптацією SSE-стріму під контракт Ollama, connect-time захистом від SSRF/DNS-rebinding та обходом локального admission-слота Ollama.
- **Спостережуваність і retention (`config/observability.py`, `chats/tasks.py`)**: маршрут `/api/metrics/`, метрики зайнятості слотів Ollama, кількості й віку бекапів, лічильників HTTP `429`/`503` та щоденна політика зберігання чат-логів (`CHAT_LOG_RETENTION_DAYS`, `CHAT_LOG_RETENTION_MODE=anonymize|delete`) у `celery beat`.
- **Ops, CI та документація**: сервіс `celery beat`, авторелізний workflow `.github/workflows/release.yml`, таймаути CI/CodeQL, `SECURITY.md`, шаблони PR/Issue та [ARCHITECTURE.md](docs/ARCHITECTURE.md).

### Changed
- **Декомпозиція та продуктивність**: розділено `meilisearch_search.py` на `meilisearch_http.py`, `meilisearch_openedx.py` і фасад; впроваджено інкрементальну SHA-256 RAG-індексацію (`DocumentChunk.content_hash`, міграція `0021`); винесено легкий runtime тем (`frontend/src/themes/runtime.js`) із лінивим завантаженням `presets.js`.
- **Оновлення базових образів і залежностей**: `python:3.12.16-slim`, `node:24.24.0-alpine`, `ollama/ollama:0.9.0`, `react-router-dom@7.18.8`, `globals@17.15.1`, `actions/upload-artifact@v7`, `github/codeql-action@v4`, `ruff@0.17.4`.

### Security
- Посилено SSRF-фільтрацію URL (`trust_env=False`, заборона userinfo/query/fragment і керуючих символів, `NewConnectionError` при DNS-rebinding) та усунуто expression injection у `.github/workflows/release.yml`.

### Fixed
- Виправлено streaming-адаптер `_OpenAIToOllamaStreamResponse.iter_lines()` (повернення UTF-8 `bytes` і валідація SSE-відповідей), ізоляцію глобального `OPENAI_COMPAT_API_KEY` від кастомних workspace URL, сканування `BACKUP_DIR` при порожньому значенні, батчинг у `apply_chat_log_retention()` та `close_old_connections()`.

## [1.2.2] - 2026-12-27

### Security
- **Connect-time SSRF pinning (`meilisearch_search.py`)**: замінено постфактум-перевірку `_assert_safe_peer_ip(resp)` на `_SSRFSafeHTTPAdapter` + `_connect_validated_socket()` із одноразовим DNS-резолвом, перевіркою всіх IP та pinning валідованого IP (зі збереженням TLS SNI і `Host`).
- **Ізоляція `ClientIPScopedRateThrottle.get_ident()` (`accounts/throttling.py`)**: при `TRUST_X_FORWARDED_FOR=False` або порожніх заголовках проксі повертається `REMOTE_ADDR` або `'unknown'` без fallback у DRF `super().get_ident()`.
- **Потоковий ліміт розпакування (`backups/engine/archive.py`)**: додано `_BoundedReader` навколо `gzip.open(...)` у `restore_archive()` для обмеження фактично прочитаних байтів до `BACKUP_MAX_RESTORE_BYTES`.

### Changed
- Перенесено `release_idle_db_connection` у top-level імпорти в `search_context.py`, `log_views.py` та `table_analysis.py`.

### Tests
- Додано негативні тести для connect-time SSRF-блокування, `resp.close()` на `302`, попередження при відсутньому `send_request`, `_owns_client` у `TelegramBotWorker`, контекстного менеджера `TelegramClient` у `handle_telegram_update`, `BACKUP_MAX_RESTORE_BYTES`, `OSError`-логування на `stale_docs` та `REMOTE_ADDR=''` у `throttling.py`.

## [1.2.1] - 2026-12-26

### Fixed
- **Резервні копії (`backups/engine/archive.py`)**: додано створення `tmp_restore_dir` перед переміщенням медіа у `_swap_staged_media()` для збереження атомарного `os.rename`, ліміти `BACKUP_MAX_RESTORE_MEMBERS` / `BACKUP_MAX_RESTORE_BYTES` та логування `OSError` при очищенні застарілих `workspace_documents`.
- **Telegram poller та handlers**: `_get_or_create_session()` перехоплює лише `IntegrityError` і прокидає `DatabaseError` для коректного retry у `poller.py`; `TelegramBotWorker` і `handle_telegram_update()` коректно закривають лише власні екземпляри `TelegramClient`.
- **Пули з'єднань (`meilisearch_search.py`, `search_context.py`, `log_views.py`, `table_analysis.py`)**: спільний thread-safe `requests.Session` для Meilisearch (без витоку при eviction `@lru_cache`), `resp.close()` перед `TooManyRedirects`, попередження при зміні сигнатури SDK та виклики `release_idle_db_connection()` перед довгим зовнішнім HTTP I/O.

### Security
- **`TRUSTED_PROXY_COUNT` (`accounts/throttling.py`, `config/settings.py`)**: вибір правого недовіреного IP із `X-Forwarded-For` (`ips[-trusted_count]`) та fallback на `REMOTE_ADDR` при порожніх/битих заголовках.
- **Meilisearch peer IP (`meilisearch_search.py`)**: перевірка фактичного peer IP підключеного сокета через `_assert_safe_peer_ip()` для захисту від DNS-rebinding TOCTOU.

### Tests
- Додано регресійні тести для транзієнтної `DatabaseError` у HNSW probe (`test_pgvector.py`), fork-безпечного пулу індексації та `connections.close_all()` (`test_tasks.py`), протоколу `data-embed-url` у `widget.js` (`widget.test.js`), `TRUSTED_PROXY_COUNT` (`test_throttling.py`), лімітів restore (`test_services.py`), редукції `LLMProviderError` та `release_idle_db_connection()` (`test_chat.py`).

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
