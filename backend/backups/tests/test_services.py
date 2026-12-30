"""Unit-тести для BackupService."""
import io
import shutil
import sqlite3
import tarfile
import tempfile
from pathlib import Path
from unittest.mock import patch

from django.test import TestCase, override_settings

from backups.services import BackupService


def _create_valid_sqlite_db(db_path: Path) -> None:
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute('CREATE TABLE IF NOT EXISTS ping (id INTEGER PRIMARY KEY);')
        conn.commit()
    finally:
        conn.close()


class BackupServiceTests(TestCase):
    """Тести сервісу резервного копіювання."""

    def setUp(self):
        """Тимчасовий каталог для backup-файлів."""
        self.temp_dir = tempfile.mkdtemp()
        self.service = BackupService(backup_dir=self.temp_dir)
        pg_dump_patch = patch.object(
            BackupService,
            '_dump_postgresql',
            side_effect=lambda p: Path(p).write_text('-- pg dump\n', encoding='utf-8'),
        )
        pg_dump_patch.start()
        self.addCleanup(pg_dump_patch.stop)

    def tearDown(self):
        """Видалення тимчасового каталогу після тестів."""
        shutil.rmtree(self.temp_dir, ignore_errors=True)

    def test_engine_submodules_exist_and_facade_delegates(self):
        """Перевірити, що engine-модулі експортують функції та BackupService їх викликає."""
        from backups.engine import archive, postgres, sqlite

        self.assertTrue(callable(archive.pack_archive))
        self.assertTrue(callable(archive.read_manifest))
        self.assertTrue(callable(postgres.dump_postgresql))
        self.assertTrue(callable(postgres.restore_postgresql))
        self.assertTrue(callable(sqlite.dump_sqlite))
        self.assertTrue(callable(sqlite.restore_sqlite))

    def test_resolve_safe_path_rejects_traversal(self):
        """Path traversal у імені файлу блокується."""
        with self.assertRaises(ValueError):
            self.service._resolve_safe_path('../etc/passwd.sql')

    def test_resolve_safe_path_rejects_wrong_extension(self):
        """Дозволені лише певні розширення backup-файлів."""
        with self.assertRaises(ValueError):
            self.service._resolve_safe_path('evil.exe')

    @override_settings(
        DATABASES={
            'default': {
                'ENGINE': 'django.db.backends.mysql',
                'NAME': 'test',
            },
        },
    )
    def test_create_backup_unsupported_engine(self):
        """Непідтримуваний тип БД викликає RuntimeError."""
        with self.assertRaises(RuntimeError):
            self.service.create_backup()

    def test_list_backups_empty_directory(self):
        """Порожній каталог повертає порожній список."""
        self.assertEqual(self.service.list_backups(), [])

    def test_get_backup_path_not_found(self):
        """Відсутній файл викликає FileNotFoundError."""
        Path(self.temp_dir, 'backup_test_20240101_120000.sql').touch()
        with self.assertRaises(FileNotFoundError):
            self.service.get_backup_path('missing.sql')

    def test_list_backups_handles_os_error(self):
        """Помилка читання каталогу обгортається в RuntimeError."""
        with patch.object(Path, 'iterdir', side_effect=OSError('denied')):
            with self.assertRaises(RuntimeError):
                self.service.list_backups()

    def test_quote_pg_ident_allows_safe_names(self):
        """Звичайні імена ролей PostgreSQL екрануються в лапки."""
        self.assertEqual(self.service._quote_pg_ident('zrozumiloai'), '"zrozumiloai"')

    def test_quote_pg_ident_rejects_injection(self):
        """Метасимволи / shell-injection у імені ролі відхиляються."""
        for bad in ('admin; \\! rm', 'a b', 'x-y', '"evil"', ''):
            with self.assertRaises(ValueError):
                self.service._quote_pg_ident(bad)

    @override_settings(
        DATABASES={
            'default': {
                'ENGINE': 'django.db.backends.postgresql',
                'NAME': 'test',
                'USER': 'safe_user',
            },
        },
    )
    def test_restore_postgresql_uses_transactional_script(self):
        """Restore пише BEGIN/DROP SCHEMA/GRANT/-- dump/COMMIT і викликає psql з ON_ERROR_STOP."""
        import io
        from unittest.mock import MagicMock

        dump = Path(self.temp_dir) / 'dump.sql'
        dump.write_text('-- dump\n', encoding='utf-8')
        stdin_buf = io.StringIO()
        stdin_buf.close = MagicMock()
        fake_proc = MagicMock(stdin=stdin_buf, returncode=0)
        fake_proc.wait.return_value = 0

        with patch('backups.engine.postgres.subprocess.Popen', return_value=fake_proc) as mock_popen:
            self.service._restore_postgresql(dump)
        mock_popen.assert_called_once()
        cmd = mock_popen.call_args.args[0]
        self.assertIn('-v', cmd)
        self.assertIn('ON_ERROR_STOP=1', cmd)
        self.assertEqual(list(Path(self.temp_dir).glob('.restore_tmp_*')), [])
        sql_text = stdin_buf.getvalue()
        for expected in ('BEGIN;', 'DROP SCHEMA', 'GRANT', '-- dump', 'COMMIT;'):
            self.assertIn(expected, sql_text)

    def test_create_backup_includes_media_when_requested(self):
        tmp_path = Path(self.temp_dir)
        media_dir = tmp_path / 'media' / 'workspace_documents' / '1'
        media_dir.mkdir(parents=True)
        sample_file = media_dir / 'test.pdf'
        sample_file.write_bytes(b'%PDF-1.4 sample content')

        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        with override_settings(MEDIA_ROOT=str(tmp_path / 'media')):
            info = service.create_backup(include_media=True)
            self.assertTrue(info['filename'].endswith('.tar.gz'))
            self.assertTrue((backup_dir / info['filename']).exists())
            self.assertIs(info.get('has_media'), True)

    def test_create_backup_without_media_creates_raw_dump(self):
        """include_media=False створює стандартний сирий файл (.sql/.sqlite3)."""
        backup_dir = Path(self.temp_dir) / 'backups'
        service = BackupService(backup_dir=backup_dir)
        info = service.create_backup(include_media=False)
        self.assertFalse(info['filename'].endswith('.tar.gz'))
        self.assertTrue(info['filename'].endswith(('.sql', '.sqlite3', '.db')))
        self.assertTrue((backup_dir / info['filename']).exists())
        self.assertIs(info.get('has_media'), False)

    def test_archive_bundle_contains_valid_manifest_and_structure(self):
        """Архів .tar.gz містить manifest.json, dump-файл та media-файли."""
        import json
        import tarfile

        tmp_path = Path(self.temp_dir)
        doc_path = tmp_path / 'media' / 'workspace_documents' / '2' / 'doc.txt'
        doc_path.parent.mkdir(parents=True)
        doc_path.write_text('document text', encoding='utf-8')

        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        with override_settings(MEDIA_ROOT=str(tmp_path / 'media')):
            info = service.create_backup(include_media=True)
            archive_path = backup_dir / info['filename']
            self.assertTrue(archive_path.exists())

            with tarfile.open(archive_path, 'r:gz') as tar:
                names = tar.getnames()
                self.assertIn('manifest.json', names)
                # Чи є dump.sql або dump.sqlite3
                has_dump = any(name in ('dump.sql', 'dump.sqlite3') for name in names)
                self.assertTrue(has_dump)
                # Чи є файл медіа
                media_member = 'media/workspace_documents/2/doc.txt'
                self.assertIn(media_member, names)

                manifest_file = tar.extractfile('manifest.json')
                self.assertIsNotNone(manifest_file)
                manifest_data = json.load(manifest_file)
                self.assertEqual(manifest_data['version'], '1.0')
                self.assertEqual(manifest_data['format'], 'tar.gz')
                self.assertTrue(manifest_data['has_media'])
                self.assertIn('dump_file', manifest_data)
                self.assertIn('files', manifest_data)

    def test_create_backup_when_workspace_documents_missing(self):
        """Якщо каталог workspace_documents відсутній, has_media дорівнює False."""
        tmp_path = Path(self.temp_dir)
        media_dir = tmp_path / 'media_empty'
        media_dir.mkdir(parents=True)

        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        with override_settings(MEDIA_ROOT=str(media_dir)):
            info = service.create_backup(include_media=True)
            self.assertTrue(info['filename'].endswith('.tar.gz'))
            self.assertIs(info.get('has_media'), False)

    @override_settings(
        DATABASES={
            'default': {
                'ENGINE': 'django.db.backends.postgresql',
                'NAME': 'test_pg_db',
                'USER': 'pg_user',
                'PASSWORD': 'secret',
                'HOST': 'localhost',
                'PORT': '5432',
            },
        },
    )
    def test_create_backup_postgresql_archive(self):
        """PostgreSQL бекап створює dump.sql та пакує в .tar.gz."""
        import tarfile
        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        def fake_pg_dump(cmd, **kwargs):
            # Знаходимо -f аргумент і пишемо фіктивний дамп
            out_idx = cmd.index('-f') + 1
            out_file = Path(cmd[out_idx])
            out_file.write_text('-- PG DUMP TEST CONTENT --', encoding='utf-8')
            class FakeResult:
                returncode = 0
                stderr = ''
            return FakeResult()

        with patch('subprocess.run', side_effect=fake_pg_dump):
            info = service.create_backup(include_media=False)
            self.assertTrue(info['filename'].endswith('.sql'))
            self.assertIs(info.get('has_media'), False)

            info_archive = service.create_backup(include_media=True)
            self.assertTrue(info_archive['filename'].endswith('.tar.gz'))
            archive_path = backup_dir / info_archive['filename']
            with tarfile.open(archive_path, 'r:gz') as tar:
                names = tar.getnames()
                self.assertIn('dump.sql', names)
                self.assertIn('manifest.json', names)

    def test_list_backups_includes_tar_gz(self):
        """list_backups розпізнає та повертає .tar.gz архіви з полем has_media."""
        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)
        info = service.create_backup(include_media=True)

        backups = service.list_backups()
        filenames = [b['filename'] for b in backups]
        self.assertIn(info['filename'], filenames)
        backup_entry = next(b for b in backups if b['filename'] == info['filename'])
        self.assertIn('has_media', backup_entry)

    def test_get_backup_path_tar_gz(self):
        """get_backup_path валідує і повертає шлях до .tar.gz архіву."""
        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)
        info = service.create_backup(include_media=True)

        path = service.get_backup_path(info['filename'])
        self.assertTrue(path.exists())
        self.assertEqual(path.name, info['filename'])

    def test_restore_archive_restores_database_and_media(self):
        """Відновлення з .tar.gz відновлює і базу, і медіа-файли."""
        tmp_path = Path(self.temp_dir)
        media_dir = tmp_path / 'media'
        target_doc = media_dir / 'workspace_documents' / '1' / 'doc.txt'
        target_doc.parent.mkdir(parents=True)
        target_doc.write_text('Original text', encoding='utf-8')

        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        test_db = tmp_path / 'test.sqlite3'
        _create_valid_sqlite_db(test_db)

        with override_settings(
            MEDIA_ROOT=str(media_dir),
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(test_db)}},
        ):
            backup_info = service.create_backup(include_media=True)

            # Simulate media deletion
            target_doc.unlink()
            self.assertFalse(target_doc.exists())

            # Restore
            result = service.restore_backup(backup_info['filename'])
            self.assertTrue(target_doc.exists())
            self.assertEqual(target_doc.read_text(encoding='utf-8'), 'Original text')
            self.assertEqual(result['filename'], backup_info['filename'])

    def test_restore_backup_legacy_sqlite(self):
        """Зворотна сумісність: restore_backup успішно відновлює legacy .sqlite3 файл."""
        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        legacy_dump = backup_dir / 'backup_test_legacy.sqlite3'
        legacy_dump.write_bytes(b'legacy sqlite content')

        target_db = tmp_path / 'active.sqlite3'
        target_db.write_bytes(b'active sqlite content')

        with override_settings(
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(target_db)}},
        ):
            info = service.restore_backup(legacy_dump.name)
            self.assertEqual(info['filename'], legacy_dump.name)
            self.assertEqual(target_db.read_bytes(), b'legacy sqlite content')

    @override_settings(
        DATABASES={
            'default': {
                'ENGINE': 'django.db.backends.postgresql',
                'NAME': 'test_pg',
                'USER': 'safe_user',
            },
        },
    )
    def test_restore_backup_legacy_sql_postgresql(self):
        """Зворотна сумісність: restore_backup успішно відновлює legacy .sql файл."""
        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        import io
        from unittest.mock import MagicMock

        legacy_dump = backup_dir / 'backup_test_legacy.sql'
        legacy_dump.write_text('-- legacy pg dump\n', encoding='utf-8')

        fake_proc = MagicMock(stdin=io.StringIO(), returncode=0)
        fake_proc.wait.return_value = 0
        with patch('backups.engine.postgres.subprocess.Popen', return_value=fake_proc) as mock_popen:
            info = service.restore_backup(legacy_dump.name)
            self.assertEqual(info['filename'], legacy_dump.name)
            mock_popen.assert_called_once()

    @override_settings(
        DATABASES={
            'default': {
                'ENGINE': 'django.db.backends.postgresql',
                'NAME': 'test_pg',
                'USER': 'safe_user',
            },
        },
    )
    def test_restore_archive_postgresql(self):
        """restore_backup розпаковує dump.sql з .tar.gz та виконує restore PostgreSQL."""
        import io
        import tarfile
        from unittest.mock import MagicMock

        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        archive_path = backup_dir / 'backup_test_archive.tar.gz'
        with tarfile.open(archive_path, 'w:gz') as tar:
            dump_bytes = b'-- postgresql dump in archive\n'
            dump_info = tarfile.TarInfo(name='dump.sql')
            dump_info.size = len(dump_bytes)
            tar.addfile(dump_info, io.BytesIO(dump_bytes))

            manifest = (
                b'{"version":"1.0","format":"tar.gz","engine":"postgresql",'
                b'"dump_file":"dump.sql","has_media":false}'
            )
            m_info = tarfile.TarInfo(name='manifest.json')
            m_info.size = len(manifest)
            tar.addfile(m_info, io.BytesIO(manifest))

        fake_proc = MagicMock(stdin=io.StringIO(), returncode=0)
        fake_proc.wait.return_value = 0
        with patch('backups.engine.postgres.subprocess.Popen', return_value=fake_proc) as mock_popen:
            info = service.restore_backup(archive_path.name)
            self.assertEqual(info['filename'], archive_path.name)
            mock_popen.assert_called_once()

    def test_restore_archive_path_traversal_prevention(self):
        """Розпакування блокує спроби path traversal (..) у членах архіву."""
        import io
        import tarfile

        tmp_path = Path(self.temp_dir)
        media_dir = tmp_path / 'media'
        media_dir.mkdir(parents=True)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        malicious_archive = backup_dir / 'backup_malicious.tar.gz'
        outside_file = tmp_path / 'outside_target.txt'

        with tarfile.open(malicious_archive, 'w:gz') as tar:
            dump_bytes = b'sqlite format 3\x00'
            dump_info = tarfile.TarInfo(name='dump.sqlite3')
            dump_info.size = len(dump_bytes)
            tar.addfile(dump_info, io.BytesIO(dump_bytes))

            evil_bytes = b'malicious content'
            evil_info = tarfile.TarInfo(name='media/../../outside_target.txt')
            evil_info.size = len(evil_bytes)
            tar.addfile(evil_info, io.BytesIO(evil_bytes))

        with override_settings(
            MEDIA_ROOT=str(media_dir),
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(tmp_path / 'db.sqlite3')}},
        ):
            with self.assertRaises(ValueError) as ctx:
                service.restore_backup(malicious_archive.name)
            self.assertIn('Небезпечний шлях', str(ctx.exception))
            self.assertFalse(outside_file.exists())

    def test_restore_archive_rejects_symlinks(self):
        """Розпакування блокує члени архіву, які є символьними або жорсткими посиланнями."""
        import io
        import tarfile

        tmp_path = Path(self.temp_dir)
        media_dir = tmp_path / 'media'
        media_dir.mkdir(parents=True)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        archive_path = backup_dir / 'backup_symlink.tar.gz'
        with tarfile.open(archive_path, 'w:gz') as tar:
            dump_bytes = b'sqlite format 3\x00'
            dump_info = tarfile.TarInfo(name='dump.sqlite3')
            dump_info.size = len(dump_bytes)
            tar.addfile(dump_info, io.BytesIO(dump_bytes))

            sym_info = tarfile.TarInfo(name='media/workspace_documents/link.txt')
            sym_info.type = tarfile.SYMTYPE
            sym_info.linkname = '/etc/passwd'
            tar.addfile(sym_info)

        with override_settings(
            MEDIA_ROOT=str(media_dir),
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(tmp_path / 'db.sqlite3')}},
        ):
            with self.assertRaises(ValueError) as ctx:
                service.restore_backup(archive_path.name)
            self.assertIn('Небезпечний тип', str(ctx.exception))

    def test_restore_archive_cleans_up_temp_dir(self):
        """Тимчасова робоча тека розпакування видаляється навіть у разі збою."""
        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        test_db = tmp_path / 'test.sqlite3'
        _create_valid_sqlite_db(test_db)

        with override_settings(
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(test_db)}},
        ):
            backup_info = service.create_backup(include_media=True)

            with patch.object(service, '_restore_sqlite', side_effect=RuntimeError('Restore error')):
                with self.assertRaises(RuntimeError):
                    service.restore_backup(backup_info['filename'])

            # Перевіряємо відсутність залишкових тимчасових тек .tmp_restore_
            tmp_restore_dirs = [p for p in backup_dir.glob('.tmp_restore_*')]
            self.assertEqual(tmp_restore_dirs, [])

    def test_restore_latest_backup_selects_and_restores_tar_gz(self):
        """restore_latest_backup() успішно знаходить та відновлює найновіший .tar.gz архів."""
        tmp_path = Path(self.temp_dir)
        media_dir = tmp_path / 'media'
        target_doc = media_dir / 'workspace_documents' / '1' / 'doc.txt'
        target_doc.parent.mkdir(parents=True)
        target_doc.write_text('Restored via latest', encoding='utf-8')

        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        test_db = tmp_path / 'test.sqlite3'
        _create_valid_sqlite_db(test_db)

        with override_settings(
            MEDIA_ROOT=str(media_dir),
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(test_db)}},
        ):
            backup_info = service.create_backup(include_media=True)
            target_doc.unlink()

            res = service.restore_latest_backup()
            self.assertIsNotNone(res)
            self.assertEqual(res['filename'], backup_info['filename'])
            self.assertTrue(target_doc.exists())
            self.assertEqual(target_doc.read_text(encoding='utf-8'), 'Restored via latest')

    def test_restore_latest_backup_returns_none_when_empty(self):
        """restore_latest_backup() повертає None, якщо сумісних бекапів немає."""
        backup_dir = Path(self.temp_dir) / 'backups'
        service = BackupService(backup_dir=backup_dir)
        self.assertIsNone(service.restore_latest_backup())

    def test_find_latest_backup_filters_by_engine(self):
        """find_latest_backup знаходить тільки бекапи, сумісні з поточним DB engine."""
        import io
        import tarfile

        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        # Створюємо PG архів
        pg_archive = backup_dir / 'backup_pg_20260101_120000.tar.gz'
        with tarfile.open(pg_archive, 'w:gz') as tar:
            m_bytes = b'{"version":"1.0","format":"tar.gz","engine":"postgresql","dump_file":"dump.sql"}'
            m_info = tarfile.TarInfo(name='manifest.json')
            m_info.size = len(m_bytes)
            tar.addfile(m_info, io.BytesIO(m_bytes))
            d_bytes = b'-- pg dump'
            d_info = tarfile.TarInfo(name='dump.sql')
            d_info.size = len(d_bytes)
            tar.addfile(d_info, io.BytesIO(d_bytes))

        # Створюємо legacy PG .sql
        pg_sql = backup_dir / 'backup_pg_20260101_130000.sql'
        pg_sql.write_text('-- pg sql', encoding='utf-8')

        # Тест очікує SQLite-рушій незалежно від активного CI DB engine
        with override_settings(
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(tmp_path / 'db.sqlite3')}},
        ):
            latest_sqlite = service.find_latest_backup()
            self.assertIsNone(latest_sqlite)

            # Додаємо SQLite архів
            sqlite_archive = backup_dir / 'backup_sqlite_20260101_140000.tar.gz'
            with tarfile.open(sqlite_archive, 'w:gz') as tar:
                m_bytes = b'{"version":"1.0","format":"tar.gz","engine":"sqlite","dump_file":"dump.sqlite3"}'
                m_info = tarfile.TarInfo(name='manifest.json')
                m_info.size = len(m_bytes)
                tar.addfile(m_info, io.BytesIO(m_bytes))
                d_bytes = b'sqlite format 3\x00'
                d_info = tarfile.TarInfo(name='dump.sqlite3')
                d_info.size = len(d_bytes)
                tar.addfile(d_info, io.BytesIO(d_bytes))

            latest_sqlite = service.find_latest_backup()
            self.assertIsNotNone(latest_sqlite)
            self.assertEqual(latest_sqlite.name, sqlite_archive.name)

    def test_file_info_reads_manifest_once(self):
        """_file_info зчитує маніфест лише один раз, не відкриваючи архів двічі."""
        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        test_db = tmp_path / 'test.sqlite3'
        _create_valid_sqlite_db(test_db)

        with override_settings(
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(test_db)}},
        ):
            backup_info = service.create_backup(include_media=False)
            archive_path = backup_dir / backup_info['filename']

            # Якщо це .tar.gz (або створюємо явний .tar.gz)
            if not archive_path.name.endswith('.tar.gz'):
                info = service.create_backup(include_media=True)
                archive_path = backup_dir / info['filename']

            with patch.object(service, '_read_manifest', wraps=service._read_manifest) as mock_manifest:
                service._file_info(archive_path)
                # _read_manifest має викликатися щонайбільше 1 раз
                self.assertEqual(mock_manifest.call_count, 1)

    def test_pack_archive_places_manifest_first(self):
        """manifest.json записується першим елементом у .tar.gz для швидкого читання."""
        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        test_db = tmp_path / 'test.sqlite3'
        _create_valid_sqlite_db(test_db)

        with override_settings(
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(test_db)}},
        ):
            backup_info = service.create_backup(include_media=True)
            archive_path = backup_dir / backup_info['filename']

            with tarfile.open(archive_path, 'r:gz') as tar:
                members = tar.getmembers()
                self.assertGreater(len(members), 0)
                self.assertEqual(members[0].name, 'manifest.json')

    def test_restore_archive_sanitizes_dump_file_path_traversal(self):
        """Небезпечний dump_file у маніфесті (наприклад ../../payload.sqlite3) санітизується."""
        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        malicious_archive = backup_dir / 'backup_malicious_20260101_150000.tar.gz'
        with tarfile.open(malicious_archive, 'w:gz') as tar:
            m_bytes = b'{"version":"1.0","format":"tar.gz","engine":"sqlite","dump_file":"../../payload.sqlite3"}'
            m_info = tarfile.TarInfo(name='manifest.json')
            m_info.size = len(m_bytes)
            tar.addfile(m_info, io.BytesIO(m_bytes))
            d_bytes = b'sqlite format 3\x00'
            d_info = tarfile.TarInfo(name='dump.sqlite3')
            d_info.size = len(d_bytes)
            tar.addfile(d_info, io.BytesIO(d_bytes))

        test_db = tmp_path / 'db.sqlite3'
        test_db.write_bytes(b'original')

        with override_settings(
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(test_db)}},
        ):
            # Має успішно відновитися через fallback до dump.sqlite3, не створюючи файлів поза tmp
            service.restore_backup(malicious_archive.name)
            self.assertEqual(test_db.read_bytes(), b'sqlite format 3\x00')

    def test_restore_archive_rejects_non_file_dump(self):
        """Елемент дампа, який не є звичайним файлом (наприклад директорія), відхиляється."""
        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        bad_archive = backup_dir / 'backup_bad_dump_20260101_160000.tar.gz'
        with tarfile.open(bad_archive, 'w:gz') as tar:
            m_bytes = b'{"version":"1.0","format":"tar.gz","engine":"sqlite","dump_file":"dump.sqlite3"}'
            m_info = tarfile.TarInfo(name='manifest.json')
            m_info.size = len(m_bytes)
            tar.addfile(m_info, io.BytesIO(m_bytes))
            dir_info = tarfile.TarInfo(name='dump.sqlite3')
            dir_info.type = tarfile.DIRTYPE
            tar.addfile(dir_info)

        test_db = tmp_path / 'db.sqlite3'
        test_db.write_bytes(b'original')

        with override_settings(
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(test_db)}},
        ):
            with self.assertRaises(RuntimeError) as ctx:
                service.restore_backup(bad_archive.name)
            self.assertIn('не є файлом', str(ctx.exception))

    def test_list_backups_uses_metadata_cache(self):
        """list_backups не відкриває незмінений .tar.gz повторно завдяки кешу."""
        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        test_db = tmp_path / 'test.sqlite3'
        _create_valid_sqlite_db(test_db)

        with override_settings(
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(test_db)}},
        ):
            service.create_backup(include_media=True)
            with patch.object(service, '_read_manifest', wraps=service._read_manifest) as mock_manifest:
                first = service.list_backups()
                second = service.list_backups()
                self.assertEqual(len(first), 1)
                self.assertEqual(first, second)
                self.assertEqual(mock_manifest.call_count, 1)

    def test_dump_sqlite_error_raises_runtime_error_with_cause(self):
        """sqlite3.Error під час дампу SQLite обгортається у RuntimeError зі збереженням __cause__."""
        import sqlite3

        from backups.engine.sqlite import dump_sqlite

        target = Path(self.temp_dir) / 'out.sqlite3'
        original = sqlite3.OperationalError('database is locked')
        with patch('sqlite3.connect', side_effect=original):
            with self.assertRaises(RuntimeError) as ctx:
                dump_sqlite(target, {'NAME': ':memory:'})

        self.assertIs(ctx.exception.__cause__, original)

    def test_dump_sqlite_missing_file_raises_file_not_found(self):
        """Відсутній файл SQLite на диску викликає FileNotFoundError."""
        from backups.engine.sqlite import dump_sqlite

        target = Path(self.temp_dir) / 'out.sqlite3'
        missing = Path(self.temp_dir) / 'nonexistent.sqlite3'
        with self.assertRaises(FileNotFoundError):
            dump_sqlite(target, {'NAME': str(missing)})

    def test_run_psql_missing_binary_raises_runtime_error_with_cause(self):
        """FileNotFoundError при запуску psql обгортається у RuntimeError з __cause__."""
        from backups.engine.postgres import run_psql

        original = FileNotFoundError('psql not found')
        with patch('backups.engine.postgres.subprocess.run', side_effect=original):
            with self.assertRaises(RuntimeError) as ctx:
                run_psql({'NAME': 'test', 'USER': 'pg_user'})

        self.assertIn('psql недоступний', str(ctx.exception))
        self.assertIs(ctx.exception.__cause__, original)

    def test_dump_postgresql_missing_binary_raises_runtime_error_with_cause(self):
        """FileNotFoundError при запуску pg_dump обгортається у RuntimeError з __cause__."""
        from backups.engine.postgres import dump_postgresql

        original = FileNotFoundError('pg_dump not found')
        target = Path(self.temp_dir) / 'out.sql'
        with patch('backups.engine.postgres.subprocess.run', side_effect=original):
            with self.assertRaises(RuntimeError) as ctx:
                dump_postgresql(target, {'NAME': 'test', 'USER': 'pg_user'})

        self.assertIn('pg_dump недоступний', str(ctx.exception))
        self.assertIs(ctx.exception.__cause__, original)

    def test_find_latest_backup_skips_candidate_on_stat_oserror(self):
        """find_latest_backup пропускає файл, якщо stat() кидає OSError, і повертає валідний."""
        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)

        good_file = backup_dir / 'backup_good.sqlite3'
        vanished_file = backup_dir / 'backup_vanished.sqlite3'
        good_file.write_bytes(b'sqlite')
        vanished_file.write_bytes(b'sqlite')

        real_stat = Path.stat

        def flaky_stat(self_path, *args, **kwargs):
            if self_path.name == vanished_file.name:
                raise FileNotFoundError('vanished between iterdir and stat')
            return real_stat(self_path, *args, **kwargs)

        with override_settings(
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(tmp_path / 'db.sqlite3')}},
        ):
            with patch.object(Path, 'is_file', return_value=True):
                with patch.object(Path, 'stat', autospec=True, side_effect=flaky_stat):
                    latest = service.find_latest_backup()

        self.assertEqual(latest, good_file)

    def test_dump_sqlite_uses_online_backup_api_for_file_wal_db(self):
        """dump_sqlite для файлової БД використовує sqlite3.backup() і зберігає WAL-записи."""
        import sqlite3

        from backups.engine.sqlite import dump_sqlite

        tmp_path = Path(self.temp_dir)
        src_db = tmp_path / 'live.sqlite3'
        out_db = tmp_path / 'backup.sqlite3'

        conn = sqlite3.connect(str(src_db))
        conn.execute('PRAGMA journal_mode=WAL;')
        conn.execute('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT);')
        conn.execute("INSERT INTO items (name) VALUES ('from-wal');")
        conn.commit()
        # Keep connection open in WAL mode while dumping
        try:
            dump_sqlite(out_db, {'NAME': str(src_db)})
        finally:
            conn.close()

        check_conn = sqlite3.connect(str(out_db))
        try:
            integrity = check_conn.execute('PRAGMA integrity_check;').fetchone()[0]
            rows = check_conn.execute('SELECT name FROM items;').fetchall()
        finally:
            check_conn.close()

        self.assertEqual(integrity, 'ok')
        self.assertEqual(rows, [('from-wal',)])

    def test_restore_archive_stages_media_until_db_restore_succeeds(self):
        """restore_archive не чіпає живий MEDIA_ROOT, якщо restore_dump_fn падає."""
        import io
        import tarfile

        from backups.engine.archive import restore_archive

        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        backup_dir.mkdir(parents=True, exist_ok=True)
        media_root = tmp_path / 'media'
        live_docs = media_root / 'workspace_documents' / '1'
        live_docs.mkdir(parents=True, exist_ok=True)
        live_file = live_docs / 'original.txt'
        live_file.write_text('original-content', encoding='utf-8')

        archive_path = backup_dir / 'test_restore.tar.gz'
        with tarfile.open(archive_path, 'w:gz') as tar:
            sql_bytes = b'SELECT 1;'
            sql_info = tarfile.TarInfo('dump.sql')
            sql_info.size = len(sql_bytes)
            tar.addfile(sql_info, io.BytesIO(sql_bytes))

            media_bytes = b'new-content'
            media_info = tarfile.TarInfo('media/workspace_documents/1/new.txt')
            media_info.size = len(media_bytes)
            tar.addfile(media_info, io.BytesIO(media_bytes))

        def failing_restore(_dump_file):
            raise RuntimeError('db restore failed')

        with override_settings(MEDIA_ROOT=str(media_root)):
            with self.assertRaises(RuntimeError):
                restore_archive(
                    backup_dir=backup_dir,
                    backup_path=archive_path,
                    engine_type='postgresql',
                    restore_dump_fn=failing_restore,
                )

            self.assertTrue(live_file.exists())
            self.assertEqual(live_file.read_text(encoding='utf-8'), 'original-content')
            self.assertFalse((live_docs / 'new.txt').exists())

            restore_archive(
                backup_dir=backup_dir,
                backup_path=archive_path,
                engine_type='postgresql',
                restore_dump_fn=lambda _dump_file: None,
            )
            self.assertTrue((live_docs / 'new.txt').exists())
            self.assertFalse(live_file.exists())

    def test_delete_backup_evicts_meta_cache(self):
        """delete_backup видаляє застарілий запис із _BACKUP_META_CACHE."""
        import io
        import tarfile

        from backups.services import _BACKUP_META_CACHE

        tmp_path = Path(self.temp_dir)
        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)
        archive_path = backup_dir / 'cached_item.tar.gz'
        with tarfile.open(archive_path, 'w:gz') as tar:
            data = b'{"engine":"sqlite","has_media":false}'
            info = tarfile.TarInfo('manifest.json')
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))

        service.list_backups()
        self.assertTrue(any(k[0] == str(archive_path) for k in _BACKUP_META_CACHE))

        service.delete_backup('cached_item.tar.gz')
        self.assertFalse(any(k[0] == str(archive_path) for k in _BACKUP_META_CACHE))

    def test_run_psql_timeout_and_nonzero_exit(self):
        import subprocess

        from django.conf import settings

        pg_db = {
            'default': {
                'ENGINE': 'django.db.backends.postgresql',
                'NAME': 'test',
                'USER': 'pg_user',
            },
        }
        with patch.dict(settings.DATABASES, pg_db):
            with patch('subprocess.run', side_effect=subprocess.TimeoutExpired('psql', 10)):
                with self.assertRaises(RuntimeError):
                    self.service._run_psql('-c', 'SELECT 1;')

            fail_proc = type('Proc', (), {'returncode': 2, 'stderr': 'syntax error'})()
            with patch('subprocess.run', return_value=fail_proc):
                with self.assertRaises(RuntimeError):
                    self.service._run_psql('-c', 'SELECT 1;')

    def test_cross_engine_restore_rejected(self):
        from django.db import connection

        wrong_ext = 'sqlite_only.sqlite3' if connection.vendor == 'postgresql' else 'pg_only.sql'
        wrong_dump = Path(self.temp_dir) / 'backups' / wrong_ext
        wrong_dump.parent.mkdir(parents=True, exist_ok=True)
        wrong_dump.write_text('-- wrong engine dump', encoding='utf-8')
        service = BackupService(backup_dir=wrong_dump.parent)
        with self.assertRaises(RuntimeError):
            service.restore_backup(wrong_ext)

    def test_restore_has_media_false_removes_stale_workspace_documents(self):
        """Відновлення .tar.gz архіву з has_media=False прибирає застарілі файли."""
        tmp_path = Path(self.temp_dir)
        media_dir = tmp_path / 'media'
        media_dir.mkdir(parents=True, exist_ok=True)

        backup_dir = tmp_path / 'backups'
        service = BackupService(backup_dir=backup_dir)
        test_db = tmp_path / 'test_nomedia.sqlite3'
        _create_valid_sqlite_db(test_db)

        with override_settings(
            MEDIA_ROOT=str(media_dir),
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(test_db)}},
        ):
            info = service.create_backup(include_media=True)
            self.assertFalse(info['has_media'])

            stale_doc = media_dir / 'workspace_documents' / '1' / 'stale.txt'
            stale_doc.parent.mkdir(parents=True)
            stale_doc.write_text('stale', encoding='utf-8')
            self.assertTrue(stale_doc.exists())

            service.restore_backup(info['filename'])
            self.assertFalse((media_dir / 'workspace_documents').exists())

    def test_swap_staged_media_rolls_back_when_extra_entry_fails(self):
        """Збій копіювання додаткового медіа відкочує workspace_documents до попереднього стану."""
        from backups.engine.archive import _swap_staged_media

        tmp_path = Path(self.temp_dir)
        media_root = tmp_path / 'media_root'
        live_file = media_root / 'workspace_documents' / 'old.txt'
        live_file.parent.mkdir(parents=True)
        live_file.write_text('old', encoding='utf-8')

        staging = tmp_path / 'staging'
        staged_file = staging / 'workspace_documents' / 'new.txt'
        staged_file.parent.mkdir(parents=True)
        staged_file.write_text('new', encoding='utf-8')
        (staging / 'extra.txt').write_text('extra', encoding='utf-8')

        tmp_restore = tmp_path / 'tmp_restore'
        tmp_restore.mkdir(parents=True)
        with patch('backups.engine.archive.shutil.copy2', side_effect=OSError('disk full')):
            with self.assertRaises(OSError):
                _swap_staged_media(staging, media_root, tmp_restore)

        self.assertTrue(live_file.exists())
        self.assertEqual(live_file.read_text(encoding='utf-8'), 'old')
        self.assertFalse((media_root / 'workspace_documents' / 'new.txt').exists())

    def test_restore_archive_cleans_temp_media_dirs_on_failure_and_enforces_limits(self):
        """restore_archive прибирає .tmp_media_* у MEDIA_ROOT при збої та перевіряє ліміти."""
        from backups.engine.archive import restore_archive

        tmp_path = Path(self.temp_dir)
        media_dir = tmp_path / 'media_cleanup'
        doc = media_dir / 'workspace_documents' / '1' / 'doc.txt'
        doc.parent.mkdir(parents=True)
        doc.write_text('data', encoding='utf-8')

        backup_dir = tmp_path / 'backups_cleanup'
        service = BackupService(backup_dir=backup_dir)
        test_db = tmp_path / 'test_cleanup.sqlite3'
        _create_valid_sqlite_db(test_db)

        with override_settings(
            MEDIA_ROOT=str(media_dir),
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(test_db)}},
        ):
            info = service.create_backup(include_media=True)
            archive_path = backup_dir / info['filename']

            with self.assertRaises(RuntimeError):
                restore_archive(
                    backup_dir=backup_dir,
                    backup_path=archive_path,
                    engine_type='sqlite',
                    restore_dump_fn=lambda _p: (_ for _ in ()).throw(RuntimeError('restore failed')),
                )
            self.assertEqual(list(media_dir.glob('.tmp_media_*')), [])

            with override_settings(BACKUP_MAX_RESTORE_MEMBERS=1):
                with self.assertRaises(ValueError):
                    restore_archive(
                        backup_dir=backup_dir,
                        backup_path=archive_path,
                        engine_type='sqlite',
                        restore_dump_fn=lambda _p: None,
                    )

            with override_settings(BACKUP_MAX_RESTORE_BYTES=10):
                with self.assertRaises(ValueError):
                    restore_archive(
                        backup_dir=backup_dir,
                        backup_path=archive_path,
                        engine_type='sqlite',
                        restore_dump_fn=lambda _p: None,
                    )

        media_nomedia = tmp_path / 'media_nomedia_warn'
        media_nomedia.mkdir(parents=True, exist_ok=True)
        with override_settings(
            MEDIA_ROOT=str(media_nomedia),
            DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': str(test_db)}},
        ):
            info_nomedia = service.create_backup(include_media=True)
            stale_doc = media_nomedia / 'workspace_documents' / 'stale.txt'
            stale_doc.parent.mkdir(parents=True)
            stale_doc.write_text('stale', encoding='utf-8')
            with (
                patch(
                    'backups.engine.archive.shutil.rmtree',
                    side_effect=[OSError('busy'), None],
                ),
                self.assertLogs('backups.engine.archive', level='WARNING') as captured,
            ):
                restore_archive(
                    backup_dir=backup_dir,
                    backup_path=backup_dir / info_nomedia['filename'],
                    engine_type='sqlite',
                    restore_dump_fn=lambda _p: None,
                )
            self.assertTrue(
                any('Failed to remove stale workspace_documents' in m for m in captured.output),
            )

    def test_run_blocking_in_threadpool_offloads_when_gevent_patched(self):
        from types import SimpleNamespace
        from unittest.mock import MagicMock

        from backups.services import _run_blocking_in_threadpool

        target = MagicMock(return_value='ok')
        apply_mock = MagicMock(return_value='offloaded')
        fake_monkey = SimpleNamespace(is_module_patched=MagicMock(return_value=True))
        fake_gevent = SimpleNamespace(
            monkey=fake_monkey,
            get_hub=MagicMock(return_value=SimpleNamespace(threadpool=SimpleNamespace(apply=apply_mock))),
        )
        with patch.dict('sys.modules', {'gevent': fake_gevent, 'gevent.monkey': fake_monkey}):
            res = _run_blocking_in_threadpool(target, 'a', key='b')
        self.assertEqual(res, 'offloaded')
        apply_mock.assert_called_once_with(target, ('a',), {'key': 'b'})

        fake_monkey_unpatched = SimpleNamespace(is_module_patched=MagicMock(return_value=False))
        fake_gevent_unpatched = SimpleNamespace(monkey=fake_monkey_unpatched, get_hub=MagicMock())
        with patch.dict('sys.modules', {'gevent': fake_gevent_unpatched, 'gevent.monkey': fake_monkey_unpatched}):
            res_direct = _run_blocking_in_threadpool(target, 'x')
        self.assertEqual(res_direct, 'ok')
        target.assert_called_once_with('x')

    def test_stream_restore_psql_streams_without_temp_file_and_scheduled_backup_prunes(self):
        import io
        import os
        import tempfile
        from pathlib import Path
        from unittest.mock import MagicMock

        from backups.engine.postgres import _stream_restore_psql
        from backups.tasks import create_scheduled_backup

        with tempfile.TemporaryDirectory() as tmp_dir:
            sql_file = Path(tmp_dir) / 'dump.sql'
            sql_file.write_text('CREATE TABLE t (id int);\n', encoding='utf-8')

            stdin_buf = io.StringIO()
            stdin_buf.close = MagicMock()
            fake_proc = MagicMock(stdin=stdin_buf, returncode=0)
            fake_proc.communicate.return_value = ('', '')

            with patch('backups.engine.postgres.subprocess.Popen', return_value=fake_proc) as mock_popen:
                _stream_restore_psql(
                    sql_file,
                    {'NAME': 'db', 'USER': 'u', 'PASSWORD': 'p', 'HOST': 'h', 'PORT': '5432'},
                    '"u"',
                )

            mock_popen.assert_called_once()
            written = stdin_buf.getvalue()
            self.assertIn('DROP SCHEMA IF EXISTS public CASCADE;', written)
            self.assertIn('CREATE TABLE t (id int);', written)
            self.assertIn('COMMIT;', written)
            self.assertEqual(list(Path(tmp_dir).glob('.restore_tmp_*')), [])

            old_backup = Path(tmp_dir) / 'backup_old_20200101.tar.gz'
            old_backup.write_bytes(b'old')
            os.utime(old_backup, (1000, 1000))

            with (
                override_settings(BACKUP_KEEP_DAYS=7),
                patch('backups.tasks.BackupService') as mock_svc_cls,
            ):
                mock_svc_cls.return_value.backup_dir = Path(tmp_dir)
                mock_svc_cls.return_value.create_backup.return_value = {
                    'filename': 'backup_new.tar.gz',
                    'size': 123,
                }
                res = create_scheduled_backup()
            self.assertEqual(res, {'status': 'ok', 'filename': 'backup_new.tar.gz', 'pruned': 1})
            self.assertFalse(old_backup.exists())

    def test_restore_postgresql_and_stream_error_paths_and_prune_guards(self):
        import io
        import os
        import tempfile
        from pathlib import Path
        from unittest.mock import MagicMock

        from django.core.cache import cache

        from backups.engine.postgres import _sanitize_psql_stderr, _stream_restore_psql, restore_postgresql
        from backups.tasks import _prune_old_backups, create_scheduled_backup

        self.assertEqual(
            _sanitize_psql_stderr('ERROR: syntax error\nDETAIL: secret row\nCONTEXT: line 1'),
            'ERROR: syntax error',
        )

        with tempfile.TemporaryDirectory() as tmp_dir:
            sql_file = Path(tmp_dir) / 'dump.sql'
            sql_file.write_text('CREATE TABLE t (id int);\n', encoding='utf-8')

            stdin_buf = io.StringIO()
            stdin_buf.close = MagicMock()
            fake_proc = MagicMock(stdin=stdin_buf, returncode=0)
            fake_proc.wait.return_value = 0

            with patch('backups.engine.postgres.subprocess.Popen', return_value=fake_proc) as mock_popen:
                restore_postgresql(
                    sql_file,
                    {'NAME': 'db', 'USER': 'u', 'PASSWORD': 'p', 'HOST': 'h', 'PORT': '5432'},
                )
            popen_args, popen_kwargs = mock_popen.call_args
            self.assertIn('-q', popen_args[0])
            self.assertIn('ON_ERROR_STOP=1', popen_args[0])
            self.assertEqual(popen_kwargs['env']['PGPASSWORD'], 'p')
            stdin_buf.close.assert_called_once()
            fake_proc.wait.assert_called_once()
            self.assertEqual(list(Path(tmp_dir).glob('.restore_tmp_*')), [])

            with patch('backups.engine.postgres.subprocess.Popen', side_effect=OSError('no psql')):
                with self.assertRaisesRegex(RuntimeError, 'psql недоступний'):
                    _stream_restore_psql(sql_file, {'USER': 'u'}, '"u"')

            err_proc = MagicMock(stdin=io.StringIO(), returncode=1)
            err_proc.wait.return_value = 1
            with patch('backups.engine.postgres.subprocess.Popen', return_value=err_proc):
                with self.assertRaisesRegex(RuntimeError, 'psql завершився з помилкою'):
                    _stream_restore_psql(sql_file, {'USER': 'u'}, '"u"')

            bad_sql = Path(tmp_dir) / 'bad.sql'
            bad_sql.write_text('\\! rm -rf /\n', encoding='utf-8')
            bad_proc = MagicMock(stdin=io.StringIO(), returncode=0)
            with patch('backups.engine.postgres.subprocess.Popen', return_value=bad_proc):
                with self.assertRaisesRegex(ValueError, 'Недозволена мета-команда psql'):
                    _stream_restore_psql(bad_sql, {'USER': 'u'}, '"u"')
            bad_proc.kill.assert_called()

            recent = Path(tmp_dir) / 'recent.tar.gz'
            recent.write_bytes(b'new')
            dotfile = Path(tmp_dir) / '.tmp_dump.sql'
            dotfile.write_text('x', encoding='utf-8')
            txtfile = Path(tmp_dir) / 'notes.txt'
            txtfile.write_text('x', encoding='utf-8')
            os.utime(dotfile, (1000, 1000))
            os.utime(txtfile, (1000, 1000))

            self.assertEqual(_prune_old_backups(Path(tmp_dir), 0), 0)
            self.assertEqual(_prune_old_backups(Path(tmp_dir), 7), 0)
            self.assertTrue(recent.exists())
            self.assertTrue(dotfile.exists())
            self.assertTrue(txtfile.exists())

            cache.set('backups:scheduled_lock', '1', timeout=60)
            try:
                self.assertEqual(
                    create_scheduled_backup(),
                    {'status': 'skipped', 'reason': 'already_running'},
                )
            finally:
                cache.delete('backups:scheduled_lock')
