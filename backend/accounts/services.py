"""Account services."""
import logging

from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework_simplejwt.token_blacklist.models import (
    BlacklistedToken,
    OutstandingToken,
)

from .models import ApiKey

logger = logging.getLogger(__name__)


def ensure_api_key(user):
    """Create API key for user if missing; return raw key or None."""
    if ApiKey.objects.filter(user=user).exists():
        return None
    try:
        raw_key, _ = ApiKey.create_for_user(user)
        return raw_key
    except IntegrityError as exc:
        # Паралельний create виграв гонку — ключ уже є.
        logger.debug('Concurrent API key creation for user %s: %s', getattr(user, 'pk', None), exc)
        return None


def create_api_key(user):
    """Always create a new API key for user."""
    raw_key, _ = ApiKey.create_for_user(user)
    return raw_key


def rotate_api_key(user):
    """Replace existing API key for user atomically and return (raw_key, token_prefix)."""
    user_model = get_user_model()
    with transaction.atomic():
        locked_user = user_model.objects.select_for_update().get(pk=user.pk)
        ApiKey.objects.filter(user=locked_user).delete()
        raw_key, api_key = ApiKey.create_for_user(locked_user)
    return raw_key, api_key.key_prefix


def revoke_user_refresh_tokens(user):
    """Blacklist all non-expired refresh tokens for the user in O(1) queries."""
    token_ids = list(
        OutstandingToken.objects.filter(
            user=user,
            expires_at__gt=timezone.now(),
        ).values_list('id', flat=True),
    )
    if token_ids:
        BlacklistedToken.objects.bulk_create(
            [BlacklistedToken(token_id=tid) for tid in token_ids],
            ignore_conflicts=True,
        )
