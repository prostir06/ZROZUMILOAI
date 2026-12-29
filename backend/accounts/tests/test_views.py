"""API tests for auth endpoints (register, login, config, password)."""
from django.conf import settings
from django.contrib.auth import get_user_model
from django.test import override_settings
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from accounts.models import ApiKey

User = get_user_model()

STRONG_PASSWORD = 'StrongPass1!'

NO_THROTTLE = {
    'REST_FRAMEWORK': {
        **settings.REST_FRAMEWORK,
        'DEFAULT_THROTTLE_RATES': {
            **settings.REST_FRAMEWORK['DEFAULT_THROTTLE_RATES'],
            'auth_login': '10000/minute',
            'auth_register': '10000/minute',
        },
    },
}


class AuthConfigTests(APITestCase):
    """Public auth config."""

    def test_auth_config_public(self):
        url = reverse('auth_config')
        response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn('allow_registration', response.data)


@override_settings(**NO_THROTTLE)
class RegisterTests(APITestCase):
    """User registration."""

    def _register_payload(self, **overrides):
        data = {
            'username': 'newuser',
            'email': 'new@test.com',
            'password': STRONG_PASSWORD,
            'password_confirm': STRONG_PASSWORD,
        }
        data.update(overrides)
        return data

    @override_settings(ALLOW_REGISTRATION=True)
    def test_register_success(self):
        response = self.client.post(
            reverse('register'),
            self._register_payload(),
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertTrue(response.data['api_key'].startswith('zai_'))
        self.assertTrue(
            ApiKey.objects.filter(user__username='newuser').exists(),
        )

    @override_settings(ALLOW_REGISTRATION=False)
    def test_register_disabled(self):
        response = self.client.post(
            reverse('register'),
            self._register_payload(),
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    @override_settings(ALLOW_REGISTRATION=True)
    def test_register_password_mismatch(self):
        response = self.client.post(
            reverse('register'),
            self._register_payload(password_confirm='OtherPass1!'),
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('password_confirm', response.data)


@override_settings(**NO_THROTTLE)
class LoginTests(APITestCase):
    """JWT login."""

    def setUp(self):
        self.user = User.objects.create_user(
            username='loginuser',
            password=STRONG_PASSWORD,
        )

    def test_login_success(self):
        response = self.client.post(
            reverse('login'),
            {'username': 'loginuser', 'password': STRONG_PASSWORD},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn('access', response.data)
        self.assertIn('refresh', response.data)
        self.assertEqual(response.data['user']['username'], 'loginuser')

    def test_login_wrong_password(self):
        response = self.client.post(
            reverse('login'),
            {'username': 'loginuser', 'password': 'wrong'},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)


class CurrentUserTests(APITestCase):
    """Authenticated profile endpoints."""

    def setUp(self):
        self.user = User.objects.create_user(
            username='meuser',
            password=STRONG_PASSWORD,
        )

    def test_me_requires_auth(self):
        response = self.client.get(reverse('current_user'))
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_change_password(self):
        self.client.force_authenticate(user=self.user)
        response = self.client.post(
            reverse('change_password'),
            {
                'current_password': STRONG_PASSWORD,
                'new_password': 'NewStrong1!',
                'new_password_confirm': 'NewStrong1!',
            },
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password('NewStrong1!'))


class UserDetailGuardTests(APITestCase):
    """Захист UserDetailView від self-demote / видалення останнього su."""

    def setUp(self):
        self.admin = User.objects.create_superuser(
            username='admin_guard',
            email='admin_guard@test.com',
            password=STRONG_PASSWORD,
        )
        self.client.force_authenticate(user=self.admin)

    def test_cannot_demote_self(self):
        response = self.client.patch(
            reverse('user_delete', kwargs={'user_id': self.admin.pk}),
            {'is_staff': False},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.admin.refresh_from_db()
        self.assertTrue(self.admin.is_staff)

    def test_cannot_delete_self(self):
        response = self.client.delete(
            reverse('user_delete', kwargs={'user_id': self.admin.pk}),
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertTrue(User.objects.filter(pk=self.admin.pk).exists())

    def test_cannot_delete_last_superuser(self):
        response = self.client.delete(
            reverse('user_delete', kwargs={'user_id': self.admin.pk}),
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_can_delete_other_user_when_two_superusers(self):
        other = User.objects.create_superuser(
            username='other_su',
            email='other_su@test.com',
            password=STRONG_PASSWORD,
        )
        response = self.client.delete(
            reverse('user_delete', kwargs={'user_id': other.pk}),
        )
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(User.objects.filter(pk=other.pk).exists())

    def test_optional_limit_offset_pagination_on_user_list(self):
        """Без ?limit повертається повний список, із ?limit=1 — пагінований об'єкт."""
        User.objects.create_user(username='u2', email='u2@test.com', password=STRONG_PASSWORD)
        url = reverse('user_list_create')

        full_resp = self.client.get(url)
        self.assertEqual(full_resp.status_code, status.HTTP_200_OK)
        self.assertIsInstance(full_resp.data, list)
        self.assertGreaterEqual(len(full_resp.data), 2)

        paged_resp = self.client.get(f'{url}?limit=1&offset=0')
        self.assertEqual(paged_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(paged_resp.data['count'], len(full_resp.data))
        self.assertEqual(len(paged_resp.data['results']), 1)

    def test_logout_blacklists_refresh_token(self):
        """POST /api/auth/logout/ додає refresh-токен до чорного списку."""
        self.client.force_authenticate(user=None)
        login_resp = self.client.post(
            reverse('login'),
            {'username': 'admin_guard', 'password': STRONG_PASSWORD},
            format='json',
        )
        self.assertEqual(login_resp.status_code, status.HTTP_200_OK)
        refresh = login_resp.data['refresh']
        access = login_resp.data['access']

        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {access}')
        logout_resp = self.client.post(
            reverse('logout'),
            {'refresh': refresh},
            format='json',
        )
        self.assertEqual(logout_resp.status_code, status.HTTP_200_OK)

        refresh_resp = self.client.post(
            reverse('token_refresh'),
            {'refresh': refresh},
            format='json',
        )
        self.assertEqual(refresh_resp.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_user_list_is_curator_no_n_plus_1(self):
        """Список користувачів використовує анотацію is_curator без N+1 запитів."""
        from workspaces.models import Workspace

        curator = User.objects.create_user(
            username='curator_u',
            email='c@test.com',
            password=STRONG_PASSWORD,
        )
        regular = User.objects.create_user(
            username='regular_u',
            email='r@test.com',
            password=STRONG_PASSWORD,
        )
        ws = Workspace.objects.create(name='Curated WS', model_names=['llama3'])
        ws.curators.add(curator)

        with self.assertNumQueries(1):
            resp = self.client.get(reverse('user_list_create'))

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        by_name = {u['username']: u for u in resp.data}
        self.assertTrue(by_name[curator.username]['is_curator'])
        self.assertFalse(by_name[regular.username]['is_curator'])

    def test_change_password_revokes_refresh_tokens(self):
        """Зміна пароля відкликає активні refresh-токени користувача."""
        self.client.force_authenticate(user=None)
        login_resp = self.client.post(
            reverse('login'),
            {'username': 'admin_guard', 'password': STRONG_PASSWORD},
            format='json',
        )
        self.assertEqual(login_resp.status_code, status.HTTP_200_OK)
        refresh = login_resp.data['refresh']
        access = login_resp.data['access']

        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {access}')
        new_pass = 'NewStrongPass1!'
        cp_resp = self.client.post(
            reverse('change_password'),
            {
                'current_password': STRONG_PASSWORD,
                'new_password': new_pass,
                'new_password_confirm': new_pass,
            },
            format='json',
        )
        self.assertEqual(cp_resp.status_code, status.HTTP_200_OK)

        refresh_resp = self.client.post(
            reverse('token_refresh'),
            {'refresh': refresh},
            format='json',
        )
        self.assertEqual(refresh_resp.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_logout_rejects_other_users_refresh_token(self):
        """Logout не може додати в чорний список чужий refresh-токен."""
        other = User.objects.create_user(
            username='other_logout',
            password=STRONG_PASSWORD,
        )
        self.client.force_authenticate(user=None)
        login_resp = self.client.post(
            reverse('login'),
            {'username': 'admin_guard', 'password': STRONG_PASSWORD},
            format='json',
        )
        self.assertEqual(login_resp.status_code, status.HTTP_200_OK)
        admin_refresh = login_resp.data['refresh']

        self.client.force_authenticate(user=other)
        logout_resp = self.client.post(
            reverse('logout'),
            {'refresh': admin_refresh},
            format='json',
        )
        self.assertEqual(logout_resp.status_code, status.HTTP_200_OK)

        self.client.force_authenticate(user=None)
        refresh_resp = self.client.post(
            reverse('token_refresh'),
            {'refresh': admin_refresh},
            format='json',
        )
        self.assertEqual(refresh_resp.status_code, status.HTTP_200_OK)

    def test_token_refresh_view_has_auth_refresh_throttle_scope(self):
        """ThrottledTokenRefreshView має throttle_scope='auth_refresh'."""
        from accounts.throttling import ClientIPScopedRateThrottle
        from accounts.views import ThrottledTokenRefreshView

        self.assertEqual(ThrottledTokenRefreshView.throttle_scope, 'auth_refresh')
        self.assertIn(ClientIPScopedRateThrottle, ThrottledTokenRefreshView.throttle_classes)

    def test_cannot_demote_last_active_staff_superuser_when_non_staff_superuser_exists(self):
        """Не можна зняти is_staff з останнього активного staff-суперкористувача."""
        # Create a non-staff superuser that cannot access IsAdminUser endpoints
        User.objects.create_user(
            username='dormant_super',
            password='Password123!',
            is_superuser=True,
            is_staff=False,
        )
        other_staff = User.objects.create_user(
            username='helper_staff',
            password='Password123!',
            is_staff=True,
        )
        self.client.force_authenticate(user=other_staff)
        res = self.client.patch(
            reverse('user_delete', kwargs={'user_id': self.admin.pk}),
            {'is_staff': False},
            format='json',
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.admin.refresh_from_db()
        self.assertTrue(self.admin.is_staff)


class AuthThrottleAndAdminResetTests(APITestCase):
    """Тести HTTP 429 throttle та ревокації refresh-токенів при адмін-скиданні пароля."""

    def setUp(self):
        from django.core.cache import cache

        from accounts.throttling import _LOCAL_FALLBACK_HISTORY

        cache.clear()
        _LOCAL_FALLBACK_HISTORY.clear()
        self.admin = User.objects.create_superuser(
            username='admin_reset_test',
            email='admin_rt@test.com',
            password=STRONG_PASSWORD,
        )
        self.user = User.objects.create_user(
            username='target_user_rt',
            email='target_rt@test.com',
            password=STRONG_PASSWORD,
        )

    def tearDown(self):
        from django.core.cache import cache

        from accounts.throttling import _LOCAL_FALLBACK_HISTORY

        cache.clear()
        _LOCAL_FALLBACK_HISTORY.clear()

    def test_login_throttle_returns_429_after_limit(self):
        from unittest.mock import patch

        from accounts.throttling import ClientIPScopedRateThrottle

        with patch.object(ClientIPScopedRateThrottle, 'get_rate', return_value='2/min'):
            url = reverse('login')
            payload = {'username': 'target_user_rt', 'password': 'WrongPassword1!'}
            self.assertEqual(
                self.client.post(url, payload, format='json').status_code,
                status.HTTP_401_UNAUTHORIZED,
            )
            self.assertEqual(
                self.client.post(url, payload, format='json').status_code,
                status.HTTP_401_UNAUTHORIZED,
            )
            third = self.client.post(url, payload, format='json')
            self.assertEqual(third.status_code, status.HTTP_429_TOO_MANY_REQUESTS)

    def test_admin_password_reset_blacklists_existing_refresh_tokens(self):
        from datetime import timedelta

        from django.utils import timezone
        from rest_framework_simplejwt.token_blacklist.models import (
            BlacklistedToken,
            OutstandingToken,
        )

        now = timezone.now()
        tok = OutstandingToken.objects.create(
            user=self.user,
            jti='reset-blacklist-jti',
            token='dummy-refresh-jwt',
            created_at=now,
            expires_at=now + timedelta(days=7),
        )
        self.client.force_authenticate(user=self.admin)
        res = self.client.patch(
            reverse('user_delete', kwargs={'user_id': self.user.pk}),
            {'password': 'NewStrongPassword1!'},
            format='json',
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertTrue(BlacklistedToken.objects.filter(token=tok).exists())

    def test_admin_can_deactivate_user_but_cannot_deactivate_last_superuser(self):
        self.client.force_authenticate(user=self.admin)

        res_user = self.client.patch(
            reverse('user_delete', kwargs={'user_id': self.user.pk}),
            {'is_active': False},
            format='json',
        )
        self.assertEqual(res_user.status_code, status.HTTP_200_OK)
        self.user.refresh_from_db()
        self.assertFalse(self.user.is_active)

        res_self = self.client.patch(
            reverse('user_delete', kwargs={'user_id': self.admin.pk}),
            {'is_active': False},
            format='json',
        )
        self.assertEqual(res_self.status_code, status.HTTP_400_BAD_REQUEST)
        self.admin.refresh_from_db()
        self.assertTrue(self.admin.is_active)
