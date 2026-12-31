"""Django settings for ZROZUMILOAI personal assistant panel."""
import logging
import os
import sys
from datetime import timedelta
from pathlib import Path

from celery.schedules import crontab
from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.getenv(
    'DJANGO_SECRET_KEY',
    'django-insecure-change-me-in-production',
)

DEBUG = os.getenv('DJANGO_DEBUG', 'True').lower() in ('true', '1', 'yes')

_INSECURE_SECRET_MARKERS = (
    'django-insecure-change-me',
    'change-me-in-production',
    'your-secret-key-change-in-production',
    'zrozumiloai-docker-dev-secret-change-me',
    'change-me',
)
if not DEBUG:
    if (
        not SECRET_KEY
        or len(SECRET_KEY) < 32
        or any(m in SECRET_KEY.lower() for m in _INSECURE_SECRET_MARKERS)
    ):
        raise ValueError(
            'DJANGO_SECRET_KEY має бути унікальним (>=32 символи) у продакшені (DEBUG=False).',
        )
    field_key = os.getenv('FIELD_ENCRYPTION_KEY', '').strip()
    if not field_key:
        raise ValueError(
            'FIELD_ENCRYPTION_KEY обовʼязковий у продакшені (DEBUG=False).',
        )
    if len(field_key) < 32 or any(m in field_key.lower() for m in _INSECURE_SECRET_MARKERS):
        raise ValueError(
            'FIELD_ENCRYPTION_KEY має бути криптостійким (>=32 символи) у продакшені (DEBUG=False).',
        )

ALLOWED_HOSTS = [
    h.strip()
    for h in os.getenv('DJANGO_ALLOWED_HOSTS', 'localhost,127.0.0.1,backend').split(',')
    if h.strip()
]

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'rest_framework',
    'rest_framework_simplejwt',
    'rest_framework_simplejwt.token_blacklist',
    'corsheaders',
    'drf_spectacular',
    'accounts',
    'chats',
    'workspaces',
    'ollama_proxy',
    'backups',
]

_use_sqlite = os.getenv('USE_SQLITE', '').lower() in ('true', '1', 'yes')
if not _use_sqlite:
    INSTALLED_APPS.append('pgvector.django')

MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'config.middleware.RequestIdMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'config.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'config.wsgi.application'

_worker_class = os.getenv('GUNICORN_WORKER_CLASS', 'gevent').strip().lower()
_default_conn_max_age = '0' if _worker_class == 'gevent' else '60'

DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.postgresql',
        'NAME': os.getenv('POSTGRES_DB', 'zrozumiloai'),
        'USER': os.getenv('POSTGRES_USER', 'zrozumiloai'),
        'PASSWORD': os.getenv('POSTGRES_PASSWORD', ''),
        'HOST': os.getenv('POSTGRES_HOST', 'db'),
        'PORT': os.getenv('POSTGRES_PORT', '5432'),
        'CONN_MAX_AGE': int(os.getenv('POSTGRES_CONN_MAX_AGE', _default_conn_max_age)),
        'CONN_HEALTH_CHECKS': True,
    }
}

if os.getenv('USE_SQLITE', '').lower() in ('true', '1', 'yes'):
    DATABASES = {
        'default': {
            'ENGINE': 'django.db.backends.sqlite3',
            'NAME': BASE_DIR / 'db.sqlite3',
        }
    }

AUTH_PASSWORD_VALIDATORS = [
    {
        'NAME': (
            'django.contrib.auth.password_validation.'
            'UserAttributeSimilarityValidator'
        ),
    },
    {
        'NAME': (
            'django.contrib.auth.password_validation.'
            'MinimumLengthValidator'
        ),
    },
    {
        'NAME': (
            'django.contrib.auth.password_validation.'
            'CommonPasswordValidator'
        ),
    },
    {
        'NAME': (
            'django.contrib.auth.password_validation.'
            'NumericPasswordValidator'
        ),
    },
]

LANGUAGE_CODE = 'uk'
TIME_ZONE = 'Europe/Kyiv'
USE_I18N = True
USE_TZ = True

STATIC_URL = 'static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': (
        'rest_framework_simplejwt.authentication.JWTAuthentication',
        'accounts.authentication.ApiKeyAuthentication',
        'workspaces.widget_auth.WidgetTokenAuthentication',
    ),
    'DEFAULT_PERMISSION_CLASSES': (
        'rest_framework.permissions.IsAuthenticated',
    ),
    'DEFAULT_PAGINATION_CLASS': None,
    'DEFAULT_SCHEMA_CLASS': 'drf_spectacular.openapi.AutoSchema',
    'EXCEPTION_HANDLER': 'config.exceptions.api_exception_handler',
    'DEFAULT_THROTTLE_RATES': {
        'auth_login': os.getenv('AUTH_LOGIN_RATE', '10/minute'),
        'auth_register': os.getenv('AUTH_REGISTER_RATE', '5/minute'),
        'auth_refresh': os.getenv('AUTH_REFRESH_RATE', '30/minute'),
        'auth_password': os.getenv('AUTH_PASSWORD_RATE', '10/hour'),
        'widget_config': os.getenv('WIDGET_CONFIG_RATE', '120/minute'),
        'widget_chat': os.getenv('WIDGET_CHAT_RATE', '60/minute'),
        'user_chat': os.getenv('USER_CHAT_RATE', '60/minute'),
        'rag_eval': os.getenv('RAG_EVAL_RATE', '10/minute'),
        'rag_search': os.getenv('RAG_SEARCH_RATE', '60/minute'),
        'log_analysis': os.getenv('LOG_ANALYSIS_RATE', '20/minute'),
        'backup_create': os.getenv('BACKUP_CREATE_RATE', '5/hour'),
        'telegram_webhook': os.getenv('TELEGRAM_WEBHOOK_RATE', '120/minute'),
    },
}

SPECTACULAR_SETTINGS = {
    'TITLE': 'ZROZUMILOAI API',
    'DESCRIPTION': (
        'REST API for ZROZUMILOAI AI assistant control panel, '
        'RAG, Telegram bots, and Open edX widget.'
    ),
    'VERSION': '1.4.1',
    'SERVE_INCLUDE_SCHEMA': False,
    'SERVE_PERMISSIONS': ['rest_framework.permissions.IsAdminUser'],
}

MODELS_LIST_CACHE_TTL = int(os.getenv('MODELS_LIST_CACHE_TTL', '15'))
METRICS_CACHE_TTL = int(os.getenv('METRICS_CACHE_TTL', '15'))

if sys.argv[1:2] == ['test']:
    PASSWORD_HASHERS = ['django.contrib.auth.hashers.MD5PasswordHasher']
    DATABASES['default']['CONN_MAX_AGE'] = 0
    MODELS_LIST_CACHE_TTL = 0
    METRICS_CACHE_TTL = 0
    TELEGRAM_CHAT_SLOT_WAIT_SECONDS = 0.0

SIMPLE_JWT = {
    'ACCESS_TOKEN_LIFETIME': timedelta(
        minutes=int(os.getenv('JWT_ACCESS_TOKEN_MINUTES', '60')),
    ),
    'REFRESH_TOKEN_LIFETIME': timedelta(
        days=int(os.getenv('JWT_REFRESH_TOKEN_DAYS', '7')),
    ),
    'ROTATE_REFRESH_TOKENS': True,
    'BLACKLIST_AFTER_ROTATION': True,
}

CORS_ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        'CORS_ALLOWED_ORIGINS',
        'http://localhost,http://localhost:3000,http://localhost:5173',
    ).split(',')
    if origin.strip()
]

# Origin: null лише за явним opt-in (рідкісний sandbox iframe без allow-same-origin).
# За замовчуванням вимкнено: widget.js уже використовує allow-same-origin.
CORS_ALLOWED_ORIGIN_REGEXES = []
if os.getenv('CORS_ALLOW_NULL_ORIGIN', 'False').lower() in ('true', '1', 'yes'):
    CORS_ALLOWED_ORIGIN_REGEXES = [r'^null$']

CORS_ALLOW_CREDENTIALS = False
X_FRAME_OPTIONS = 'DENY'
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = 'Lax'

ALLOW_REGISTRATION = os.getenv(
    'ALLOW_REGISTRATION',
    'True',
).lower() in ('true', '1', 'yes')

OLLAMA_BASE_URL = os.getenv(
    'OLLAMA_BASE_URL',
    'http://localhost:11434',
)
OLLAMA_ADMISSION_LIMIT = max(1, int(os.getenv('OLLAMA_ADMISSION_LIMIT', '1')))
OLLAMA_ADMISSION_TTL_SECONDS = int(os.getenv('OLLAMA_ADMISSION_TTL_SECONDS', '360'))
OLLAMA_CHAT_SLOT_WAIT_SECONDS = float(os.getenv('OLLAMA_CHAT_SLOT_WAIT_SECONDS', '0.0'))
OLLAMA_INGEST_SLOT_WAIT_SECONDS = float(os.getenv('OLLAMA_INGEST_SLOT_WAIT_SECONDS', '60.0'))
OPENAI_COMPAT_BASE_URL = os.getenv('OPENAI_COMPAT_BASE_URL', '').strip()
OPENAI_COMPAT_API_KEY = os.getenv('OPENAI_COMPAT_API_KEY', '').strip()
OPENAI_COMPAT_ALLOW_PRIVATE_URLS = (
    os.getenv('OPENAI_COMPAT_ALLOW_PRIVATE_URLS', 'False').lower()
    in ('true', '1', 'yes')
)
OPENAI_COMPAT_TIMEOUT_SECONDS = max(
    5.0,
    float(os.getenv('OPENAI_COMPAT_TIMEOUT_SECONDS', '120')),
)
TELEGRAM_CHAT_RATE_LIMIT = int(os.getenv('TELEGRAM_CHAT_RATE_LIMIT', '10'))
TELEGRAM_CHAT_RATE_WINDOW_SECONDS = int(os.getenv('TELEGRAM_CHAT_RATE_WINDOW_SECONDS', '60'))

MEDIA_URL = '/media/'
MEDIA_ROOT = BASE_DIR / 'media'
MEDIA_ROOT.mkdir(parents=True, exist_ok=True)

RAG_ENABLED = os.getenv('RAG_ENABLED', 'True').lower() in ('true', '1', 'yes')
RAG_EMBED_MODEL = os.getenv('RAG_EMBED_MODEL', 'nomic-embed-text')
RAG_OPENAI_EMBED_MODEL = os.getenv('RAG_OPENAI_EMBED_MODEL', '').strip()
RAG_RERANK_ENABLED = os.getenv('RAG_RERANK_ENABLED', 'False').lower() in ('true', '1', 'yes')
RAG_EMBED_DIMENSIONS = int(os.getenv('RAG_EMBED_DIMENSIONS', '768'))
RAG_CHUNK_SIZE = int(os.getenv('RAG_CHUNK_SIZE', '800'))
RAG_CHUNK_OVERLAP = int(os.getenv('RAG_CHUNK_OVERLAP', '100'))
RAG_TOP_K = int(os.getenv('RAG_TOP_K', '4'))
RAG_MAX_FILE_SIZE = int(os.getenv('RAG_MAX_FILE_SIZE', str(10 * 1024 * 1024)))

# Ліміти chat payload (захист від DoS / prompt stuffing).
CHAT_MAX_MESSAGES = int(os.getenv('CHAT_MAX_MESSAGES', '100'))
CHAT_MAX_MESSAGE_CHARS = int(os.getenv('CHAT_MAX_MESSAGE_CHARS', '16000'))
CHAT_MAX_TOTAL_CHARS = int(os.getenv('CHAT_MAX_TOTAL_CHARS', '120000'))

# Опційний окремий ключ для Fernet (інакше похідний від SECRET_KEY).
FIELD_ENCRYPTION_KEY = os.getenv('FIELD_ENCRYPTION_KEY', '')

MEILISEARCH_URL = os.getenv('MEILISEARCH_URL', '')
MEILISEARCH_API_KEY = os.getenv('MEILISEARCH_API_KEY', '')
MEILISEARCH_ALLOW_PRIVATE_URLS = os.getenv('MEILISEARCH_ALLOW_PRIVATE_URLS', 'False').lower() in ('true', '1', 'yes')
MEILISEARCH_INDEX_PREFIX = os.getenv('MEILISEARCH_INDEX_PREFIX', 'tutor_')
MEILISEARCH_TIMEOUT_MS = int(os.getenv('MEILISEARCH_TIMEOUT_MS', '5000'))
MEILISEARCH_MAX_CHUNK_CHARS = int(os.getenv('MEILISEARCH_MAX_CHUNK_CHARS', '1200'))

_backup_dir = os.getenv('BACKUP_DIR', str(BASE_DIR.parent / 'backup'))
BACKUP_DIR = Path(_backup_dir)
if not BACKUP_DIR.is_absolute():
    BACKUP_DIR = (BASE_DIR.parent / BACKUP_DIR).resolve()

_cache_dir = Path(os.getenv('DJANGO_CACHE_DIR', str(BASE_DIR / 'cache')))
_cache_dir.mkdir(parents=True, exist_ok=True)

REDIS_URL = os.getenv('REDIS_URL', '').strip()

if REDIS_URL:
    CACHES = {
        'default': {
            'BACKEND': 'django_redis.cache.RedisCache',
            'LOCATION': REDIS_URL,
            'OPTIONS': {
                'CLIENT_CLASS': 'django_redis.client.DefaultClient',
                'SOCKET_CONNECT_TIMEOUT': 2,
                'SOCKET_TIMEOUT': 3,
                'RETRY_ON_TIMEOUT': True,
            },
        },
    }
else:
    CACHES = {
        'default': {
            'BACKEND': 'django.core.cache.backends.filebased.FileBasedCache',
            'LOCATION': str(_cache_dir),
        },
    }

# Celery: брокер Redis; локально можна CELERY_TASK_ALWAYS_EAGER=True без Redis.
CELERY_BROKER_URL = os.getenv('CELERY_BROKER_URL', REDIS_URL or 'redis://localhost:6379/0')
CELERY_RESULT_BACKEND = os.getenv(
    'CELERY_RESULT_BACKEND',
    REDIS_URL or 'redis://localhost:6379/1',
)
CELERY_TASK_ALWAYS_EAGER = os.getenv(
    'CELERY_TASK_ALWAYS_EAGER',
    'True' if not REDIS_URL else 'False',
).lower() in ('true', '1', 'yes')
CELERY_TASK_EAGER_PROPAGATES = True
CELERY_TASK_TRACK_STARTED = True
CELERY_TASK_ACKS_LATE = True
CELERY_TASK_REJECT_ON_WORKER_LOST = True
CELERY_WORKER_HIJACK_ROOT_LOGGER = False
CELERY_BROKER_CONNECTION_RETRY_ON_STARTUP = True
CELERY_TASK_SOFT_TIME_LIMIT = int(os.getenv('CELERY_TASK_SOFT_TIME_LIMIT', '600'))
CELERY_TASK_TIME_LIMIT = int(os.getenv('CELERY_TASK_TIME_LIMIT', '660'))
CELERY_BROKER_TRANSPORT_OPTIONS = {
    'visibility_timeout': int(os.getenv('CELERY_VISIBILITY_TIMEOUT', '7200')),
    'socket_connect_timeout': 3,
    'socket_timeout': 5,
}
CELERY_ACCEPT_CONTENT = ['json']
CELERY_TASK_SERIALIZER = 'json'
CELERY_RESULT_SERIALIZER = 'json'
CELERY_TIMEZONE = TIME_ZONE
CELERY_BEAT_SCHEDULE = {
    'flush-expired-jwt-tokens-daily': {
        'task': 'accounts.tasks.flush_expired_tokens',
        'schedule': crontab(hour=3, minute=30),
    },
    'cleanup-expired-chat-logs-daily': {
        'task': 'chats.tasks.cleanup_expired_chat_logs',
        'schedule': crontab(hour=3, minute=45),
    },
}

# Політика зберігання історії звернень (0 = вимкнено; режим: anonymize | delete).
CHAT_LOG_RETENTION_DAYS = max(0, int(os.getenv('CHAT_LOG_RETENTION_DAYS', '0')))
CHAT_LOG_RETENTION_MODE = (
    os.getenv('CHAT_LOG_RETENTION_MODE', 'anonymize').strip().lower() or 'anonymize'
)
TELEGRAM_SESSION_RETENTION_DAYS = max(
    0,
    int(os.getenv('TELEGRAM_SESSION_RETENTION_DAYS', '0')),
)
TELEGRAM_CHAT_SLOT_WAIT_SECONDS = (
    0.0
    if sys.argv[1:2] == ['test']
    else max(0.0, float(os.getenv('TELEGRAM_CHAT_SLOT_WAIT_SECONDS', '10.0')))
)

BACKUP_SCHEDULE_ENABLED = os.getenv('BACKUP_SCHEDULE_ENABLED', 'False').lower() in (
    'true',
    '1',
    'yes',
)
BACKUP_KEEP_DAYS = max(0, int(os.getenv('BACKUP_KEEP_DAYS', '14')))
if BACKUP_SCHEDULE_ENABLED:
    CELERY_BEAT_SCHEDULE['create-scheduled-backup-daily'] = {
        'task': 'backups.tasks.create_scheduled_backup',
        'schedule': crontab(hour=2, minute=15),
    }

# Довіряти X-Forwarded-For лише за reverse-proxy (Caddy/nginx).
TRUST_X_FORWARDED_FOR = os.getenv(
    'TRUST_X_FORWARDED_FOR',
    'False' if DEBUG else 'True',
).lower() in ('true', '1', 'yes')
TRUSTED_PROXY_COUNT = max(1, int(os.getenv('TRUSTED_PROXY_COUNT', '1')))

# RAG: мінімальний score для «знаю»; нижче — підказка ескалації.
RAG_MIN_SCORE = float(os.getenv('RAG_MIN_SCORE', '0.25'))
RAG_TRGM_MIN_SIMILARITY = float(os.getenv('RAG_TRGM_MIN_SIMILARITY', '0.3'))
RAG_EMBED_BATCH_SIZE = int(os.getenv('RAG_EMBED_BATCH_SIZE', '16'))
RAG_EMBED_BATCH_PAUSE_SECONDS = float(os.getenv('RAG_EMBED_BATCH_PAUSE_SECONDS', '0.05'))
# Кеш embeddings для пошукового запиту (секунди).
RAG_QUERY_EMBED_CACHE_TTL = int(os.getenv('RAG_QUERY_EMBED_CACHE_TTL', '300'))

_LOG_FORMAT = os.getenv('DJANGO_LOG_FORMAT', 'json').strip().lower()
_LOG_LEVEL = os.getenv('DJANGO_LOG_LEVEL', 'INFO').strip().upper() or 'INFO'

LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'filters': {
        'request_id': {
            '()': 'config.middleware.RequestIdFilter',
        },
    },
    'formatters': {
        'verbose': {
            'format': (
                '[{asctime}] {levelname} request_id={request_id} '
                '{name} {message}'
            ),
            'style': '{',
        },
        'json': {
            '()': 'config.middleware.JsonLogFormatter',
        },
    },
    'handlers': {
        'console': {
            'class': 'logging.StreamHandler',
            'formatter': 'json' if _LOG_FORMAT == 'json' else 'verbose',
            'filters': ['request_id'],
        },
    },
    'root': {
        'handlers': ['console'],
        'level': _LOG_LEVEL,
    },
    'loggers': {
        'django.request': {
            'handlers': ['console'],
            'level': 'WARNING',
            'propagate': False,
        },
        'workspaces': {
            'handlers': ['console'],
            'level': _LOG_LEVEL,
            'propagate': False,
        },
        'llm': {
            'handlers': ['console'],
            'level': _LOG_LEVEL,
            'propagate': False,
        },
        'urllib3': {
            'handlers': ['console'],
            'level': 'WARNING',
            'propagate': False,
        },
        'accounts': {
            'handlers': ['console'],
            'level': _LOG_LEVEL,
            'propagate': False,
        },
    },
}

# Production hardening (P2) — активується коли DEBUG=False.
if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_CONTENT_TYPE_NOSNIFF = True
    SECURE_REFERRER_POLICY = 'same-origin'
    # SECURE_SSL_REDIRECT — лише за reverse-proxy з TLS (Caddy/nginx).
    SECURE_SSL_REDIRECT = os.getenv(
        'SECURE_SSL_REDIRECT',
        'False',
    ).lower() in ('true', '1', 'yes')
    _hsts = os.getenv('SECURE_HSTS_SECONDS', '0')
    try:
        SECURE_HSTS_SECONDS = int(_hsts)
    except ValueError:
        logging.getLogger(__name__).warning(
            'Invalid SECURE_HSTS_SECONDS=%r, falling back to 0',
            _hsts,
        )
        SECURE_HSTS_SECONDS = 0
    if SECURE_HSTS_SECONDS > 0:
        SECURE_HSTS_INCLUDE_SUBDOMAINS = True
        SECURE_HSTS_PRELOAD = True

