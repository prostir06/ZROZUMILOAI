"""Account services."""
import logging

from django.db import IntegrityError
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
    """Replace existing API key for user and return (raw_key, token_prefix)."""
    ApiKey.objects.filter(user=user).delete()
    raw_key, api_key = ApiKey.create_for_user(user)
    return raw_key, api_key.key_prefix


def revoke_user_refresh_tokens(user):
    """Blacklist all non-expired refresh tokens for the user."""
    try:
        tokens = OutstandingToken.objects.filter(
            user=user,
            expires_at__gt=timezone.now(),
        )
        for token in tokens:
            BlacklistedToken.objects.get_or_create(token=token)
    except Exception as exc:
        logger.warning(
            'Failed to revoke refresh tokens for user %s: %s',
            getattr(user, 'pk', None),
            exc,
        )
