"""Tests for greeting and FAQ fields in GET /api/workspaces/my/."""
from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from workspaces.models import Workspace

User = get_user_model()


class MyWorkspacesFaqTests(APITestCase):
    """Перевірка передачі привітання та FAQ у WorkspaceBriefSerializer."""

    def setUp(self):
        self.user = User.objects.create_user(
            username='student_ua',
            password='password123',
        )
        self.admin = User.objects.create_user(
            username='admin_ua',
            password='password123',
            is_staff=True,
        )
        self.assigned_ws = Workspace.objects.create(
            name='Python 101',
            model_names=['llama3.2:latest'],
            embed_greeting='  Вітаю на курсі Python!  ',
            embed_faq_questions=[
                '  Як здати проєкт?  ',
                '',
                'Як здати проєкт?',
                None,
                123,
                {'bad': True},
                'Питання 2',
                'Питання 3',
                'Питання 4',
                'Питання 5',
                'Питання 6',
                'Питання 7',
                'Питання 8',
                'Питання 9 понад ліміт',
            ],
        )
        self.assigned_ws.users.add(self.user)

        self.unassigned_ws = Workspace.objects.create(
            name='Інший курс',
            model_names=['llama3.2:latest'],
            embed_greeting='',
            embed_faq_questions=[],
        )

    def test_assigned_user_receives_normalized_greeting_and_faq(self):
        self.client.force_authenticate(user=self.user)
        response = self.client.get(reverse('workspace_my'))

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)
        item = response.data[0]
        self.assertEqual(item['id'], self.assigned_ws.id)
        self.assertEqual(item['embed_greeting'], 'Вітаю на курсі Python!')
        self.assertEqual(
            item['embed_faq_questions'],
            [
                'Як здати проєкт?',
                'Питання 2',
                'Питання 3',
                'Питання 4',
                'Питання 5',
                'Питання 6',
                'Питання 7',
                'Питання 8',
            ],
        )

    def test_admin_receives_empty_defaults_and_handles_non_list_faq(self):
        Workspace.objects.filter(id=self.unassigned_ws.id).update(
            embed_faq_questions={'unexpected': 'dict'},
        )

        self.client.force_authenticate(user=self.admin)
        response = self.client.get(reverse('workspace_my'))

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        by_id = {ws['id']: ws for ws in response.data}
        unassigned = by_id[self.unassigned_ws.id]
        self.assertEqual(unassigned['embed_greeting'], '')
        self.assertEqual(unassigned['embed_faq_questions'], [])

    def test_workspace_serializer_still_rejects_non_string_faq_item(self):
        self.client.force_authenticate(user=self.admin)
        url = reverse('workspace_detail', args=[self.unassigned_ws.id])
        response = self.client.patch(
            url,
            {'embed_faq_questions': ['Валідне', 123]},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('embed_faq_questions', response.data)
