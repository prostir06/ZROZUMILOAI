# Архітектура ZROZUMILOAI

## Огляд системи

ZROZUMILOAI — платформа AI-помічника для навчальних курсів і команд підтримки з ізольованими робочими просторами (`Workspace`), гібридним RAG, Telegram-ботами та вбудовуваним вебвіджетом.

```
[Browser / LMS Embed] ──▶ [Caddy (frontend :80/:443)]
                                │
                                ├── /          ──▶ React SPA + /embed.html + /widget.js
                                └── /api/*     ──▶ [Django + Gunicorn/gevent (:8000, internal)]
                                                        │
                 ┌──────────────┬───────────────┬───────┴──────────┐
                 ▼              ▼               ▼                  ▼
        [PostgreSQL 16]    [Redis 7.2]    [Ollama (:11434)]   [Open edX Meilisearch]
        (pgvector HNSW,    (/0 Cache/Locks, (Chat & Embed)      (Connect-time SSRF guard)
         FTS, pg_trgm)      /1 Results, /2 Broker)
                                ▲
                                │
                 ┌──────────────┼──────────────┐
                 ▼              ▼              ▼
          [Celery Worker]  [Celery Beat]  [Telegram Poller]
          (RAG, TG Webhook, (JWT, Retention, (Long Polling + Locks)
           Sched. Backups)   Sched. Backups)
```

## Основні сервіси (`docker-compose.yml`)

| Сервіс | Роль | Примітки |
| :--- | :--- | :--- |
| `frontend` | Caddy + статичний React bundle | Єдина публічна точка входу; строгий CSP та `EMBED_FRAME_ANCESTORS` |
| `backend` | Django REST API (Gunicorn `gevent`) | Слухає лише всередині мережі Compose; виконує міграції та `ensure_admin` |
| `worker` | Celery worker | Асинхронна індексація документів (`.txt`, `.md`, `.pdf`, `.docx`, `.html`), обробка Telegram webhook (`process_telegram_update_task`) та планові бекапи |
| `beat` | Celery Beat | Періодичні задачі (очищення прострочених JWT, retention `WorkspaceChatLog` / `TelegramChatSession`, плановий `create_scheduled_backup`) |
| `telegram_poller` | Демон `run_telegram_bots` | Розподілений Redis poll lock (fail-closed) + дедуплікація `update_id` |
| `db` | PostgreSQL 16 + `pgvector` + `pg_trgm` | Основне сховище, векторний і нечіткий пошук |
| `redis` | Redis 7.2.7 (`BSD-3-Clause`) | Семафор слотів Ollama, кеш embeddings, брокер Celery, throttling |
| `ollama` | Локальний LLM/Embedding runtime | Прив'язаний до `127.0.0.1:11434`; може бути винесений через `OLLAMA_BASE_URL` |

## Ключові потоки даних

1. **Веб-чат, Widget і Telegram:**
   - Усі 3 канали сходяться в єдиній точці [run_chat](../backend/llm/chat.py), яка отримує RAG-контекст, обирає провайдера (`Ollama` або OpenAI-сумісний `vLLM`/`LiteLLM` зі SSRF-захистом), бере слот допуску Ollama у Redis (для локального Ollama), стрімить або повертає відповідь і записує обмін у `WorkspaceChatLog` із тегом каналу (`web` / `telegram` / `widget`).
   - Простоюючі DB-з'єднання звільняються перед довгим HTTP I/O (`release_idle_db_connection()`).
2. **Гібридний RAG (RRF):**
   - [search_workspace_context](../backend/workspaces/rag/search_context.py) об'єднує через Reciprocal Rank Fusion результати `pgvector` HNSW (з `iterative_scan`), PostgreSQL FTS + `pg_trgm` (українська морфологія) та опційного Meilisearch (Open edX).
3. **Резервні копії (ACID):**
   - [BackupService](../backend/backups/services.py) формує `.tar.gz` із дампом БД, `media/workspace_documents` та `manifest.json`; відновлення перевіряє path traversal, симлінки, ліміти розміру (`_BoundedReader`), підтримує потоковий `psql` `stdin` (`_stream_restore_psql` із фільтром `\!`) й атомарно підміняє медіа-каталог.
4. **Операційний моніторинг:**
   - `/api/health/` — швидка liveness-перевірка (повертає `200`, поки доступна БД, навіть якщо `ollama` деградувала).
   - `/api/health/?strict=1` — сувора перевірка готовності (`database`, `cache` та `ollama`).
   - `/api/metrics/` (admin) — Prometheus text-експорт метрик.
   - Докладний runbook експлуатації: [docs/ops/vps-runbook.md](ops/vps-runbook.md).
