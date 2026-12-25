# План усунення недоліків ZROZUMILOAI (`review-full`)

> **Для виконавців:** Виконувати пофазно за підходом **TDD** (спочатку регресійний тест, далі мінімальне виправлення, далі прогін тестів і коміт).

## Огляд та послідовність фаз

```mermaid
flowchart TD
    P1["Фаза 1 (P0): Пули БД/HTTP, таймаути та SSE-стрімінг"]
    P2["Фаза 2 (P0): ACID, бекапи та ідемпотентна RAG-індексація"]
    P3["Фаза 3 (P0/P1): Безпека, SSRF, криптографія та вхідна валідація"]
    P4["Фаза 4 (P1): Telegram-поллер, Observability та ORM N+1"]
    P5["Фаза 5 (P1): Інтеграційні тести, E2E контракти та jsdom-хуки"]
    P6["Фаза 6 (P2): CI SCA/SBOM, ліцензійний комплаєнс і техборг"]
    P1 --> P2 --> P3 --> P4 --> P5 --> P6
```

> [!IMPORTANT]
> **Погоджені рішення щодо сумісності:**
> 1. **`M-02` (Погоджено):** повністю видалити підтримку `data-api-key` з публічного `widget.js` та `frontend/src/embed/*` (залишити лише `data-widget-token` `wt_...`).
> 2. **`M-16` (Погоджено):** перейменувати `TeplateTutor/` → `TemplateTutor/` і оновити всі посилання в `README.md` та скриптах (у Фазі 6).
> 3. **`H-03`:** заборонити клієнтську роль `role: "system"` у зовнішніх chat API.

---

## Фаза 1 (P0): Стабільність під навантаженням, пули з’єднань, таймаути та SSE-стрімінг

### Завдання 1.1: Життєвий цикл з’єднань БД під `gevent` і закриття БД перед SSE (`C-01`)
**Файли:** `backend/config/settings.py`, `backend/llm/chat.py`, `backend/ollama_proxy/views.py`
- [ ] У `settings.py` встановлювати `CONN_MAX_AGE = 0` за замовчуванням, коли `GUNICORN_WORKER_CLASS == 'gevent'`.
- [ ] У `run_chat` (`backend/llm/chat.py`) та `ModelPullView.post` (`backend/ollama_proxy/views.py`) викликати `release_idle_db_connection()` перед поверненням `StreamingHttpResponse` та у `finally` генератора `event_stream()` (закривати з’єднання лише для `postgresql` поза `in_atomic_block`).
- [ ] **Верифікація:** `cd backend && python manage.py test llm.tests.test_chat ollama_proxy.tests`

### Завдання 1.2: Пул HTTP-з’єднань `OllamaService`, таймаути й порядок admission перед RAG-ембедінгом (`C-02`, `M-07`, `M-12`)
**Файли:** `backend/ollama_proxy/services.py`, `backend/llm/ollama_provider.py`, `backend/llm/chat.py`, `backend/workspaces/rag/search_context.py`, `backend/llm/admission.py`
- [ ] Налаштувати `HTTPAdapter(pool_connections=16, pool_maxsize=64)` у `get_shared_ollama_session()`, передавати tuple `(5.0, float(timeout))` у `_request()` і гарантувати `response.close()` у `try/except` навколо `raise_for_ollama_status(response)` та у non-streaming гілках.
- [ ] У `run_chat` отримувати `acquire_ollama_slot()` **до** `_prepare_chat_context(...)`, передаючи контекст допуску в `cached_query_embedding` (щоб векторний пошук не пропускався хибно).
- [ ] У `admission.py` замінити 50-мс цикл опитування на атомарний Lua-скрипт по всіх `slot_keys` (при `len(slot_keys) > 1`) з експоненційним backoff + jitter.
- [ ] **Верифікація:** `cd backend && python manage.py test ollama_proxy.tests llm.tests`

### Завдання 1.3: Фронтенд-стрімінг, негайне збереження автосейву, `fetch`-таймаути та SSE-парсер (`C-05`, `H-14`, `M-08`, `M-13`)
**Файли:** `frontend/src/pages/ChatPage.jsx`, `frontend/src/hooks/useChatSession.js`, `frontend/src/embed/embed-app.js`, `frontend/src/utils/sse.js`, `frontend/src/api/base.js`, `frontend/src/embed/embed-api.js`
- [ ] При зупинці генерації або 0-токенному завершенні стріму видаляти порожній `{ role: 'assistant', content: '' }` у `ChatPage.jsx` і `embed-app.js`, а також фільтрувати порожні повідомлення перед запитом.
- [ ] У `useChatSession.js` при анмаунті/зміні чату флашити відкладений `updateChat`, якщо є незбережені зміни.
- [ ] Додати `withDefaultTimeout` (`AbortController`, 30 с / 15 с для refresh) у `base.js` і `embed-api.js`.
- [ ] У `sse.js` обрізати `\r`, підтримувати `data:` з опціональним пробілом, валідувати `data && typeof data === 'object'` і винести `onChunk(data)` за межі `JSON.parse` `try/catch`; у `embed-app.js` додати монотонний `configSeq` та ігнорування дублікатів `applyConfig`.
- [ ] **Верифікація:** `cd frontend && npm test`

---

## Фаза 2 (P0): Цілісність даних (ACID), бекапи та ідемпотентна RAG-індексація

### Завдання 2.1: Безпечні та атомарні бекапи й відновлення (`C-03`, `H-04`, `H-08`)
**Файли:** `backend/backups/engine/sqlite.py`, `backend/backups/engine/archive.py`, `backend/backups/engine/postgres.py`, `backend/backups/services.py`, `backend/backups/views.py`
- [ ] У `dump_sqlite` використовувати `sqlite3` Online Backup API для файлових БД замість `shutil.copy2`.
- [ ] У `archive.py` закривати всі `tar.extractfile()` через `with`; при `restore_archive` розпаковувати медіа у тимчасовий staging-каталог і підміняти живий `MEDIA_ROOT` лише після успіху `restore_dump_fn`.
- [ ] У `BackupListCreateView.post` виносити створення бекапу в `gevent` threadpool; у `backups/services.py` додати lock на `_BACKUP_META_CACHE` та інвалідацію у `delete_backup()`.
- [ ] **Верифікація:** `cd backend && python manage.py test backups.tests`

### Завдання 2.2: Ідемпотентна індексація документів та пам’яттєво-ощадний RAG (`C-04`, `H-06`, `H-13`, `L-04`, `L-05`)
**Файли:** `backend/workspaces/models.py`, `backend/workspaces/migrations/0020_documentchunk_unique_doc_chunk.py`, `backend/workspaces/rag/ingest.py`, `backend/workspaces/rag/tasks.py`, `backend/workspaces/rag/text_extractor.py`, `backend/workspaces/document_serializers.py`, `backend/workspaces/rag/python_search.py`, `backend/workspaces/rag/text_search.py`
- [ ] Додати `UniqueConstraint(fields=['document', 'chunk_index'], name='uniq_document_chunk_index')` і створити міграцію `0020`.
- [ ] У `ingest_workspace_document` і `_mark_document_failed` блокувати `WorkspaceDocument.objects.select_for_update().filter(pk=...).first()`, перевіряти актуальний статус `PROCESSING` і оновлювати статус/чанки атомарно.
- [ ] Чистити `\x00` у `extract_text_from_file`, відхиляти 0-байтні файли у `WorkspaceDocumentUploadSerializer.validate_file`, обмежити `_enqueue_thread` через `ThreadPoolExecutor(max_workers=2)` та перевести `python_search.py` і SQLite fallback у `text_search.py` на `.only()` + `.iterator()` + `heapq`.
- [ ] **Верифікація:** `cd backend && python manage.py makemigrations --check --dry-run && python manage.py test workspaces.tests`

### Завдання 2.3: Атомарні мутації акаунтів, квот, пагінації та фідбеку (`H-09`, `H-10`, `M-10`, `M-12`)
**Файли:** `backend/accounts/services.py`, `backend/accounts/views.py`, `backend/workspaces/golden_views.py`, `backend/chats/log_views.py`, `backend/chats/feedback.py`, `backend/chats/analytics_views.py`
- [ ] Обгорнути `rotate_api_key`, `UserDetailView.perform_update`/`perform_destroy` (перевіряючи `is_superuser=True, is_staff=True, is_active=True`) і `RagGoldenCaseListCreateView.post` у `transaction.atomic()` із `select_for_update()`.
- [ ] У `WorkspaceChatLogListView.get` повертати порожні `results: []`, коли `offset >= total`, не передаючи гігантський `OFFSET` у БД.
- [ ] У `apply_feedback_fields` / `save_log_feedback` зберігати лише передані `update_fields` і перевіряти `isinstance(data, Mapping)`; у `WorkspaceKnowledgeGapResolveView.patch` використовувати `_parse_bool_field` та не перезаписувати існуючий `resolved_at`.
- [ ] **Верифікація:** `cd backend && python manage.py test accounts.tests chats.tests workspaces.tests.test_rag_golden`

---

## Фаза 3 (P0/P1): Безпека, SSRF, криптографія та захист секретів

### Завдання 3.1: Санітизація `last_error` / `error_message` та валідація Telegram-токена (`C-06`, `M-03`)
**Файли:** `backend/workspaces/telegram/serializers.py`, `backend/workspaces/telegram/views.py`, `backend/workspaces/rag/ingest.py`, `backend/workspaces/rag/tasks.py`, `backend/workspaces/document_views.py`, `backend/workspaces/rag/text_extractor.py`
- [ ] Додати `validate_token` у `TelegramBotSerializer` (`^\d{5,20}:[A-Za-z0-9_-]{20,100}$`) і маскувати `redact_telegram_token(str(exc), token)` у `serializers.py` та `views.py`.
- [ ] Санітизувати винятки перед записом у `WorkspaceDocument.error_message` (без шляхів `/app/media/...` та URI Redis із паролем).

### Завдання 3.2: SSRF-захист Meilisearch із DNS-резолюцією та runtime-перевіркою (`H-01`, `M-09`)
**Файли:** `backend/workspaces/rag/meilisearch_search.py`
- [ ] У `normalize_meilisearch_url` перевіряти `if '://' in value:` перед `urlparse(value)`, щоб коректно обробляти `host:port`.
- [ ] У `validate_meilisearch_url` резолвити `host` через `socket.getaddrinfo()`, перевіряти всі IP на приватні/loopback/link-local/reserved, блокувати `_LOCAL_DEV_DOMAIN_SUFFIXES` коли `MEILISEARCH_ALLOW_PRIVATE_URLS=False`, та викликати валідацію і в `resolve_meilisearch_credentials` із блокуванням HTTP-редиректів.

### Завдання 3.3: Криптографія (`SecretDecryptionError` + HKDF), перевірка секретів у prod та auth-тротлінг (`H-02`, `M-01`)
**Файли:** `backend/workspaces/crypto.py`, `backend/config/settings.py`, `backend/accounts/throttling.py`, `backend/accounts/services.py`, `backend/accounts/serializers.py`
- [ ] Додати `SecretDecryptionError` у `decrypt_secret` замість тихого повернення `''`, оновити місця виклику (`TelegramBot.get_token`, `resolve_meilisearch_credentials`, прибравши `api_key = raw_key or ''`).
- [ ] Перейти на `HKDF` (`enc:v2:`) зі збереженням читання `enc:v1:`; у `settings.py` перевіряти `len >= 32` та `.lower()` для `SECRET_KEY` і `FIELD_ENCRYPTION_KEY`.
- [ ] У `ClientIPScopedRateThrottle` забезпечити fail-closed/in-memory fallback при недоступності Redis; прибрати тихе глушіння помилок у `revoke_user_refresh_tokens`.

### Завдання 3.4: Рольова санітизація `messages`, типи запитів, `widget.js`, CORS/CSP і Markdown (`H-03`, `H-12`, `M-02`, `M-04`, `M-09`, `L-01`)
**Файли:** `backend/config/http_utils.py`, `backend/llm/chat.py`, `backend/ollama_proxy/views.py`, `backend/accounts/views.py`, `backend/config/settings.py`, `backend/config/urls.py`, `docker-compose.yml`, `frontend/Caddyfile`, `frontend/public/widget.js`, `frontend/src/embed/embed-api.js`, `frontend/src/embed/utils.js`, `frontend/src/components/chat/MarkdownMessage.jsx`
- [ ] Обмежити клієнтські ролі в `validate_chat_messages` до `{'user', 'assistant'}` з обов’язковою наявністю `user`, а в `_prepare_chat_context` у гілці `except` видаляти `system` і підставляти `workspace.system_prompt`.
- [ ] Виправити `ChatView.post` (`as_trimmed_str` для `openedx_course_id`) та `LogoutView.post` (`as_dict_payload`).
- [ ] Повністю видалити `data-api-key` з `widget.js`, `embed-api.js` та `embed/utils.js`, додати перевірку `http:`/`https:` для `embedUrl`, `img`-override у `MarkdownMessage.jsx`, `CORS_ALLOW_CREDENTIALS = False`, `EMBED_FRAME_ANCESTORS` fallback `'self'`, та захист `/admin/`.
- [ ] **Верифікація:** `cd backend && python manage.py test config.tests accounts.tests workspaces.tests.test_crypto workspaces.tests.test_meilisearch_search ollama_proxy.tests`

---

## Фаза 4 (P1): Telegram-поллер, Observability та оптимізація ORM

### Завдання 4.1: Надійність Telegram-поллера та обробника (`H-05`, `H-11`, `M-11`)
**Файли:** `backend/workspaces/telegram/client.py`, `backend/workspaces/telegram/poller.py`, `backend/workspaces/telegram/handlers.py`, `backend/workspaces/telegram/serializers.py`, `backend/workspaces/telegram/views.py`
- [ ] Додати `close()` / `__enter__` / `__exit__` у `TelegramClient`, закривати сесію у в’юхах, серіалізаторах і в `finally` воркера.
- [ ] Дедуплікувати `(bot_id, update_id)`, не просувати `last_update_id` при тимчасових збоях БД, оновлювати його атомарно через `Greatest`, передавати `update_fields` у `TelegramBotSerializer.update`, чекати завершення старих потоків у `sync_bots`, тротлити `last_poll_at` при простої.
- [ ] Безпечно обробляти `null` поля (`obj.get(k) or ...`), підставляти непустий fallback при порожній відповіді LLM, та блокувати `TelegramChatSession` (`select_for_update`) після `run_chat`, щоб не затерти `/reset`.
- [ ] **Верифікація:** `cd backend && python manage.py test workspaces.tests.test_telegram_api workspaces.tests.test_telegram_client workspaces.tests.test_telegram_handlers workspaces.tests.test_telegram_poller`

### Завдання 4.2: Структуроване логування, аудит-трейл і метрики (`H-17`, `H-18`, `M-07`, `M-15`)
**Файли:** `backend/config/settings.py`, `backend/config/middleware.py`, `backend/workspaces/rag/tasks.py`, `backend/accounts/tasks.py`, `backend/workspaces/telegram/poller.py`, `backend/llm/factory.py`, `backend/accounts/views.py`, `backend/config/observability.py`, `frontend/Caddyfile`
- [ ] Встановити `CELERY_WORKER_HIJACK_ROOT_LOGGER = False`, уніфікувати `_LOG_LEVEL`, додати `socket_connect_timeout`/`socket_timeout` для брокера та `soft_time_limit`/`autoretry_for` для `flush_expired_tokens`.
- [ ] Скидати `set_request_id('-')` у `finally` задач Celery, виставляти `set_request_id(f"tg-{bot_id}-{uid}")` у поллері, додавати `task_id` у `JsonLogFormatter`.
- [ ] Перевести глухі `logger.error(..., exc)` у RAG на `logger.exception(...)`, прибрати 3x дубль логування Ollama, прокидати `RequestException` із `list_all_models()` (щоб віддавався `503`), виправити лог невдалого входу та прибрати сирий `username` з логів, додати аудит-логи адмін-дій, кешувати агрегати у `render_prometheus_metrics` + додати лічильники `ollama_busy_total`/`rag_vector_skipped_total`, увімкнути JSON access-логи Caddy та TTL-очистку `WorkspaceChatLog`.

### Завдання 4.3: Оптимізація ORM N+1 та кешування можливостей pgvector (`H-07`, `M-05`, `M-06`, `L-03`)
**Файли:** `backend/chats/views.py`, `backend/accounts/services.py`, `backend/workspaces/document_views.py`, `backend/workspaces/management/commands/run_golden_eval.py`, `backend/workspaces/rag/service.py`, `backend/chats/log_views.py`, `backend/workspaces/services.py`, `backend/workspaces/rag/text_search.py`, `backend/workspaces/rag/vector_search.py`, `frontend/src/context/ChatContext.jsx`
- [ ] Виконати всі точкові рефакторинги запитів (видалити `defer('messages')` у `ChatDetailView`, `bulk_create` у `revoke_user_refresh_tokens`, `.aggregate()` у `workspace_rag_stats`, `Exists` у `get_workspace_for_user`, винести `TextField.register_lookup` на рівень модуля, кешувати HNSW GUC прапорці, додати `upsertChat` у `ChatContext.jsx`).
- [ ] **Верифікація:** `cd backend && python manage.py test`

---

## Фаза 5 (P1): Цілісність тестів, E2E контракти та `jsdom`-хуки

### Завдання 5.1: Реальні інтеграційні тести ізоляції, секретів і RAG fallback (`C-07`, `C-09`)
- [ ] Додати `TestPgvectorRealDatabaseIsolation` і `TestFulltextAndPythonCrossTenantIsolation` у `test_pgvector.py` / `test_hybrid_search.py`.
- [ ] Переписати `test_prod_secrets.py` через реальний subprocess-імпорт `config.settings` при `DJANGO_DEBUG=False`.
- [ ] Виправити `test_prep_failure_continues_without_sources` у `backend/llm/tests/test_chat.py` (мокати `prepare_chat_messages`, а не `_prepare_chat_context`).

### Завдання 5.2: Виправлення 5 E2E контрактів та full-stack smoke у CI (`C-08`)
- [ ] Оновити моки у `frontend/e2e/embed-widget.spec.js`, `frontend/e2e/admin-chats-and-rag.spec.js` і `frontend/e2e/admin-rbac-and-workspaces.spec.js` відповідно до реальних серіалізаторів Django.
- [ ] Додати у `.github/workflows/ci.yml` Playwright smoke-перевірку проти запущеного `docker compose` стеку.

### Завдання 5.3: Закриття прогалин бекенд-покриття (`H-15`, `M-14`)
- [ ] Додати тести для: `WidgetTokenListCreateView` (+ curator 403), `Backup` API CRUD (`POST/download/DELETE`), `_extract_pdf`, `run_telegram_bots`, перевірки SQL-скрипта `restore_postgresql`, розриву посеред `iter_lines()`, `feedback_token` для `widget`, межі `RAG_MIN_SCORE`, реального Redis `_RELEASE_LUA`, вичерпання retry у `ingest_document_task`, `normalize_ollama_options`, `embed_batch`, `HTTP 429` throttle, ревокації токенів при адмін-скиданні пароля, та Telegram `PATCH`/`DELETE`/curator 403.

### Завдання 5.4: Міграція `useChatStream.test.js` на `jsdom`, тести `useChatSession`, RTL `<NotificationProvider>` і CI coverage (`H-16`, `M-14`, `L-06`)
- [ ] Перевести `useChatStream.test.js` на `// @vitest-environment jsdom` + `renderHook`, додати `useChatSession.test.jsx`, оновити RTL-тести видалення під `<NotificationProvider>`, додати RTL-тести для `ChatHomePage`, `WorkspaceContext`, `ThemeContext`, `WidgetTokensSection`, `MeilisearchSection`.
- [ ] Додати `@vitest/coverage-v8` у `frontend/package.json` та узгодити `pytest` / `manage.py test` у `ci.yml`.
- [ ] **Верифікація:** `cd backend && python manage.py test` та `cd frontend && npm test && npm run test:e2e`

---

## Фаза 6 (P2): Ліцензійний комплаєнс, CI SCA/SBOM та прибирання техборгу

### Завдання 6.1: Fail-closed ліцензійні гейти у CI, Trivy SCA/SBOM та пінування образів (`H-19`, `L-02`, `L-08`)
**Файли:** `.github/workflows/ci.yml`, `backend/requirements-dev.txt`, `docker-compose.yml`, `backend/Dockerfile`, `frontend/Dockerfile`
- [ ] Замінити `--fail-on` / `--failOn` у `ci.yml` на fail-closed `--allow-only` (`pip-licenses`) та `license-checker-rseidelsohn@4.4.2 --onlyAllow`.
- [ ] Додати `aquasecurity/trivy-action` (`vuln,license` + CycloneDX/SPDX SBOM) для контейнерів `backend` і `frontend`.
- [ ] Запінити версії в `requirements-dev.txt` та точні теги Docker-образів.

### Завдання 6.2: `psycopg2` з вихідних кодів, `NOTICE`, `TemplateTutor/`, конфігурація моделі та мертвий код (`M-15`, `M-16`, `L-05`, `L-07`, `L-08`)
**Файли:** `backend/Dockerfile`, `NOTICE`, `TemplateTutor/setup.py`, `TemplateTutor/install.ps1`, `frontend/src/utils/models.js`, `frontend/src/pages/ModelsPage.jsx`, `backend/chats/export_service.py`, `frontend/src/pages/DashboardPage.jsx`
- [ ] Збирати `psycopg2==2.9.10` проти системної `libpq5` у `backend/Dockerfile`.
- [ ] Виправити `NOTICE` (`psycogreen` -> `BSD-3-Clause`, додати `certifi` `MPL-2.0` та примітку про AGPL-межу Open edX / Tutor).
- [ ] Перейменувати `TeplateTutor/` → `TemplateTutor/` (оновивши посилання в `README.md` і скриптах), додати `license='MIT'` у `setup.py` і вирівняти `install.ps1` з `install.sh`.
- [ ] Винести `REQUIRED_CHAT_MODEL` у `VITE_REQUIRED_CHAT_MODEL` із посиланням на ліцензійні умови моделей у `ModelsPage.jsx`; видалити мертвий код (`SUPPORTED_EXPORT_FORMATS`, `RAG_EMBED_CONCURRENCY`, `sanitizeTitle`, дублі `_Echo`/`safeJson`) і замінити запит на `DashboardPage` на `getUnresolvedHandoffCount()`.
- [ ] **Верифікація:** `cd backend && ruff check . && bandit -c pyproject.toml -r . && python manage.py test` та `cd frontend && npm run lint && npm test && npm run build`
