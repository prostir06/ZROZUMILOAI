"""Unit-тести widget token authentication."""
from django.contrib.auth import get_user_model
from django.test import TestCase
from django.urls import reverse
from rest_framework import status
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.test import APIRequestFactory, APITestCase

from workspaces.models import WidgetToken, Workspace
from workspaces.widget_auth import WidgetTokenAuthentication

User = get_user_model()


class WidgetTokenAuthTests(TestCase):
    def setUp(self):
        self.factory = APIRequestFactory()
        self.workspace = Workspace.objects.create(
            name='Widget WS',
            model_names=['llama3'],
        )
        self.raw, self.token = WidgetToken.create_for_workspace(
            self.workspace,
            label='test',
        )
        self.auth = WidgetTokenAuthentication()

    def test_valid_token(self):
        request = self.factory.get(
            '/api/widget/config/',
            HTTP_AUTHORIZATION=f'Widget-Token {self.raw}',
        )
        user, auth = self.auth.authenticate(request)
        self.assertTrue(user.is_anonymous)
        self.assertEqual(auth.pk, self.token.pk)

    def test_invalid_token(self):
        request = self.factory.get(
            '/api/widget/config/',
            HTTP_AUTHORIZATION='Widget-Token wt_invalid',
        )
        with self.assertRaises(AuthenticationFailed):
            self.auth.authenticate(request)

    def test_inactive_token(self):
        self.token.is_active = False
        self.token.save(update_fields=['is_active'])
        request = self.factory.get(
            '/api/widget/config/',
            HTTP_AUTHORIZATION=f'Widget-Token {self.raw}',
        )
        with self.assertRaises(AuthenticationFailed):
            self.auth.authenticate(request)


class WidgetTokenDeleteApiTests(APITestCase):
    """Тести видалення widget token через API та обробки помилок."""

    def setUp(self):
        self.admin = User.objects.create_user(
            username='admin_wt',
            password='pass',
            is_staff=True,
        )
        self.workspace = Workspace.objects.create(
            name='WT Delete WS',
            model_names=['llama3'],
        )
        _raw, self.token = WidgetToken.create_for_workspace(
            self.workspace,
            label='to-delete',
        )
        self.url = reverse(
            'workspace_widget_token_delete',
            kwargs={
                'workspace_id': self.workspace.pk,
                'token_id': self.token.pk,
            },
        )

    def test_delete_success(self):
        """Успішне видалення повертає 200."""
        self.client.force_authenticate(user=self.admin)
        response = self.client.delete(self.url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['deleted'], self.token.pk)
        self.assertFalse(WidgetToken.objects.filter(pk=self.token.pk).exists())

    def test_delete_database_error_returns_500(self):
        """DatabaseError при видаленні токена повертає 500 та логується."""
        from unittest.mock import patch

        from django.db import DatabaseError

        self.client.force_authenticate(user=self.admin)
        with patch.object(
            WidgetToken,
            'delete',
            side_effect=DatabaseError('DB locked'),
        ):
            response = self.client.delete(self.url)
        self.assertEqual(
            response.status_code,
            status.HTTP_500_INTERNAL_SERVER_ERROR,
        )
        self.assertIn('error', response.data)


class WidgetChatLastUsedDebounceTests(APITestCase):
    """Тести debounce-оновлення WidgetToken.last_used_at (60s)."""

    def setUp(self):
        self.workspace = Workspace.objects.create(
            name='Widget Debounce WS',
            model_names=['llama3'],
        )
        self.raw, self.token = WidgetToken.create_for_workspace(
            self.workspace,
            label='debounce',
        )
        self.url = reverse('widget_chat')

    def test_last_used_at_debounced_within_60_seconds(self):
        from datetime import timedelta
        from unittest.mock import patch

        from django.utils import timezone
        from rest_framework.response import Response

        payload = {'messages': [{'role': 'user', 'content': 'Привіт'}]}
        headers = {'HTTP_AUTHORIZATION': f'Widget-Token {self.raw}'}

        with patch('workspaces.widget_views.run_chat', return_value=Response({'ok': True})):
            # 1. Спочатку last_used_at=None -> оновлюється.
            resp1 = self.client.post(self.url, payload, format='json', **headers)
            self.assertEqual(resp1.status_code, status.HTTP_200_OK)
            self.token.refresh_from_db()
            first_ts = self.token.last_used_at
            self.assertIsNotNone(first_ts)

            # 2. Повторний запит одразу (< 60s) -> не перезаписує last_used_at.
            resp2 = self.client.post(self.url, payload, format='json', **headers)
            self.assertEqual(resp2.status_code, status.HTTP_200_OK)
            self.token.refresh_from_db()
            self.assertEqual(self.token.last_used_at, first_ts)

            # 3. Якщо минуло >= 60s -> оновлюється знову.
            old_ts = timezone.now() - timedelta(seconds=61)
            WidgetToken.objects.filter(pk=self.token.pk).update(last_used_at=old_ts)
            resp3 = self.client.post(self.url, payload, format='json', **headers)
            self.assertEqual(resp3.status_code, status.HTTP_200_OK)
            self.token.refresh_from_db()
            self.assertGreater(self.token.last_used_at, old_ts)


class WidgetTokenListCreateApiTests(APITestCase):
    """Тести створення, перегляду, ACL (curator 403) і cross-workspace DELETE для WidgetToken."""

    def setUp(self):
        self.admin = User.objects.create_user(
            username='admin_wt_lc',
            password='pass',
            is_staff=True,
        )
        self.curator = User.objects.create_user(
            username='curator_wt_lc',
            password='pass',
        )
        self.ws_a = Workspace.objects.create(name='WS A', model_names=['llama3'])
        self.ws_b = Workspace.objects.create(name='WS B', model_names=['llama3'])
        self.ws_a.curators.add(self.curator)
        self.url_a = reverse('workspace_widget_tokens', kwargs={'workspace_id': self.ws_a.pk})

    def test_admin_create_and_list_tokens(self):
        self.client.force_authenticate(user=self.admin)
        create_resp = self.client.post(self.url_a, {'label': 'Moodle'}, format='json')
        self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
        self.assertTrue(create_resp.data['token'].startswith('wt_'))
        self.assertEqual(create_resp.data['label'], 'Moodle')

        list_resp = self.client.get(self.url_a)
        self.assertEqual(list_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(list_resp.data), 1)
        self.assertEqual(list_resp.data[0]['label'], 'Moodle')

    def test_curator_forbidden_from_widget_tokens(self):
        self.client.force_authenticate(user=self.curator)
        self.assertEqual(self.client.get(self.url_a).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(
            self.client.post(self.url_a, {'label': 'x'}, format='json').status_code,
            status.HTTP_403_FORBIDDEN,
        )

    def test_cross_workspace_delete_returns_404(self):
        _raw, token_b = WidgetToken.create_for_workspace(self.ws_b, label='B')
        self.client.force_authenticate(user=self.admin)
        url = reverse(
            'workspace_widget_token_delete',
            kwargs={'workspace_id': self.ws_a.pk, 'token_id': token_b.pk},
        )
        resp = self.client.delete(url)
        self.assertEqual(resp.status_code, status.HTTP_404_NOT_FOUND)
        self.assertTrue(WidgetToken.objects.filter(pk=token_b.pk).exists())
