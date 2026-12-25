"""
Шифрування чутливих полів workspace (API keys) at rest.

Використовує Fernet з ключем, похідним від FIELD_ENCRYPTION_KEY або
DJANGO_SECRET_KEY. Нові значення шифруються через HKDF (префікс enc:v2:),
із підтримкою розшифрування legacy enc:v1: (SHA-256) та plaintext.
"""
import base64
import hashlib
import logging

from django.conf import settings

logger = logging.getLogger(__name__)

# Префікси ciphertext у БД — щоб відрізняти версії KDF та legacy plaintext.
_ENC_PREFIX_V1 = 'enc:v1:'
_ENC_PREFIX_V2 = 'enc:v2:'
_HKDF_SALT_V2 = b'zrozumiloai-field-enc-salt-v2'
_HKDF_INFO_V2 = b'zrozumiloai.field-encryption.v2'


class SecretDecryptionError(Exception):
    """Не вдалося розшифрувати збережений секрет (невалідний токен або ключ)."""


def _raw_secret_bytes() -> bytes:
    return (
        getattr(settings, 'FIELD_ENCRYPTION_KEY', '')
        or settings.SECRET_KEY
        or ''
    ).encode('utf-8')


def _fernet_v1():
    """Побудувати legacy v1 Fernet (unsalted SHA-256) для читання старих записів."""
    try:
        from cryptography.fernet import Fernet
    except ImportError as exc:
        raise RuntimeError(
            'Пакет cryptography обовʼязковий для шифрування ключів workspace',
        ) from exc

    digest = hashlib.sha256(_raw_secret_bytes()).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _fernet_v2():
    """Побудувати v2 Fernet з HKDF-SHA256 та domain separation."""
    try:
        from cryptography.fernet import Fernet
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.kdf.hkdf import HKDF
    except ImportError as exc:
        raise RuntimeError(
            'Пакет cryptography обовʼязковий для шифрування ключів workspace',
        ) from exc

    key_bytes = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=_HKDF_SALT_V2,
        info=_HKDF_INFO_V2,
    ).derive(_raw_secret_bytes())
    return Fernet(base64.urlsafe_b64encode(key_bytes))


def encrypt_secret(value):
    """
    Зашифрувати рядок для збереження у БД (enc:v2:).

    Порожній рядок лишається порожнім (ключ «очищено»).
    """
    if value is None:
        return ''
    text = str(value).strip()
    if not text:
        return ''
    if text.startswith((_ENC_PREFIX_V1, _ENC_PREFIX_V2)):
        return text
    try:
        token = _fernet_v2().encrypt(text.encode('utf-8')).decode('ascii')
        return f'{_ENC_PREFIX_V2}{token}'
    except Exception as exc:
        logger.error('encrypt_secret failed: %s', exc)
        raise


def decrypt_secret(value):
    """
    Розшифрувати значення з БД.

    Legacy plaintext (без префікса) повертається як є.
    При невалідному ciphertext або ключі піднімає SecretDecryptionError.
    """
    if value is None:
        return ''
    text = str(value)
    if not text:
        return ''
    if text.startswith(_ENC_PREFIX_V2):
        token = text[len(_ENC_PREFIX_V2):]
        fernet_fn = _fernet_v2
    elif text.startswith(_ENC_PREFIX_V1):
        token = text[len(_ENC_PREFIX_V1):]
        fernet_fn = _fernet_v1
    else:
        return text

    try:
        return fernet_fn().decrypt(token.encode('ascii')).decode('utf-8')
    except Exception as exc:
        logger.error('decrypt_secret failed: %s', exc, exc_info=True)
        raise SecretDecryptionError('Не вдалося розшифрувати секрет') from exc
