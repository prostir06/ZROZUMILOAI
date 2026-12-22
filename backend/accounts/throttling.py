"""Rate limiting for auth and chat endpoints."""
import logging

from django.conf import settings
from rest_framework.throttling import ScopedRateThrottle

logger = logging.getLogger(__name__)


class ClientIPScopedRateThrottle(ScopedRateThrottle):
    """
    Scoped rate limit keyed by user pk або client IP.

    X-Forwarded-For / X-Real-IP враховуються лише коли TRUST_X_FORWARDED_FOR=True
    (типово за reverse-proxy у продакшені).
    """

    def allow_request(self, request, view):
        try:
            return super().allow_request(request, view)
        except Exception as exc:
            logger.warning(
                'Throttle cache unavailable for scope=%s: %s',
                getattr(self, 'scope', None),
                exc,
            )
            return True

    def get_ident(self, request):
        if request.user and request.user.is_authenticated:
            return str(request.user.pk)

        if getattr(settings, 'TRUST_X_FORWARDED_FOR', False):
            forwarded = request.META.get('HTTP_X_FORWARDED_FOR')
            if forwarded:
                return forwarded.split(',')[0].strip()

            real_ip = request.META.get('HTTP_X_REAL_IP')
            if real_ip:
                return real_ip.strip()

        return super().get_ident(request)


class WidgetTokenScopedRateThrottle(ClientIPScopedRateThrottle):
    """Rate limit keyed by widget token prefix + client IP (campus NAT safe)."""

    def get_ident(self, request):
        base_ident = super().get_ident(request)
        token_prefix = getattr(getattr(request, 'auth', None), 'token_prefix', '')
        if token_prefix:
            return f'wt:{token_prefix}:{base_ident}'
        return base_ident
