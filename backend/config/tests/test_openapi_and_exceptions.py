"""Tests for OpenAPI schema endpoints, route deduplication, and unified exception handler."""
from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.test import APITestCase

from config.exceptions import api_exception_handler

User = get_user_model()


class OpenApiSchemaTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='schema_user', password='password123')
        self.admin = User.objects.create_superuser(
            username='schema_admin',
            email='schema@example.com',
            password='password123',
        )

    def test_schema_requires_admin_user(self):
        url = reverse('api_schema')
        anon_res = self.client.get(url)
        self.assertEqual(anon_res.status_code, status.HTTP_401_UNAUTHORIZED)

        self.client.force_authenticate(user=self.user)
        user_res = self.client.get(url)
        self.assertEqual(user_res.status_code, status.HTTP_403_FORBIDDEN)

    def test_admin_can_fetch_openapi_schema_without_duplicate_telegram_bots(self):
        self.client.force_authenticate(user=self.admin)
        res = self.client.get(reverse('api_schema'), {'format': 'json'})
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        schema = res.json()
        self.assertTrue(str(schema.get('openapi', '')).startswith('3.0'))
        paths = schema.get('paths', {})
        self.assertIn('/api/telegram-bots/', paths)
        self.assertNotIn('/api/workspaces/telegram-bots/', paths)

    def test_docs_and_redoc_render_for_admin(self):
        self.client.force_authenticate(user=self.admin)
        docs_res = self.client.get(reverse('api_docs'))
        redoc_res = self.client.get(reverse('api_redoc'))
        self.assertEqual(docs_res.status_code, status.HTTP_200_OK)
        self.assertEqual(redoc_res.status_code, status.HTTP_200_OK)


class ApiExceptionHandlerTests(APITestCase):
    def test_mirrors_detail_to_error_on_drf_exception(self):
        response = api_exception_handler(PermissionDenied('Доступ заборонено'), {})
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(response.data['detail'], 'Доступ заборонено')
        self.assertEqual(response.data['error'], 'Доступ заборонено')

    def test_preserves_field_validation_errors_without_synthesizing_detail(self):
        response = api_exception_handler(ValidationError({'name': ['Обовʼязкове поле']}), {})
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('name', response.data)
        self.assertNotIn('detail', response.data)
        self.assertNotIn('error', response.data)
