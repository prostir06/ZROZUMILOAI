"""
Subprocess-тести fail-fast перевірки секретів при DJANGO_DEBUG=False.
"""
import os
import subprocess
import sys
from pathlib import Path

from django.test import SimpleTestCase

BACKEND_DIR = Path(__file__).resolve().parents[2]


def _import_settings_subprocess(extra_env: dict) -> subprocess.CompletedProcess:
    env = os.environ.copy()
    env.update({
        'DJANGO_DEBUG': 'False',
        'USE_SQLITE': 'True',
        'DJANGO_ALLOWED_HOSTS': 'localhost',
    })
    env.update(extra_env)
    return subprocess.run(
        [sys.executable, '-c', 'import config.settings'],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
    )


class ProdSecretsFailFastTests(SimpleTestCase):
    """Реальний імпорт config.settings при DEBUG=False має падати на слабких ключах."""

    def test_fails_when_secret_key_is_insecure_or_short(self):
        for bad_secret in (
            'django-insecure-change-me-in-production',
            'zrozumiloai-docker-dev-secret-change-me',
            'short-secret-key',
        ):
            proc = _import_settings_subprocess({
                'DJANGO_SECRET_KEY': bad_secret,
                'FIELD_ENCRYPTION_KEY': 'A' * 40 + 'valid-random-fernet-seed-1234',
            })
            self.assertNotEqual(proc.returncode, 0, f'Expected failure for {bad_secret!r}')
            self.assertIn('ValueError', proc.stderr)

    def test_fails_when_field_encryption_key_missing_placeholder_or_short(self):
        valid_secret = 'x9K!mP2qR7vZ4nW8bT1yL6cD3fH5jS0aQ9uE'
        for bad_fek in ('', 'change-me-fernet-key-placeholder', 'short-key'):
            proc = _import_settings_subprocess({
                'DJANGO_SECRET_KEY': valid_secret,
                'FIELD_ENCRYPTION_KEY': bad_fek,
            })
            self.assertNotEqual(proc.returncode, 0, f'Expected failure for FEK {bad_fek!r}')
            self.assertIn('ValueError', proc.stderr)

    def test_succeeds_with_strong_secret_and_encryption_key(self):
        proc = _import_settings_subprocess({
            'DJANGO_SECRET_KEY': 'x9K!mP2qR7vZ4nW8bT1yL6cD3fH5jS0aQ9uE',
            'FIELD_ENCRYPTION_KEY': 'k8M#pQ3rT6vX9zB2nD5gJ8mP1sU4wY7aC0eH',
        })
        self.assertEqual(proc.returncode, 0, proc.stderr)
