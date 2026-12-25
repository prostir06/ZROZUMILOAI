"""Unit-тести шифрування секретів workspace."""
from unittest.mock import patch

from django.test import SimpleTestCase, override_settings

from workspaces.crypto import SecretDecryptionError, _fernet_v1, decrypt_secret, encrypt_secret


@override_settings(SECRET_KEY='test-secret-key-for-fernet', FIELD_ENCRYPTION_KEY='')
class WorkspaceCryptoTests(SimpleTestCase):
    """Fernet v2 (HKDF), v1 backward-compat та legacy plaintext."""

    def test_encrypt_decrypt_roundtrip_v2(self):
        cipher = encrypt_secret('my-api-key')
        self.assertTrue(cipher.startswith('enc:v2:'))
        self.assertEqual(decrypt_secret(cipher), 'my-api-key')

    def test_decrypt_legacy_v1_cipher(self):
        token_v1 = _fernet_v1().encrypt(b'legacy-v1-secret').decode('ascii')
        self.assertEqual(decrypt_secret(f'enc:v1:{token_v1}'), 'legacy-v1-secret')

    def test_empty_stays_empty(self):
        self.assertEqual(encrypt_secret(''), '')
        self.assertEqual(decrypt_secret(''), '')

    def test_legacy_plaintext_passthrough(self):
        self.assertEqual(decrypt_secret('plain-legacy'), 'plain-legacy')

    def test_double_encrypt_noop(self):
        first = encrypt_secret('abc')
        second = encrypt_secret(first)
        self.assertEqual(first, second)

    def test_decrypt_invalid_token_logs_with_exc_info_and_raises(self):
        """Невалідний зашифрований токен логується з деталями та піднімає SecretDecryptionError."""
        with patch('workspaces.crypto.logger.error') as mock_log:
            with self.assertRaises(SecretDecryptionError):
                decrypt_secret('enc:v2:invalid-token-payload')
            mock_log.assert_called_once()
            self.assertIn('decrypt_secret failed', mock_log.call_args[0][0])
            self.assertTrue(mock_log.call_args[1].get('exc_info'))

    def test_telegram_bot_get_token_logs_error_on_decryption_failure(self):
        from workspaces.models import TelegramBot

        bot = TelegramBot(pk=99, name='BadTokenBot', encrypted_token='enc:v2:corrupted')
        with self.assertLogs('workspaces.models', level='ERROR') as cm:
            token = bot.get_token()
        self.assertEqual(token, '')
        self.assertTrue(any('Failed to decrypt token for TelegramBot id=99' in m for m in cm.output))
