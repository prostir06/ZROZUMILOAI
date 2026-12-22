"""Authentication and permissions for widget tokens."""
import hmac

from django.contrib.auth.models import AnonymousUser
from django.core.signing import BadSignature, SignatureExpired, TimestampSigner
from drf_spectacular.extensions import OpenApiAuthenticationExtension
from rest_framework.authentication import BaseAuthentication
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.permissions import BasePermission

from .models import WidgetToken, hash_widget_token

WIDGET_FEEDBACK_SIGNER_SALT = 'zrozumiloai.widget.feedback'
WIDGET_FEEDBACK_MAX_AGE_SECONDS = 7 * 24 * 3600


def sign_widget_feedback_token(log_id, workspace_id):
    """Підписати токен для анонімного відгуку на конкретний лог віджета."""
    signer = TimestampSigner(salt=WIDGET_FEEDBACK_SIGNER_SALT)
    return signer.sign(f'{workspace_id}:{log_id}')


def verify_widget_feedback_token(raw_token, log_id, workspace_id):
    """Перевірити підпис та строк дії feedback_token для workspace_id:log_id."""
    if not isinstance(raw_token, str) or not raw_token:
        return False
    signer = TimestampSigner(salt=WIDGET_FEEDBACK_SIGNER_SALT)
    try:
        unsigned = signer.unsign(raw_token, max_age=WIDGET_FEEDBACK_MAX_AGE_SECONDS)
    except (BadSignature, SignatureExpired, TypeError, ValueError):
        return False
    expected = f'{workspace_id}:{log_id}'
    return hmac.compare_digest(unsigned, expected)


class WidgetTokenAuthentication(BaseAuthentication):
    """Authenticate embed requests using Authorization: Widget-Token <token>."""

    keyword = 'Widget-Token'

    def authenticate(self, request):
        auth_header = request.META.get('HTTP_AUTHORIZATION', '')
        if not auth_header.startswith(f'{self.keyword} '):
            return None

        key = auth_header[len(self.keyword) + 1:].strip()
        if not key:
            return None

        try:
            widget_token = WidgetToken.objects.select_related('workspace').get(
                token_hash=hash_widget_token(key),
            )
        except WidgetToken.DoesNotExist as exc:
            raise AuthenticationFailed('Невірний widget token') from exc

        if not widget_token.is_active:
            raise AuthenticationFailed('Widget token деактивовано')

        return AnonymousUser(), widget_token


class WidgetTokenPermission(BasePermission):
    """Allow access only with a valid widget token."""

    def has_permission(self, request, view):
        return (
            isinstance(getattr(request, 'auth', None), WidgetToken)
            and request.auth.is_active
        )


class WidgetTokenAuthenticationScheme(OpenApiAuthenticationExtension):
    """OpenAPI 3 security scheme for WidgetTokenAuthentication."""

    target_class = 'workspaces.widget_auth.WidgetTokenAuthentication'
    name = 'WidgetTokenAuth'

    def get_security_definition(self, auto_schema):
        return {
            'type': 'apiKey',
            'in': 'header',
            'name': 'Authorization',
            'description': 'Widget token in format: Widget-Token <token>',
        }
