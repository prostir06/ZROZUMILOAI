"""Тести моделі кураторів, пермішенів, доступу до чату та прапора is_curator."""
from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.test import APITestCase

from workspaces.models import Workspace
from workspaces.permissions import (
    can_manage_workspace,
    get_manageable_workspace_or_404,
    get_manageable_workspaces,
    is_admin,
    is_curator,
)
from workspaces.services import (
    get_allowed_model_names,
    get_user_workspaces,
    get_workspace_for_user,
    resolve_workspace_for_chat,
)

User = get_user_model()


class CuratorPermissionsAndChatAccessTests(APITestCase):
    """Перевірка пермішенів, chat services та поля is_curator у /api/auth/me/."""

    def setUp(self):
        self.admin = User.objects.create_user(
            username='admin_user',
            password='password123',
            is_staff=True,
        )
        self.curator = User.objects.create_user(
            username='curator_user',
            password='password123',
        )
        self.student = User.objects.create_user(
            username='student_user',
            password='password123',
        )
        self.outsider = User.objects.create_user(
            username='outsider_user',
            password='password123',
        )
        self.ws_curated = Workspace.objects.create(
            name='Курс 1',
            model_names=['gemma3:latest'],
        )
        self.ws_curated.curators.add(self.curator)
        self.ws_curated.users.add(self.student)

        self.ws_other = Workspace.objects.create(
            name='Курс 2',
            model_names=['llama3:latest'],
        )

    def test_permission_helpers_and_scope(self):
        self.assertTrue(is_admin(self.admin))
        self.assertFalse(is_admin(self.curator))
        self.assertFalse(is_admin(None))

        self.assertTrue(is_curator(self.curator))
        self.assertFalse(is_curator(self.student))
        self.assertFalse(is_curator(self.outsider))

        self.assertTrue(can_manage_workspace(self.admin, self.ws_other))
        self.assertTrue(can_manage_workspace(self.curator, self.ws_curated))
        self.assertFalse(can_manage_workspace(self.curator, self.ws_other))
        self.assertFalse(can_manage_workspace(self.student, self.ws_curated))

        self.assertEqual(
            list(get_manageable_workspaces(self.curator)),
            [self.ws_curated],
        )
        self.assertEqual(
            set(get_manageable_workspaces(self.admin)),
            {self.ws_curated, self.ws_other},
        )
        self.assertEqual(list(get_manageable_workspaces(self.student)), [])
        self.assertEqual(list(get_manageable_workspaces(None)), [])
        self.assertEqual(
            get_manageable_workspace_or_404(self.curator, self.ws_curated.id),
            self.ws_curated,
        )
        with self.assertRaises(PermissionDenied):
            get_manageable_workspace_or_404(self.curator, self.ws_other.id)
        with self.assertRaises(NotFound):
            get_manageable_workspace_or_404(self.admin, 999999)

    def test_curator_can_access_curated_workspace_in_chat(self):
        self.assertEqual(list(get_user_workspaces(self.curator)), [self.ws_curated])
        self.assertEqual(
            get_workspace_for_user(self.curator, self.ws_curated.id),
            self.ws_curated,
        )
        self.assertEqual(
            get_allowed_model_names(self.curator),
            {'gemma3:latest'},
        )
        resolved = resolve_workspace_for_chat(
            self.curator,
            'gemma3:latest',
            workspace_id=self.ws_curated.id,
        )
        self.assertEqual(resolved, self.ws_curated)

        # Користувач одночасно студент і куратор у ws_curated не дублюється
        self.ws_curated.users.add(self.curator)
        self.assertEqual(get_user_workspaces(self.curator).count(), 1)

    def test_auth_me_exposes_is_curator_flag(self):
        url = reverse('current_user')

        self.client.force_authenticate(user=self.curator)
        resp = self.client.get(url)
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertTrue(resp.data['is_curator'])
        self.assertFalse(resp.data['is_staff'])

        self.client.force_authenticate(user=self.student)
        resp_student = self.client.get(url)
        self.assertEqual(resp_student.status_code, status.HTTP_200_OK)
        self.assertFalse(resp_student.data['is_curator'])

    def test_curator_saved_chats_crud_without_users_membership(self):
        self.client.force_authenticate(user=self.curator)
        list_url = reverse('chat_list_create')

        create_resp = self.client.post(
            list_url,
            {
                'title': 'Тестовий чат куратора',
                'model': 'gemma3:latest',
                'workspace': self.ws_curated.id,
                'messages': [{'role': 'user', 'content': 'Привіт'}],
            },
            format='json',
        )
        self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
        chat_id = create_resp.data['id']

        list_resp = self.client.get(list_url)
        self.assertEqual(list_resp.status_code, status.HTTP_200_OK)
        self.assertEqual([c['id'] for c in list_resp.data], [chat_id])

        detail_url = reverse('chat_detail', kwargs={'chat_id': chat_id})
        get_resp = self.client.get(detail_url)
        self.assertEqual(get_resp.status_code, status.HTTP_200_OK)

        patch_resp = self.client.patch(
            detail_url,
            {
                'title': 'Оновлений чат куратора',
                'messages': [
                    {'role': 'user', 'content': 'Привіт'},
                    {'role': 'assistant', 'content': 'Вітаю!'},
                ],
            },
            format='json',
        )
        self.assertEqual(patch_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(patch_resp.data['messages']), 2)

        delete_resp = self.client.delete(detail_url)
        self.assertEqual(delete_resp.status_code, status.HTTP_204_NO_CONTENT)

        forbidden_create = self.client.post(
            list_url,
            {
                'title': 'Чужий чат',
                'model': 'llama3:latest',
                'workspace': self.ws_other.id,
                'messages': [{'role': 'user', 'content': 'Привіт'}],
            },
            format='json',
        )
        self.assertEqual(forbidden_create.status_code, status.HTTP_403_FORBIDDEN)
