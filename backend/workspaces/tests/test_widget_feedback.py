"""
Unit-тести WidgetFeedbackView та course-scope ACL (JSON API).

PEP 8: імпорти згруповані, довгі рядки розбиті, docstrings українською.
"""
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from chats.models import WorkspaceChatLog
from workspaces.models import WidgetToken, Workspace
from workspaces.widget_auth import sign_widget_feedback_token


class WidgetFeedbackApiTests(APITestCase):
    """Feedback 👍/👎 через Widget-Token."""

    def setUp(self):
        self.workspace = Workspace.objects.create(
            name='Feedback WS',
            model_names=['llama3'],
        )
        self.other = Workspace.objects.create(
            name='Other WS',
            model_names=['llama3'],
        )
        self.raw, self.token = WidgetToken.create_for_workspace(
            self.workspace,
            label='embed',
        )
        self.log = WorkspaceChatLog.objects.create(
            sent_by='widget',
            channel='widget',
            workspace=self.workspace,
            prompt='Питання',
            response='Відповідь',
        )
        self.web_log = WorkspaceChatLog.objects.create(
            sent_by='student1',
            channel='web',
            workspace=self.workspace,
            prompt='Приватне веб-питання',
            response='Приватна веб-відповідь',
        )
        self.other_log = WorkspaceChatLog.objects.create(
            sent_by='widget',
            channel='widget',
            workspace=self.other,
            prompt='Чуже',
            response='Чуже',
        )
        self.feedback_token = sign_widget_feedback_token(
            self.log.pk,
            self.workspace.pk,
        )
        self.url = reverse(
            'widget_chat_log_feedback',
            kwargs={'log_id': self.log.pk},
        )

    def _auth(self):
        return {'HTTP_AUTHORIZATION': f'Widget-Token {self.raw}'}

    def test_feedback_up_returns_json(self):
        """Успішний feedback повертає мінімальний JSON без витоку prompt/response."""
        response = self.client.post(
            self.url,
            {'feedback': 'up', 'feedback_token': self.feedback_token},
            format='json',
            **self._auth(),
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(
            response.data,
            {'id': self.log.pk, 'feedback': 'up', 'needs_handoff': False},
        )
        self.assertNotIn('prompt', response.data)
        self.assertNotIn('response', response.data)
        self.assertNotIn('sent_by', response.data)
        self.log.refresh_from_db()

    def test_feedback_requires_valid_signed_token_and_non_empty_payload(self):
        """Без/з підробленим feedback_token → 403; порожній payload → 400."""
        missing_token_resp = self.client.post(
            self.url,
            {'feedback': 'up'},
            format='json',
            **self._auth(),
        )
        self.assertEqual(missing_token_resp.status_code, status.HTTP_403_FORBIDDEN)

        forged_token_resp = self.client.post(
            self.url,
            {'feedback': 'up', 'feedback_token': 'forged:token'},
            format='json',
            **self._auth(),
        )
        self.assertEqual(forged_token_resp.status_code, status.HTTP_403_FORBIDDEN)

        empty_body_resp = self.client.post(
            self.url,
            {'feedback_token': self.feedback_token},
            format='json',
            **self._auth(),
        )
        self.assertEqual(empty_body_resp.status_code, status.HTTP_400_BAD_REQUEST)

    def test_widget_cannot_access_web_channel_log_in_same_workspace(self):
        """Навіть із підписаним токеном widget-endpoint не приймає логи каналу web."""
        web_token = sign_widget_feedback_token(self.web_log.pk, self.workspace.pk)
        url = reverse(
            'widget_chat_log_feedback',
            kwargs={'log_id': self.web_log.pk},
        )
        response = self.client.post(
            url,
            {'feedback': 'down', 'feedback_token': web_token},
            format='json',
            **self._auth(),
        )
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.web_log.refresh_from_db()
        self.assertEqual(self.web_log.feedback, '')

    def test_feedback_database_error_returns_500(self):
        """DatabaseError при збереженні відгуку повертає 500 та логується."""
        from unittest.mock import patch

        from django.db import DatabaseError

        with patch(
            'chats.feedback.save_log_feedback',
            side_effect=DatabaseError('DB write error'),
        ):
            response = self.client.post(
                self.url,
                {'feedback': 'up', 'feedback_token': self.feedback_token},
                format='json',
                **self._auth(),
            )
        self.assertEqual(response.status_code, status.HTTP_500_INTERNAL_SERVER_ERROR)
        self.assertIn('error', response.data)
        self.log.refresh_from_db()
        self.assertEqual(self.log.feedback, '')

    def test_invalid_feedback_returns_400_json(self):
        """Невалідний feedback → 400 з JSON error."""
        response = self.client.post(
            self.url,
            {'feedback': 'maybe', 'feedback_token': self.feedback_token},
            format='json',
            **self._auth(),
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('error', response.data)

    def test_foreign_workspace_log_forbidden(self):
        """Лог іншого workspace → 403/404 (без витоку)."""
        url = reverse(
            'widget_chat_log_feedback',
            kwargs={'log_id': self.other_log.pk},
        )
        forged_for_other = sign_widget_feedback_token(self.other_log.pk, self.other.pk)
        response = self.client.post(
            url,
            {'feedback': 'down', 'feedback_token': forged_for_other},
            format='json',
            **self._auth(),
        )
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_missing_log_returns_404(self):
        """Неіснуючий log_id → 404 JSON."""
        url = reverse(
            'widget_chat_log_feedback',
            kwargs={'log_id': 999999},
        )
        missing_token = sign_widget_feedback_token(999999, self.workspace.pk)
        response = self.client.post(
            url,
            {'feedback': 'up', 'feedback_token': missing_token},
            format='json',
            **self._auth(),
        )
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_unauthenticated_rejected(self):
        """Без Widget-Token → 401/403."""
        response = self.client.post(
            self.url,
            {'feedback': 'up'},
            format='json',
        )
        self.assertIn(
            response.status_code,
            (status.HTTP_401_UNAUTHORIZED, status.HTTP_403_FORBIDDEN),
        )


class WidgetConfigJsonTests(APITestCase):
    """Конфіг віджета завжди JSON."""

    def setUp(self):
        self.workspace = Workspace.objects.create(
            name='Cfg WS',
            model_names=['llama3'],
            meilisearch_course_id='course-v1:ORG+WS+1',
        )
        self.raw, _token = WidgetToken.create_for_workspace(
            self.workspace,
            label='cfg',
            openedx_course_id='course-v1:ORG+TOKEN+1',
        )

    def test_config_prefers_token_course_id(self):
        """openedx_course_id у JSON береться з token, потім workspace."""
        response = self.client.get(
            reverse('widget_config'),
            HTTP_AUTHORIZATION=f'Widget-Token {self.raw}',
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(
            response.data['openedx_course_id'],
            'course-v1:ORG+TOKEN+1',
        )
