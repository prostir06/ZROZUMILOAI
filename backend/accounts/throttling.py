"""Rate limiting for auth and chat endpoints."""
import logging
import threading
import time

from django.conf import settings
from rest_framework.throttling import ScopedRateThrottle

logger = logging.getLogger(__name__)

_AUTH_FAIL_SAFE_SCOPES = frozenset({
    'auth_login',
    'auth_register',
    'auth_password',
    'auth_refresh',
})
_LOCAL_FALLBACK_LOCK = threading.Lock()
_LOCAL_FALLBACK_HISTORY: dict[str, list[float]] = {}
_LOCAL_FALLBACK_MAX_KEYS = 2048


class ClientIPScopedRateThrottle(ScopedRateThrottle):
    """
    Scoped rate limit keyed by user pk або client IP.

    X-Forwarded-For / X-Real-IP враховуються лише коли TRUST_X_FORWARDED_FOR=True
    (типово за reverse-proxy у продакшені).
    """

    def _fallback_allow_request(self, request, view):
        scope = getattr(view, self.scope_attr, None) or getattr(self, 'scope', '')
        if scope not in _AUTH_FAIL_SAFE_SCOPES:
            return True
        rate = self.get_rate()
        num_requests, duration = self.parse_rate(rate)
        if num_requests is None or duration is None:
            return True
        cache_key = self.get_cache_key(request, view) or f'fallback:{scope}:{self.get_ident(request)}'
        now = time.monotonic()
        with _LOCAL_FALLBACK_LOCK:
            if len(_LOCAL_FALLBACK_HISTORY) >= _LOCAL_FALLBACK_MAX_KEYS and cache_key not in _LOCAL_FALLBACK_HISTORY:
                _LOCAL_FALLBACK_HISTORY.pop(next(iter(_LOCAL_FALLBACK_HISTORY)))
            history = [ts for ts in _LOCAL_FALLBACK_HISTORY.get(cache_key, []) if ts > now - duration]
            if len(history) >= num_requests:
                _LOCAL_FALLBACK_HISTORY[cache_key] = history
                # DRF SimpleRateThrottle.wait() очікує ці атрибути при 429 відповіді.
                self.num_requests = num_requests
                self.duration = duration
                self.now = now
                self.history = sorted(history, reverse=True)
                return False
            history.append(now)
            _LOCAL_FALLBACK_HISTORY[cache_key] = history
            return True

    def allow_request(self, request, view):
        try:
            return super().allow_request(request, view)
        except Exception as exc:
            logger.warning(
                'Throttle cache unavailable for scope=%s: %s',
                getattr(self, 'scope', None),
                exc,
            )
            return self._fallback_allow_request(request, view)

    def get_ident(self, request):
        if request.user and request.user.is_authenticated:
            return str(request.user.pk)

        if getattr(settings, 'TRUST_X_FORWARDED_FOR', False):
            forwarded = request.META.get('HTTP_X_FORWARDED_FOR')
            if forwarded:
                ips = [part.strip() for part in forwarded.split(',') if part.strip()]
                if ips:
                    trusted_count = max(1, int(getattr(settings, 'TRUSTED_PROXY_COUNT', 1)))
                    return ips[-trusted_count] if len(ips) >= trusted_count else ips[0]

            real_ip = request.META.get('HTTP_X_REAL_IP')
            if real_ip and real_ip.strip():
                return real_ip.strip()

        remote_addr = (request.META.get('REMOTE_ADDR') or '').strip()
        return remote_addr or 'unknown'


class WidgetTokenScopedRateThrottle(ClientIPScopedRateThrottle):
    """Rate limit keyed by widget token prefix + client IP (campus NAT safe)."""

    def get_ident(self, request):
        base_ident = super().get_ident(request)
        token_prefix = getattr(getattr(request, 'auth', None), 'token_prefix', '')
        if token_prefix:
            return f'wt:{token_prefix}:{base_ident}'
        return base_ident
