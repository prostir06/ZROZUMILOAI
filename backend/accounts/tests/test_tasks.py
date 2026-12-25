"""DB tests for accounts Celery tasks."""
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework_simplejwt.token_blacklist.models import OutstandingToken

from accounts.tasks import flush_expired_tokens

User = get_user_model()


class FlushExpiredTokensTaskTests(TestCase):
    """Verify flush_expired_tokens deletes expired rows and preserves active ones."""

    def test_flush_expired_tokens_deletes_only_expired(self):
        user = User.objects.create_user(username='tok_user', password='pass')
        now = timezone.now()
        expired = OutstandingToken.objects.create(
            user=user,
            jti='expired-jti-1',
            token='tok-exp',
            created_at=now - timedelta(days=10),
            expires_at=now - timedelta(days=1),
        )
        active = OutstandingToken.objects.create(
            user=user,
            jti='active-jti-1',
            token='tok-act',
            created_at=now,
            expires_at=now + timedelta(days=7),
        )

        flush_expired_tokens()

        self.assertFalse(OutstandingToken.objects.filter(pk=expired.pk).exists())
        self.assertTrue(OutstandingToken.objects.filter(pk=active.pk).exists())
