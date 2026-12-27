"""Unit-тести ClientIPScopedRateThrottle."""
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import RequestFactory, SimpleTestCase, override_settings
from rest_framework.views import APIView

from accounts.throttling import (
    ClientIPScopedRateThrottle,
    WidgetTokenScopedRateThrottle,
)

User = get_user_model()


class _DummyView(APIView):
    throttle_scope = 'user_chat'


class ClientIPScopedRateThrottleTests(SimpleTestCase):
    """Перевірка ключа throttle: user pk або IP з trusted proxy."""

    def setUp(self):
        self.factory = RequestFactory()
        self.throttle = ClientIPScopedRateThrottle()
        self.view = _DummyView()

    def test_authenticated_uses_user_pk(self):
        user = User(pk=42, username='throttle_user')
        request = self.factory.get('/api/ollama/chat/')
        request.user = user
        self.assertEqual(self.throttle.get_ident(request), '42')

    @override_settings(TRUST_X_FORWARDED_FOR=False)
    def test_ignores_forwarded_when_untrusted(self):
        request = self.factory.get(
            '/api/ollama/chat/',
            HTTP_X_FORWARDED_FOR='203.0.113.10, 10.0.0.1',
            REMOTE_ADDR='127.0.0.1',
        )
        request.user = type('Anon', (), {'is_authenticated': False})()
        ident = self.throttle.get_ident(request)
        self.assertNotEqual(ident, '203.0.113.10')

        empty_remote = self.factory.get(
            '/api/ollama/chat/',
            HTTP_X_FORWARDED_FOR='198.51.100.77',
            REMOTE_ADDR='',
        )
        empty_remote.user = type('Anon', (), {'is_authenticated': False})()
        self.assertEqual(self.throttle.get_ident(empty_remote), 'unknown')

    @override_settings(TRUST_X_FORWARDED_FOR=True, TRUSTED_PROXY_COUNT=1)
    def test_uses_rightmost_untrusted_forwarded_hop(self):
        request = self.factory.get(
            '/api/ollama/chat/',
            HTTP_X_FORWARDED_FOR='198.51.100.99, 203.0.113.10',
            REMOTE_ADDR='127.0.0.1',
        )
        request.user = type('Anon', (), {'is_authenticated': False})()
        self.assertEqual(self.throttle.get_ident(request), '203.0.113.10')

        with override_settings(TRUSTED_PROXY_COUNT=2):
            multi = self.factory.get(
                '/api/ollama/chat/',
                HTTP_X_FORWARDED_FOR='198.51.100.99, 203.0.113.10, 10.0.0.1',
                REMOTE_ADDR='127.0.0.1',
            )
            multi.user = type('Anon', (), {'is_authenticated': False})()
            self.assertEqual(self.throttle.get_ident(multi), '203.0.113.10')

        malformed = self.factory.get(
            '/api/ollama/chat/',
            HTTP_X_FORWARDED_FOR=',  ',
            HTTP_X_REAL_IP='   ',
            REMOTE_ADDR='127.0.0.1',
        )
        malformed.user = type('Anon', (), {'is_authenticated': False})()
        self.assertEqual(self.throttle.get_ident(malformed), '127.0.0.1')

    @override_settings(TRUST_X_FORWARDED_FOR=True)
    def test_falls_back_to_real_ip(self):
        request = self.factory.get(
            '/api/ollama/chat/',
            HTTP_X_REAL_IP='198.51.100.7',
            REMOTE_ADDR='127.0.0.1',
        )
        request.user = type('Anon', (), {'is_authenticated': False})()
        self.assertEqual(self.throttle.get_ident(request), '198.51.100.7')

    @override_settings(
        REST_FRAMEWORK={
            'DEFAULT_THROTTLE_RATES': {'user_chat': '60/min'},
        },
    )
    def test_allow_request_fails_open_when_cache_raises(self):
        request = self.factory.post('/api/ollama/chat/')
        request.user = User(pk=42, username='throttle_user')
        throttle = ClientIPScopedRateThrottle()
        with patch.object(throttle.cache, 'get', side_effect=ConnectionError('redis down')):
            with self.assertLogs('accounts.throttling', level='WARNING') as captured:
                self.assertTrue(throttle.allow_request(request, self.view))
        self.assertTrue(any('Throttle cache unavailable' in msg for msg in captured.output))

    def test_widget_token_throttle_includes_token_prefix(self):
        request = self.factory.post('/api/widget/chat/', REMOTE_ADDR='127.0.0.1')
        request.user = type('Anon', (), {'is_authenticated': False})()
        request.auth = type('Token', (), {'token_prefix': 'wt_abc123'})()
        throttle = WidgetTokenScopedRateThrottle()
        ident = throttle.get_ident(request)
        self.assertTrue(ident.startswith('wt:wt_abc123:'))

    @override_settings(
        REST_FRAMEWORK={
            'DEFAULT_THROTTLE_RATES': {'auth_login': '2/min'},
        },
    )
    def test_auth_fallback_wait_returns_float_without_attribute_error(self):
        from accounts.throttling import _LOCAL_FALLBACK_HISTORY

        class _AuthLoginView(APIView):
            throttle_scope = 'auth_login'

        _LOCAL_FALLBACK_HISTORY.clear()
        try:
            view = _AuthLoginView()
            request = self.factory.post('/api/auth/login/', REMOTE_ADDR='198.51.100.42')
            request.user = type('Anon', (), {'is_authenticated': False})()
            throttle = ClientIPScopedRateThrottle()

            with (
                patch.dict(throttle.THROTTLE_RATES, {'auth_login': '2/min'}),
                patch.object(throttle.cache, 'get', side_effect=ConnectionError('redis down')),
            ):
                self.assertTrue(throttle.allow_request(request, view))
                self.assertTrue(throttle.allow_request(request, view))
                with self.assertLogs('accounts.throttling', level='WARNING'):
                    self.assertFalse(throttle.allow_request(request, view))
                wait_seconds = throttle.wait()
            self.assertIsInstance(wait_seconds, float)
            self.assertGreater(wait_seconds, 0.0)
        finally:
            _LOCAL_FALLBACK_HISTORY.clear()
