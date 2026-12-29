"""API tests for saved chat CRUD, isolation, workspace guard, and pagination."""
from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from chats.models import Chat
from workspaces.models import Workspace

User = get_user_model()

STRONG_PASSWORD = 'StrongPass1!'


class ChatCrudTests(APITestCase):
    """Tests for /api/chats/ and /api/chats/<chat_id>/."""

    def setUp(self):
        self.user_a = User.objects.create_user(
            username='chat_user_a',
            password=STRONG_PASSWORD,
        )
        self.user_b = User.objects.create_user(
            username='chat_user_b',
            password=STRONG_PASSWORD,
        )
        self.ws_a = Workspace.objects.create(
            name='Workspace A',
            model_names=['llama3'],
        )
        self.ws_b = Workspace.objects.create(
            name='Workspace B',
            model_names=['llama3'],
        )
        self.ws_a.users.add(self.user_a)
        self.ws_b.users.add(self.user_b)

    def test_list_and_create_chat_for_assigned_workspace(self):
        self.client.force_authenticate(user=self.user_a)
        create_resp = self.client.post(
            reverse('chat_list_create'),
            {
                'title': 'Мій чат',
                'model': 'llama3',
                'workspace': self.ws_a.pk,
                'messages': [{'role': 'user', 'content': 'Привіт'}],
            },
            format='json',
        )
        self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
        chat_id = create_resp.data['id']
        self.assertEqual(create_resp.data['title'], 'Мій чат')
        self.assertEqual(create_resp.data['workspace'], self.ws_a.pk)

        list_resp = self.client.get(reverse('chat_list_create'))
        self.assertEqual(list_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(list_resp.data), 1)
        self.assertEqual(list_resp.data[0]['id'], chat_id)

    def test_cross_user_isolation_returns_404(self):
        chat_a = Chat.objects.create(
            user=self.user_a,
            workspace=self.ws_a,
            title='Чат користувача A',
            model='llama3',
        )
        self.client.force_authenticate(user=self.user_b)
        detail_url = reverse('chat_detail', kwargs={'chat_id': chat_a.pk})

        self.assertEqual(self.client.get(detail_url).status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(
            self.client.patch(detail_url, {'title': 'Зламано'}, format='json').status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(self.client.delete(detail_url).status_code, status.HTTP_404_NOT_FOUND)
        self.assertTrue(Chat.objects.filter(pk=chat_a.pk).exists())

    def test_non_staff_cannot_create_or_access_unassigned_workspace_chat(self):
        self.client.force_authenticate(user=self.user_a)

        # Creating a chat in an unassigned workspace is rejected with 403.
        create_resp = self.client.post(
            reverse('chat_list_create'),
            {
                'title': 'Чужий workspace',
                'model': 'llama3',
                'workspace': self.ws_b.pk,
                'messages': [{'role': 'user', 'content': 'Привіт'}],
            },
            format='json',
        )
        self.assertEqual(create_resp.status_code, status.HTTP_403_FORBIDDEN)

        # Creating a chat without workspace is rejected with 400 for non-staff.
        no_ws_resp = self.client.post(
            reverse('chat_list_create'),
            {
                'title': 'Без workspace',
                'model': 'llama3',
                'messages': [{'role': 'user', 'content': 'Привіт'}],
            },
            format='json',
        )
        self.assertEqual(no_ws_resp.status_code, status.HTTP_400_BAD_REQUEST)

        # Existing chat in an unassigned workspace is hidden from non-staff queryset.
        hidden_chat = Chat.objects.create(
            user=self.user_a,
            workspace=self.ws_b,
            title='Прихований чат',
            model='llama3',
        )
        list_resp = self.client.get(reverse('chat_list_create'))
        self.assertEqual(list_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(list_resp.data, [])

        detail_url = reverse('chat_detail', kwargs={'chat_id': hidden_chat.pk})
        self.assertEqual(self.client.get(detail_url).status_code, status.HTTP_404_NOT_FOUND)

    def test_optional_limit_offset_pagination(self):
        Chat.objects.create(user=self.user_a, workspace=self.ws_a, title='Чат 1', model='llama3')
        Chat.objects.create(user=self.user_a, workspace=self.ws_a, title='Чат 2', model='llama3')
        Chat.objects.create(user=self.user_a, workspace=self.ws_a, title='Чат 3', model='llama3')

        self.client.force_authenticate(user=self.user_a)
        url = reverse('chat_list_create')
        resp = self.client.get(f'{url}?limit=1&offset=1')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data['count'], 3)
        self.assertEqual(len(resp.data['results']), 1)

    def test_delete_owned_chat_returns_204(self):
        chat = Chat.objects.create(
            user=self.user_a,
            workspace=self.ws_a,
            title='На видалення',
            model='llama3',
        )
        self.client.force_authenticate(user=self.user_a)
        response = self.client.delete(
            reverse('chat_detail', kwargs={'chat_id': chat.pk}),
        )
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(Chat.objects.filter(pk=chat.pk).exists())

    def test_new_chat_is_unpinned_by_default(self):
        self.client.force_authenticate(user=self.user_a)
        resp = self.client.post(
            reverse('chat_list_create'),
            {
                'title': 'Звичайний чат',
                'model': 'llama3',
                'workspace': self.ws_a.pk,
                'messages': [{'role': 'user', 'content': 'Привіт'}],
            },
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertFalse(resp.data['is_pinned'])

    def test_pin_chat_and_list_ordering(self):
        older_chat = Chat.objects.create(
            user=self.user_a,
            workspace=self.ws_a,
            title='Старіший чат',
            model='llama3',
        )
        newer_chat = Chat.objects.create(
            user=self.user_a,
            workspace=self.ws_a,
            title='Новіший чат',
            model='llama3',
        )

        self.client.force_authenticate(user=self.user_a)
        patch_resp = self.client.patch(
            reverse('chat_detail', kwargs={'chat_id': older_chat.pk}),
            {'is_pinned': True},
            format='json',
        )
        self.assertEqual(patch_resp.status_code, status.HTTP_200_OK)
        self.assertTrue(patch_resp.data['is_pinned'])

        # Touch newer_chat so its updated_at is strictly newer than older_chat.
        newer_chat.title = 'Новіший чат (оновлений)'
        newer_chat.save(update_fields=['title', 'updated_at'])

        list_resp = self.client.get(reverse('chat_list_create'))
        self.assertEqual(list_resp.status_code, status.HTTP_200_OK)
        self.assertEqual([item['id'] for item in list_resp.data], [older_chat.pk, newer_chat.pk])
        self.assertTrue(list_resp.data[0]['is_pinned'])
        self.assertFalse(list_resp.data[1]['is_pinned'])

    def test_cross_user_pin_returns_404(self):
        chat_a = Chat.objects.create(
            user=self.user_a,
            workspace=self.ws_a,
            title='Чат користувача A',
            model='llama3',
        )
        self.client.force_authenticate(user=self.user_b)
        resp = self.client.patch(
            reverse('chat_detail', kwargs={'chat_id': chat_a.pk}),
            {'is_pinned': True},
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_404_NOT_FOUND)
        chat_a.refresh_from_db()
        self.assertFalse(chat_a.is_pinned)

    def test_user_keeps_access_to_own_chat_after_workspace_deleted(self):
        chat_a = Chat.objects.create(
            user=self.user_a,
            workspace=self.ws_a,
            title='Осиротілий чат',
            model='llama3',
        )
        self.ws_a.delete()
        chat_a.refresh_from_db()
        self.assertIsNone(chat_a.workspace)

        self.client.force_authenticate(user=self.user_a)
        list_resp = self.client.get(reverse('chat_list_create'))
        self.assertEqual(list_resp.status_code, status.HTTP_200_OK)
        self.assertEqual([item['id'] for item in list_resp.data], [chat_a.pk])

        detail_resp = self.client.get(reverse('chat_detail', kwargs={'chat_id': chat_a.pk}))
        self.assertEqual(detail_resp.status_code, status.HTTP_200_OK)
