"""Views for authentication and user management."""
import logging

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db.models import Exists, OuterRef
from rest_framework import generics, permissions, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView

from config.http_utils import as_dict_payload, as_trimmed_str
from config.pagination import OptionalLimitOffsetPagination
from workspaces.models import Workspace

from .serializers import (
    AdminCreateUserSerializer,
    AdminUpdateUserSerializer,
    ChangePasswordSerializer,
    RegisterSerializer,
    UserCreateResponseSerializer,
    UserSerializer,
)
from .services import rotate_api_key
from .throttling import ClientIPScopedRateThrottle

User = get_user_model()
logger = logging.getLogger(__name__)


class AuthConfigView(APIView):
    """Public auth settings for the frontend."""

    permission_classes = (permissions.AllowAny,)

    def get(self, request):
        return Response({'allow_registration': settings.ALLOW_REGISTRATION})


class RegisterView(generics.CreateAPIView):
    """Public user registration."""

    queryset = User.objects.all()
    serializer_class = RegisterSerializer
    permission_classes = (permissions.AllowAny,)
    throttle_classes = (ClientIPScopedRateThrottle,)
    throttle_scope = 'auth_register'

    def create(self, request, *args, **kwargs):
        if not settings.ALLOW_REGISTRATION:
            raise PermissionDenied('Реєстрація вимкнена')

        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        logger.info('User registered: user_id=%s', user.pk)
        data = UserCreateResponseSerializer(user).data
        data['api_key'] = user._created_api_key
        return Response(data, status=status.HTTP_201_CREATED)


class CurrentUserView(APIView):
    """Return authenticated user profile."""

    def get(self, request):
        user = (
            User.objects.select_related('api_key')
            .annotate(
                is_curator_annotated=Exists(
                    Workspace.curators.through.objects.filter(user_id=OuterRef('pk')),
                ),
            )
            .filter(pk=request.user.pk)
            .first()
        ) or request.user
        serializer = UserSerializer(user)
        return Response(serializer.data)


class ChangePasswordView(APIView):
    """Change password for the current user."""

    permission_classes = (permissions.IsAuthenticated,)
    throttle_classes = (ClientIPScopedRateThrottle,)
    throttle_scope = 'auth_password'

    def post(self, request):
        serializer = ChangePasswordSerializer(
            data=request.data,
            context={'request': request},
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        logger.info('Password changed: user_id=%s', request.user.pk)
        return Response({'detail': 'Пароль змінено'})


class RotateApiKeyView(APIView):
    """Rotate API key for the current user."""

    permission_classes = (permissions.IsAuthenticated,)
    throttle_classes = (ClientIPScopedRateThrottle,)
    throttle_scope = 'auth_password'

    def post(self, request):
        raw_key, key_prefix = rotate_api_key(request.user)
        logger.info('API key rotated: user_id=%s', request.user.pk)
        return Response({'api_key': raw_key, 'api_key_prefix': key_prefix})


class UserListCreateView(generics.ListCreateAPIView):
    """List users or create new user (admin only)."""

    queryset = (
        User.objects.select_related('api_key')
        .annotate(
            is_curator_annotated=Exists(
                Workspace.curators.through.objects.filter(user_id=OuterRef('pk')),
            ),
        )
        .all()
        .order_by('username')
    )
    permission_classes = (permissions.IsAdminUser,)
    pagination_class = OptionalLimitOffsetPagination

    def get_serializer_class(self):
        if self.request.method == 'POST':
            return AdminCreateUserSerializer
        return UserSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        data = UserCreateResponseSerializer(user).data
        data['api_key'] = user._created_api_key
        return Response(data, status=status.HTTP_201_CREATED)


class UserDetailView(generics.RetrieveUpdateDestroyAPIView):
    """Get, update or delete user (admin only)."""

    queryset = (
        User.objects.select_related('api_key')
        .annotate(
            is_curator_annotated=Exists(
                Workspace.curators.through.objects.filter(user_id=OuterRef('pk')),
            ),
        )
        .all()
    )
    permission_classes = (permissions.IsAdminUser,)
    lookup_url_kwarg = 'user_id'

    def get_serializer_class(self):
        if self.request.method in ('PUT', 'PATCH'):
            return AdminUpdateUserSerializer
        return UserSerializer

    def perform_update(self, serializer):
        from django.db import transaction

        instance = serializer.instance
        new_is_staff = serializer.validated_data.get('is_staff')
        new_is_active = serializer.validated_data.get('is_active')

        if instance.pk == self.request.user.pk and new_is_staff is False:
            raise ValidationError(
                'Не можна зняти права адміністратора з власного облікового запису',
            )

        with transaction.atomic():
            if instance.is_superuser and (
                new_is_staff is False or new_is_active is False
            ):
                active_staff_superusers = list(
                    User.objects.select_for_update()
                    .filter(is_superuser=True, is_staff=True, is_active=True)
                    .values_list('pk', flat=True)
                )
                remaining = [
                    pk for pk in active_staff_superusers if pk != instance.pk
                ]
                if not remaining:
                    raise ValidationError(
                        'Не можна зняти права останнього суперкористувача',
                    )

            serializer.save()
            logger.info(
                'Admin updated user: actor_id=%s target_user_id=%s',
                self.request.user.pk,
                instance.pk,
            )

    def perform_destroy(self, instance):
        from django.db import transaction

        if instance.pk == self.request.user.pk:
            raise ValidationError('Не можна видалити власний обліковий запис')

        with transaction.atomic():
            if instance.is_superuser:
                active_staff_superusers = list(
                    User.objects.select_for_update()
                    .filter(is_superuser=True, is_staff=True, is_active=True)
                    .values_list('pk', flat=True)
                )
                remaining = [
                    pk for pk in active_staff_superusers if pk != instance.pk
                ]
                if not remaining:
                    raise ValidationError(
                        'Не можна видалити останнього суперкористувача',
                    )

            target_pk = instance.pk
            instance.delete()
            logger.info(
                'Admin deleted user: actor_id=%s target_user_id=%s',
                self.request.user.pk,
                target_pk,
            )


class CustomTokenObtainPairView(TokenObtainPairView):
    """JWT login with user info in response."""

    throttle_classes = (ClientIPScopedRateThrottle,)
    throttle_scope = 'auth_login'

    def post(self, request, *args, **kwargs):
        from rest_framework.exceptions import AuthenticationFailed
        from rest_framework_simplejwt.exceptions import InvalidToken

        payload = as_dict_payload(request.data)
        raw_username = as_trimmed_str(payload, 'username') if payload is not None else None
        username = raw_username or ''
        try:
            response = super().post(request, *args, **kwargs)
        except (AuthenticationFailed, InvalidToken, ValidationError) as exc:
            logger.warning('Login failed: status=%s', getattr(exc, 'status_code', 401))
            raise

        if response.status_code == 200:
            try:
                user = (
                    User.objects.select_related('api_key')
                    .annotate(
                        is_curator_annotated=Exists(
                            Workspace.curators.through.objects.filter(user_id=OuterRef('pk')),
                        ),
                    )
                    .get(username=username)
                )
                logger.info('Login success: user_id=%s', user.pk)
                response.data['user'] = UserSerializer(user).data
            except User.DoesNotExist as exc:
                logger.warning('User logged in but User object lookup failed: %s', exc)
        return response


class LogoutView(APIView):
    """Blacklist refresh token on user logout."""

    permission_classes = (permissions.IsAuthenticated,)

    def post(self, request):
        payload = as_dict_payload(request.data)
        if payload is None:
            return Response(
                {'error': 'Некоректний формат запиту'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        refresh = as_trimmed_str(payload, 'refresh')
        if refresh is None:
            return Response(
                {'error': 'Параметр refresh має бути рядком'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if refresh:
            try:
                token = RefreshToken(refresh)
                token_user_id = token.get('user_id')
                if token_user_id is not None and str(token_user_id) == str(request.user.id):
                    token.blacklist()
                else:
                    logger.warning(
                        'Logout token user mismatch: token_user=%s request_user=%s',
                        token_user_id,
                        request.user.id,
                    )
            except TokenError as exc:
                logger.debug('Logout token blacklist skipped: %s', exc)
        return Response({'detail': 'Вихід виконано'})


class ThrottledTokenRefreshView(TokenRefreshView):
    """JWT token refresh with IP-scoped rate limiting."""

    throttle_classes = (ClientIPScopedRateThrottle,)
    throttle_scope = 'auth_refresh'
