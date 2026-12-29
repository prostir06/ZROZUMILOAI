#!/bin/bash
set -e

# Виправляємо права на змонтованих директоріях і запускаємо сервіси від non-root appuser.
if [ "$(id -u)" = "0" ]; then
  mkdir -p /app/media /app/cache /app/staticfiles /backup
  chown -R appuser:appuser /app/media /app/cache /app/staticfiles 2>/dev/null || true
  chown appuser:appuser /backup 2>/dev/null || true
  exec gosu appuser "$0" "$@"
fi

ROLE="${APP_ROLE:-web}"

# Спільна ініціалізація БД лише для web; worker пропускає migrate/ensure_admin.
if [ "$ROLE" = "web" ]; then
  if [ "${FORCE_DB_RESTORE:-0}" = "1" ]; then
    echo "FORCE_DB_RESTORE=1 — перевірка теки backup..."
    python manage.py restore_backup
  fi
  python manage.py migrate --noinput
  python manage.py ensure_admin
elif [ "$ROLE" = "worker" ] || [ "$ROLE" = "poller" ] || [ "$ROLE" = "beat" ]; then
  # Worker, beat та poller стартують після готовності web (service_healthy) і не запускають міграції,
  # що виключає гонку створення таблиць у Postgres (pg_type_typname_nsp_index).
  :
else
  echo "Unknown APP_ROLE=$ROLE (expected web|worker|poller|beat)" >&2
  exit 1
fi

# Якщо передано команду (напр. celery worker) — виконуємо її.
if [ "$#" -gt 0 ]; then
  exec "$@"
fi

if [ "$ROLE" != "web" ]; then
  echo "APP_ROLE=$ROLE потребує command (напр. celery ...)" >&2
  exit 1
fi

WORKER_CLASS="${GUNICORN_WORKER_CLASS:-gevent}"
WORKERS="${GUNICORN_WORKERS:-4}"
TIMEOUT="${GUNICORN_TIMEOUT:-300}"
GRACEFUL_TIMEOUT="${GUNICORN_GRACEFUL_TIMEOUT:-30}"
MAX_REQUESTS="${GUNICORN_MAX_REQUESTS:-1000}"
MAX_REQUESTS_JITTER="${GUNICORN_MAX_REQUESTS_JITTER:-100}"

if [ "$WORKER_CLASS" = "gevent" ]; then
  exec gunicorn config.wsgi:application \
    --bind 0.0.0.0:8000 \
    --worker-class gevent \
    --workers "$WORKERS" \
    --worker-connections "${GUNICORN_WORKER_CONNECTIONS:-100}" \
    --timeout "$TIMEOUT" \
    --graceful-timeout "$GRACEFUL_TIMEOUT" \
    --max-requests "$MAX_REQUESTS" \
    --max-requests-jitter "$MAX_REQUESTS_JITTER"
fi

exec gunicorn config.wsgi:application \
  --bind 0.0.0.0:8000 \
  --workers "$WORKERS" \
  --timeout "$TIMEOUT" \
  --graceful-timeout "$GRACEFUL_TIMEOUT" \
  --max-requests "$MAX_REQUESTS" \
  --max-requests-jitter "$MAX_REQUESTS_JITTER"
