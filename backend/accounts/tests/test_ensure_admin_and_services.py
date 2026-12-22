"""Tests for ensure_admin command, ensure_api_key service, and user management views."""
import io
import os
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from accounts.models import ApiKey
from accounts.services import ensure_api_key

User = get_user_model()

STRONG_PASSWORD = 'StrongPass1!'


class EnsureAdminCommandTests(TestCase):
    """Tests for the ensure_admin management command."""

    def test_creates_superuser_and_api_key_when_none_exists(self):
        out = io.StringIO()
        env = {
            'DJANGO_ADMIN_USERNAME': 'rootadmin',
            'DJANGO_ADMIN_PASSWORD': STRONG_PASSWORD,
            'DJANGO_ADMIN_EMAIL': 'rootadmin@test.com',
        }
        with patch.dict(os.environ, env, clear=False):
            call_command('ensure_admin', stdout=out)

        user = User.objects.get(username='rootadmin')
        self.assertTrue(user.is_superuser)
        self.assertTrue(user.is_staff)
        self.assertEqual(user.email, 'rootadmin@test.com')
        self.assertTrue(user.check_password(STRONG_PASSWORD))
        self.assertTrue(ApiKey.objects.filter(user=user).exists())
        self.assertNotIn('API ключ: zai_', out.getvalue())
        self.assertIn('API ключ згенеровано', out.getvalue())

    def test_prints_api_key_only_when_explicitly_requested(self):
        out = io.StringIO()
        env = {
            'DJANGO_ADMIN_USERNAME': 'rootadmin2',
            'DJANGO_ADMIN_PASSWORD': STRONG_PASSWORD,
            'DJANGO_ADMIN_EMAIL': 'rootadmin2@test.com',
        }
        with patch.dict(os.environ, env, clear=False):
            call_command('ensure_admin', '--print-api-key', stdout=out)

        self.assertIn('API ключ: zai_', out.getvalue())

    def test_idempotently_skips_when_superuser_already_exists(self):
        User.objects.create_superuser(
            username='existing_su',
            email='existing@test.com',
            password=STRONG_PASSWORD,
        )
        out = io.StringIO()
        env = {
            'DJANGO_ADMIN_USERNAME': 'another_admin',
            'DJANGO_ADMIN_PASSWORD': STRONG_PASSWORD,
        }
        with patch.dict(os.environ, env, clear=False):
            call_command('ensure_admin', stdout=out)

        self.assertFalse(User.objects.filter(username='another_admin').exists())
        self.assertEqual(User.objects.filter(is_superuser=True).count(), 1)
        self.assertIn('пропуск', out.getvalue())

    def test_rejects_empty_password(self):
        out = io.StringIO()
        env = {
            'DJANGO_ADMIN_USERNAME': 'empty_admin',
            'DJANGO_ADMIN_PASSWORD': '',
        }
        with patch.dict(os.environ, env, clear=False):
            call_command('ensure_admin', stdout=out)

        self.assertFalse(User.objects.filter(is_superuser=True).exists())
        self.assertIn('не задано', out.getvalue())

    def test_rejects_placeholder_and_weak_passwords(self):
        for weak in ('change-me-admin-password', 'admin', 'password', 'ZrozumiloAI'):
            out = io.StringIO()
            env = {
                'DJANGO_ADMIN_USERNAME': 'weak_admin',
                'DJANGO_ADMIN_PASSWORD': weak,
            }
            with patch.dict(os.environ, env, clear=False):
                call_command('ensure_admin', stdout=out)

            self.assertFalse(User.objects.filter(is_superuser=True).exists())
            self.assertIn('слабкий/placeholder', out.getvalue())


class EnsureApiKeyServiceTests(TestCase):
    """Tests for accounts.services.ensure_api_key."""

    def test_ensure_api_key_creates_once_then_returns_none(self):
        user = User.objects.create_user(
            username='key_user',
            password=STRONG_PASSWORD,
        )
        raw_key = ensure_api_key(user)
        self.assertIsNotNone(raw_key)
        self.assertTrue(raw_key.startswith('zai_'))
        self.assertEqual(ApiKey.objects.filter(user=user).count(), 1)

        second_call = ensure_api_key(user)
        self.assertIsNone(second_call)
        self.assertEqual(ApiKey.objects.filter(user=user).count(), 1)


class UserManagementViewTests(APITestCase):
    """Tests for UserListCreateView, UserDetailView, and ChangePasswordView."""

    def setUp(self):
        self.admin = User.objects.create_superuser(
            username='admin_user',
            email='admin@test.com',
            password=STRONG_PASSWORD,
        )
        self.regular = User.objects.create_user(
            username='regular_user',
            email='regular@test.com',
            password=STRONG_PASSWORD,
        )

    def test_admin_creates_user_and_receives_api_key(self):
        self.client.force_authenticate(user=self.admin)
        response = self.client.post(
            reverse('user_list_create'),
            {
                'username': 'created_by_admin',
                'email': 'created@test.com',
                'password': STRONG_PASSWORD,
                'first_name': 'Іван',
                'last_name': 'Петренко',
                'is_staff': False,
            },
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data['username'], 'created_by_admin')
        self.assertTrue(response.data['api_key'].startswith('zai_'))
        self.assertTrue(
            ApiKey.objects.filter(user__username='created_by_admin').exists(),
        )

    def test_non_admin_cannot_create_user(self):
        self.client.force_authenticate(user=self.regular)
        response = self.client.post(
            reverse('user_list_create'),
            {
                'username': 'unauth_create',
                'email': 'unauth@test.com',
                'password': STRONG_PASSWORD,
            },
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertFalse(User.objects.filter(username='unauth_create').exists())

    def test_admin_resets_password_and_updates_first_name(self):
        self.client.force_authenticate(user=self.admin)
        new_pass = 'ResetPass2!'
        response = self.client.patch(
            reverse('user_delete', kwargs={'user_id': self.regular.pk}),
            {'first_name': 'Олена', 'password': new_pass},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.regular.refresh_from_db()
        self.assertEqual(self.regular.first_name, 'Олена')
        self.assertTrue(self.regular.check_password(new_pass))

    def test_cannot_demote_last_superuser(self):
        staff_admin = User.objects.create_user(
            username='staff_only',
            email='staff@test.com',
            password=STRONG_PASSWORD,
            is_staff=True,
            is_superuser=False,
        )
        self.client.force_authenticate(user=staff_admin)
        response = self.client.patch(
            reverse('user_delete', kwargs={'user_id': self.admin.pk}),
            {'is_staff': False},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.admin.refresh_from_db()
        self.assertTrue(self.admin.is_staff)

    def test_change_password_rejects_wrong_current_password(self):
        self.client.force_authenticate(user=self.regular)
        response = self.client.post(
            reverse('change_password'),
            {
                'current_password': 'WrongCurrent1!',
                'new_password': 'NewStrongPass1!',
                'new_password_confirm': 'NewStrongPass1!',
            },
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('current_password', response.data)

    def test_change_password_rejects_mismatched_confirmation(self):
        self.client.force_authenticate(user=self.regular)
        response = self.client.post(
            reverse('change_password'),
            {
                'current_password': STRONG_PASSWORD,
                'new_password': 'NewStrongPass1!',
                'new_password_confirm': 'MismatchPass1!',
            },
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('new_password_confirm', response.data)
