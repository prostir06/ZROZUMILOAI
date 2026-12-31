"""API-тести backups: list ACL і path traversal на download."""
from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

User = get_user_model()


class BackupApiAclTests(APITestCase):
    """Backups лише для admin."""

    def setUp(self):
        from django.core.cache import cache

        cache.clear()
        self.admin = User.objects.create_user(
            username='admin_bak',
            password='pass',
            is_staff=True,
        )
        self.user = User.objects.create_user(username='user_bak', password='pass')
        self.list_url = reverse('backup_list_create')

    def test_list_requires_admin(self):
        self.client.force_authenticate(user=self.user)
        response = self.client.get(self.list_url)
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_admin_lists_backups(self):
        self.client.force_authenticate(user=self.admin)
        response = self.client.get(self.list_url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn('backups', response.data)

    def test_download_path_traversal_rejected(self):
        self.client.force_authenticate(user=self.admin)
        # URL converter не приймає «/»; перевіряємо encoded traversal.
        response = self.client.get('/api/backups/..%2Fsecrets.sql/download/')
        self.assertIn(
            response.status_code,
            (status.HTTP_404_NOT_FOUND, status.HTTP_400_BAD_REQUEST),
        )

    def test_download_missing_file_404(self):
        self.client.force_authenticate(user=self.admin)
        url = reverse(
            'backup_download',
            kwargs={'filename': 'missing_backup.sql'},
        )
        response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_download_value_error_returns_400(self):
        """ValueError на get_backup_path повертає 400 Bad Request."""
        from unittest.mock import patch
        self.client.force_authenticate(user=self.admin)
        url = reverse(
            'backup_download',
            kwargs={'filename': 'bad_backup.sql'},
        )
        with patch(
            'backups.views.BackupService.get_backup_path',
            side_effect=ValueError('Path traversal forbidden'),
        ):
            response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('error', response.data)

    def test_delete_value_error_returns_400(self):
        """ValueError на delete_backup повертає 400 Bad Request."""
        from unittest.mock import patch
        self.client.force_authenticate(user=self.admin)
        url = reverse(
            'backup_delete',
            kwargs={'filename': 'bad_backup.sql'},
        )
        with patch(
            'backups.views.BackupService.delete_backup',
            side_effect=ValueError('Path traversal forbidden'),
        ):
            response = self.client.delete(url)
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('error', response.data)

    def test_delete_os_error_returns_500(self):
        """OSError на delete_backup повертає 500 та логується."""
        from unittest.mock import patch
        self.client.force_authenticate(user=self.admin)
        url = reverse(
            'backup_delete',
            kwargs={'filename': 'test.sql'},
        )
        with patch(
            'backups.views.BackupService.delete_backup',
            side_effect=OSError('Permission denied'),
        ):
            response = self.client.delete(url)
        self.assertEqual(
            response.status_code,
            status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    def test_backup_service_init_permission_error_returns_500(self):
        """PermissionError при ініціалізації BackupService повертає 500 JSON у sync-view."""
        from unittest.mock import patch

        self.client.force_authenticate(user=self.admin)
        download_url = reverse('backup_download', kwargs={'filename': 'test.sql'})
        delete_url = reverse('backup_delete', kwargs={'filename': 'test.sql'})

        with patch('backups.views.BackupService', side_effect=PermissionError('denied')):
            resp_get = self.client.get(self.list_url)
            resp_dl = self.client.get(download_url)
            resp_del = self.client.delete(delete_url)

        for resp in (resp_get, resp_dl, resp_del):
            self.assertEqual(resp.status_code, status.HTTP_500_INTERNAL_SERVER_ERROR)
            self.assertIn('error', resp.data)

    def test_create_backup_returns_202_and_status_endpoint_polls(self):
        """POST /api/backups/ повертає 202 з task_id, а GET /api/backups/tasks/<uuid>/ — статус."""
        from unittest.mock import MagicMock, patch

        self.client.force_authenticate(user=self.admin)
        task_id = '11111111-1111-4111-8111-111111111111'
        missing_id = '22222222-2222-4222-8222-222222222222'
        fake_res = MagicMock()
        fake_res.id = task_id

        with patch('backups.views.create_manual_backup.delay', return_value=fake_res):
            resp_post = self.client.post(self.list_url)

        self.assertEqual(resp_post.status_code, status.HTTP_202_ACCEPTED)
        self.assertEqual(resp_post.data['task_id'], task_id)
        self.assertEqual(resp_post.data['status'], 'pending')

        status_url = reverse('backup_task_status', kwargs={'task_id': task_id})
        resp_status = self.client.get(status_url)
        self.assertEqual(resp_status.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_status.data['status'], 'pending')

        missing_url = reverse('backup_task_status', kwargs={'task_id': missing_id})
        resp_missing = self.client.get(missing_url)
        self.assertEqual(resp_missing.status_code, status.HTTP_404_NOT_FOUND)

        invalid_resp = self.client.get('/api/backups/tasks/not-a-uuid/')
        self.assertEqual(invalid_resp.status_code, status.HTTP_404_NOT_FOUND)

    def test_manual_backup_skips_when_shared_lock_is_held(self):
        """create_manual_backup не стартує, якщо спільний _BACKUP_LOCK_KEY вже зайнятий."""
        from django.core.cache import cache

        from backups.tasks import _BACKUP_LOCK_KEY, _backup_task_key, create_manual_backup

        cache.set(_BACKUP_LOCK_KEY, 'other-owner', timeout=60)
        with self.assertRaises(RuntimeError):
            create_manual_backup.apply(args=(), kwargs={'request_id': 'req-42'}, throw=True)
        # Замок чужого власника не затерто
        self.assertEqual(cache.get(_BACKUP_LOCK_KEY), 'other-owner')
        cache.delete(_BACKUP_LOCK_KEY)
        cache.delete(_backup_task_key('None'))


class BackupCrudRealTests(APITestCase):
    """Реальні CRUD-тести Backup API без моків BackupService."""

    def setUp(self):
        from django.core.cache import cache

        cache.clear()
        self.admin = User.objects.create_user(
            username='admin_bak_crud',
            password='pass',
            is_staff=True,
        )
        self.user = User.objects.create_user(username='user_bak_crud', password='pass')
        self.list_url = reverse('backup_list_create')

    def test_non_admin_forbidden_on_create_download_delete(self):
        self.client.force_authenticate(user=self.user)
        self.assertEqual(self.client.post(self.list_url).status_code, status.HTTP_403_FORBIDDEN)
        dl_url = reverse('backup_download', kwargs={'filename': 'any.tar.gz'})
        del_url = reverse('backup_delete', kwargs={'filename': 'any.tar.gz'})
        self.assertEqual(self.client.get(dl_url).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.delete(del_url).status_code, status.HTTP_403_FORBIDDEN)

    def test_admin_create_download_and_delete_real_backup(self):
        import tempfile
        from unittest.mock import patch

        from django.test import override_settings

        from backups.services import BackupService

        with tempfile.TemporaryDirectory() as tmp_dir:
            with (
                override_settings(
                    BACKUP_DIR=tmp_dir,
                    MEDIA_ROOT=tmp_dir,
                    CELERY_TASK_ALWAYS_EAGER=True,
                ),
                patch.object(
                    BackupService,
                    '_dump_postgresql',
                    side_effect=lambda p: p.write_text('-- pg dump\n', encoding='utf-8'),
                ),
                patch.object(
                    BackupService,
                    '_dump_sqlite',
                    side_effect=lambda p: p.write_bytes(b'SQLite format 3\x00'),
                ),
            ):
                self.client.force_authenticate(user=self.admin)

                create_resp = self.client.post(self.list_url, {}, format='json')
                self.assertEqual(create_resp.status_code, status.HTTP_202_ACCEPTED)
                self.assertEqual(create_resp.data['status'], 'completed')
                filename = create_resp.data['result']['filename']
                self.assertTrue(filename.endswith('.tar.gz'))

                dl_url = reverse('backup_download', kwargs={'filename': filename})
                dl_resp = self.client.get(dl_url)
                self.assertEqual(dl_resp.status_code, status.HTTP_200_OK)
                payload = b''.join(dl_resp.streaming_content)
                self.assertTrue(payload.startswith(b'\x1f\x8b'))
                if getattr(dl_resp, 'file_to_stream', None):
                    dl_resp.file_to_stream.close()

                del_url = reverse('backup_delete', kwargs={'filename': filename})
                del_resp = self.client.delete(del_url)
                self.assertEqual(del_resp.status_code, status.HTTP_200_OK)

                self.assertEqual(self.client.get(dl_url).status_code, status.HTTP_404_NOT_FOUND)

    def test_unmocked_invalid_filename_returns_400(self):
        import tempfile

        from django.test import override_settings

        with tempfile.TemporaryDirectory() as tmp_dir:
            with override_settings(BACKUP_DIR=tmp_dir):
                self.client.force_authenticate(user=self.admin)
                del_url = reverse('backup_delete', kwargs={'filename': 'bad_extension.txt'})
                resp = self.client.delete(del_url)
                self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
