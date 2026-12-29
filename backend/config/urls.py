"""URL configuration for ZROZUMILOAI."""
import os

from django.conf import settings
from django.contrib import admin
from django.urls import include, path
from drf_spectacular.views import (
    SpectacularAPIView,
    SpectacularRedocView,
    SpectacularSwaggerView,
)

from config.health import HealthDetailsView, HealthMetricsView, HealthView
from workspaces.telegram.webhook_views import TelegramWebhookView
from workspaces.urls import router as workspaces_router

urlpatterns = [
    path('api/health/', HealthView.as_view(), name='api_health'),
    path('api/health/details/', HealthDetailsView.as_view(), name='api_health_details'),
    path('api/health/metrics/', HealthMetricsView.as_view(), name='api_health_metrics'),
    path('api/metrics/', HealthMetricsView.as_view(), name='api_metrics'),
    path('api/auth/', include('accounts.urls')),
    path('api/chats/', include('chats.urls')),
    path('api/workspaces/', include('workspaces.urls')),
    path('api/widget/', include('workspaces.widget_urls')),
    path('api/telegram/webhook/<int:bot_id>/', TelegramWebhookView.as_view(), name='telegram_webhook'),
    path('api/ollama/', include('ollama_proxy.urls')),
    path('api/backups/', include('backups.urls')),
    path('api/', include(workspaces_router.urls)),
    path('api/schema/', SpectacularAPIView.as_view(), name='api_schema'),
    path('api/docs/', SpectacularSwaggerView.as_view(url_name='api_schema'), name='api_docs'),
    path('api/redoc/', SpectacularRedocView.as_view(url_name='api_schema'), name='api_redoc'),
]

if settings.DEBUG or os.getenv('ENABLE_DJANGO_ADMIN', '').lower() in ('true', '1', 'yes'):
    urlpatterns.insert(0, path('admin/', admin.site.urls))
