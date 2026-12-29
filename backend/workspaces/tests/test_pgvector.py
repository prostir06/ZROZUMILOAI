"""Unit-тести pgvector RAG-пошуку, HnswIndex та pg_trgm GIN індексу."""
import unittest
from unittest.mock import MagicMock, patch

from django.contrib.postgres.indexes import GinIndex
from django.db import DatabaseError, ProgrammingError, connection, migrations
from django.db.migrations.loader import MigrationLoader
from django.test import SimpleTestCase, TestCase, override_settings
from pgvector.django import HnswIndex

from workspaces.models import DocumentChunk, _document_chunk_indexes
from workspaces.rag.vector_search import (
    _configure_hnsw_session,
    search_with_pgvector,
    uses_pgvector,
)


class DocumentChunkIndexTests(SimpleTestCase):
    """Тести декларації індексів DocumentChunk та SQLite-сумісності."""

    def test_document_chunk_indexes_on_sqlite(self):
        indexes = _document_chunk_indexes(engine='django.db.backends.sqlite3')
        self.assertEqual(len(indexes), 1)
        self.assertEqual(indexes[0].fields, ['workspace'])
        self.assertFalse(any(isinstance(idx, HnswIndex) for idx in indexes))
        self.assertFalse(any(isinstance(idx, GinIndex) for idx in indexes))

    def test_document_chunk_indexes_on_postgresql(self):
        indexes = _document_chunk_indexes(engine='django.db.backends.postgresql')
        self.assertEqual(len(indexes), 4)
        self.assertEqual(indexes[0].fields, ['workspace'])

        hnsw_idx = indexes[1]
        self.assertIsInstance(hnsw_idx, HnswIndex)
        self.assertEqual(hnsw_idx.name, 'chunk_embedding_hnsw_idx')
        self.assertEqual(hnsw_idx.fields, ['embedding'])
        self.assertEqual(hnsw_idx.m, 16)
        self.assertEqual(hnsw_idx.ef_construction, 64)
        self.assertEqual(hnsw_idx.opclasses, ['vector_cosine_ops'])

        gin_idx = indexes[2]
        self.assertIsInstance(gin_idx, GinIndex)
        self.assertEqual(gin_idx.name, 'chunk_content_fts_gin_idx')

        trgm_idx = indexes[3]
        self.assertIsInstance(trgm_idx, GinIndex)
        self.assertEqual(trgm_idx.name, 'chunk_content_trgm_gin_idx')
        self.assertEqual(trgm_idx.fields, ['content'])
        self.assertEqual(trgm_idx.opclasses, ['gin_trgm_ops'])

    def test_active_environment_model_indexes_compat(self):
        """В активному тестовому середовищі (SQLite) індекси не повинні містити HnswIndex."""
        if 'sqlite' in connection.vendor:
            for idx in DocumentChunk._meta.indexes:
                self.assertNotIsInstance(
                    idx,
                    HnswIndex,
                    'HnswIndex не повинен бути присутнім у Meta.indexes на SQLite',
                )
            workspace_indexes = [
                idx for idx in DocumentChunk._meta.indexes
                if 'workspace' in idx.fields
            ]
            self.assertTrue(len(workspace_indexes) >= 1)


class DocumentChunkMigrationTests(TestCase):
    """Тести виконання міграцій на тестовій БД (SQLite) та логіки міграції 0013."""

    def test_migration_0013_declared_and_loads(self):
        loader = MigrationLoader(connection)
        self.assertIn(
            ('workspaces', '0013_documentchunk_hnsw_index'),
            loader.disk_migrations,
            'Міграція 0013 повинна існувати на диску',
        )
        migration = loader.disk_migrations[('workspaces', '0013_documentchunk_hnsw_index')]
        self.assertIn(('workspaces', '0012_workspace_embed_branding'), migration.dependencies)

        # Перевіряємо state_operations
        sep_op = migration.operations[0]
        self.assertIsInstance(sep_op, migrations.SeparateDatabaseAndState)
        add_index_op = sep_op.state_operations[0]
        self.assertIsInstance(add_index_op, migrations.AddIndex)
        self.assertEqual(add_index_op.model_name, 'documentchunk')
        self.assertEqual(add_index_op.index.name, 'chunk_embedding_hnsw_idx')
        self.assertEqual(add_index_op.index.m, 16)
        self.assertEqual(add_index_op.index.ef_construction, 64)
        self.assertEqual(add_index_op.index.opclasses, ['vector_cosine_ops'])

    def test_migration_0013_sqlite_no_op(self):
        import importlib
        mod = importlib.import_module('workspaces.migrations.0013_documentchunk_hnsw_index')

        mock_editor = MagicMock()
        mock_editor.connection.vendor = 'sqlite'

        mod.create_hnsw_index(None, mock_editor)
        mock_editor.execute.assert_not_called()

        mod.drop_hnsw_index(None, mock_editor)
        mock_editor.execute.assert_not_called()

    def test_migration_0013_postgresql_execution(self):
        import importlib
        mod = importlib.import_module('workspaces.migrations.0013_documentchunk_hnsw_index')

        mock_editor = MagicMock()
        mock_editor.connection.vendor = 'postgresql'

        mod.create_hnsw_index(None, mock_editor)
        executed_sqls = [call.args[0] for call in mock_editor.execute.call_args_list]
        self.assertTrue(any('chunk_embedding_hnsw_idx' in sql for sql in executed_sqls))
        self.assertTrue(any('vector_cosine_ops' in sql for sql in executed_sqls))
        self.assertTrue(any('m = 16' in sql for sql in executed_sqls))

        mock_editor.reset_mock()
        mod.drop_hnsw_index(None, mock_editor)
        rollback_sqls = [call.args[0] for call in mock_editor.execute.call_args_list]
        self.assertTrue(any('DROP INDEX IF EXISTS chunk_embedding_hnsw_idx' in sql for sql in rollback_sqls))

    def test_migration_0015_fts_gin_index_declared_and_executes(self):
        import importlib
        loader = MigrationLoader(connection)
        self.assertIn(
            ('workspaces', '0015_documentchunk_fts_gin_index'),
            loader.disk_migrations,
            'Міграція 0015 повинна існувати на диску',
        )
        migration = loader.disk_migrations[('workspaces', '0015_documentchunk_fts_gin_index')]
        self.assertIn(('workspaces', '0014_remove_gemini'), migration.dependencies)

        sep_op = migration.operations[0]
        self.assertIsInstance(sep_op, migrations.SeparateDatabaseAndState)
        add_index_op = sep_op.state_operations[0]
        self.assertIsInstance(add_index_op, migrations.AddIndex)
        self.assertEqual(add_index_op.model_name, 'documentchunk')
        self.assertIsInstance(add_index_op.index, GinIndex)
        self.assertEqual(add_index_op.index.name, 'chunk_content_fts_gin_idx')

        mod = importlib.import_module('workspaces.migrations.0015_documentchunk_fts_gin_index')

        sqlite_editor = MagicMock()
        sqlite_editor.connection.vendor = 'sqlite'
        mod.create_fts_gin_index(None, sqlite_editor)
        sqlite_editor.execute.assert_not_called()
        mod.drop_fts_gin_index(None, sqlite_editor)
        sqlite_editor.execute.assert_not_called()

        pg_editor = MagicMock()
        pg_editor.connection.vendor = 'postgresql'
        mod.create_fts_gin_index(None, pg_editor)
        executed_sqls = [call.args[0] for call in pg_editor.execute.call_args_list]
        self.assertTrue(any('CREATE INDEX IF NOT EXISTS chunk_content_fts_gin_idx' in sql for sql in executed_sqls))
        self.assertTrue(any("to_tsvector('simple', content)" in sql for sql in executed_sqls))

        pg_editor.reset_mock()
        mod.drop_fts_gin_index(None, pg_editor)
        rollback_sqls = [call.args[0] for call in pg_editor.execute.call_args_list]
        self.assertTrue(any('DROP INDEX IF EXISTS chunk_content_fts_gin_idx' in sql for sql in rollback_sqls))

    def test_migration_0019_trgm_gin_index_declared_and_executes(self):
        import importlib
        loader = MigrationLoader(connection)
        self.assertIn(
            ('workspaces', '0019_documentchunk_trgm_gin_index'),
            loader.disk_migrations,
            'Міграція 0019 повинна існувати на диску',
        )
        migration = loader.disk_migrations[('workspaces', '0019_documentchunk_trgm_gin_index')]
        self.assertIn(('workspaces', '0018_rag_golden_case'), migration.dependencies)

        sep_op = migration.operations[0]
        self.assertIsInstance(sep_op, migrations.SeparateDatabaseAndState)
        add_index_op = sep_op.state_operations[0]
        self.assertIsInstance(add_index_op, migrations.AddIndex)
        self.assertEqual(add_index_op.model_name, 'documentchunk')
        self.assertIsInstance(add_index_op.index, GinIndex)
        self.assertEqual(add_index_op.index.name, 'chunk_content_trgm_gin_idx')
        self.assertEqual(add_index_op.index.opclasses, ['gin_trgm_ops'])

        mod = importlib.import_module('workspaces.migrations.0019_documentchunk_trgm_gin_index')

        sqlite_editor = MagicMock()
        sqlite_editor.connection.vendor = 'sqlite'
        mod.create_trgm_gin_index(None, sqlite_editor)
        sqlite_editor.execute.assert_not_called()
        mod.drop_trgm_gin_index(None, sqlite_editor)
        sqlite_editor.execute.assert_not_called()

        pg_editor = MagicMock()
        pg_editor.connection.vendor = 'postgresql'
        mod.create_trgm_gin_index(None, pg_editor)
        executed_sqls = [call.args[0] for call in pg_editor.execute.call_args_list]
        self.assertTrue(any('CREATE EXTENSION IF NOT EXISTS pg_trgm' in sql for sql in executed_sqls))
        self.assertTrue(any('CREATE INDEX IF NOT EXISTS chunk_content_trgm_gin_idx' in sql for sql in executed_sqls))
        self.assertTrue(any('gin_trgm_ops' in sql for sql in executed_sqls))

        pg_editor.reset_mock()
        mod.drop_trgm_gin_index(None, pg_editor)
        rollback_sqls = [call.args[0] for call in pg_editor.execute.call_args_list]
        self.assertTrue(any('DROP INDEX IF EXISTS chunk_content_trgm_gin_idx' in sql for sql in rollback_sqls))


class PgvectorSearchTests(SimpleTestCase):
    @override_settings(DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3'}})
    def test_uses_pgvector_false_on_sqlite(self):
        self.assertFalse(uses_pgvector())

    @patch('workspaces.rag.vector_search.uses_pgvector', return_value=False)
    @patch('workspaces.rag.vector_search.DocumentChunk')
    def test_search_with_pgvector_returns_scored_results(self, mock_chunk_model, _mock_uses_pgvector):
        chunk = MagicMock()
        chunk.content = 'FAQ текст'
        chunk.distance = 0.2
        chunk.document.original_filename = 'faq.md'

        queryset = MagicMock()
        queryset.annotate.return_value = queryset
        queryset.order_by.return_value = queryset
        queryset.select_related.return_value = queryset
        queryset.__getitem__.return_value = [chunk]
        mock_chunk_model.objects.filter.return_value = queryset

        results = search_with_pgvector(workspace=MagicMock(), query_vector=[0.1] * 768, top_k=3)

        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]['content'], 'FAQ текст')
        self.assertAlmostEqual(results[0]['score'], 0.8)

    @patch('workspaces.rag.vector_search.uses_pgvector', return_value=False)
    @patch('workspaces.rag.vector_search.DocumentChunk')
    def test_search_with_pgvector_catches_database_error_on_evaluation(self, mock_chunk_model, _mock_uses_pgvector):
        lazy_qs = MagicMock()
        lazy_qs.__iter__.side_effect = DatabaseError('pgvector query failed')

        queryset = MagicMock()
        queryset.annotate.return_value = queryset
        queryset.order_by.return_value = queryset
        queryset.select_related.return_value = queryset
        queryset.__getitem__.return_value = lazy_qs
        mock_chunk_model.objects.filter.return_value = queryset

        with self.assertLogs('workspaces.rag.vector_search', level='ERROR'):
            results = search_with_pgvector(workspace=MagicMock(), query_vector=[0.1] * 768, top_k=3)

        self.assertEqual(results, [])

    @patch('workspaces.rag.vector_search.transaction')
    def test_configure_hnsw_session_runs_iterative_scan_and_ef_search(self, mock_tx):
        from workspaces.rag.vector_search import _HNSW_CAPS

        _HNSW_CAPS.update({'iterative_scan': None, 'ef_search': None})
        mock_tx.atomic.return_value.__enter__ = MagicMock()
        mock_tx.atomic.return_value.__exit__ = MagicMock(return_value=False)
        cursor = MagicMock()

        _configure_hnsw_session(cursor, top_k=5)

        self.assertEqual(cursor.execute.call_count, 2)
        self.assertEqual(
            cursor.execute.call_args_list[0].args,
            ("SET LOCAL hnsw.iterative_scan = 'relaxed_order'",),
        )
        self.assertEqual(
            cursor.execute.call_args_list[1].args,
            ('SET LOCAL hnsw.ef_search = %s', [100]),
        )

    @patch('workspaces.rag.vector_search.transaction')
    def test_configure_hnsw_session_falls_back_when_iterative_scan_unsupported(self, mock_tx):
        from workspaces.rag.vector_search import _HNSW_CAPS

        _HNSW_CAPS.update({'iterative_scan': None, 'ef_search': None})
        mock_tx.atomic.return_value.__enter__ = MagicMock()
        mock_tx.atomic.return_value.__exit__ = MagicMock(return_value=False)
        cursor = MagicMock()
        cursor.execute.side_effect = [ProgrammingError('unrecognized parameter'), None]

        _configure_hnsw_session(cursor, top_k=15)

        self.assertFalse(_HNSW_CAPS['iterative_scan'])
        self.assertTrue(_HNSW_CAPS['ef_search'])
        self.assertEqual(cursor.execute.call_count, 2)
        self.assertEqual(
            cursor.execute.call_args_list[1].args,
            ('SET LOCAL hnsw.ef_search = %s', [150]),
        )

    def test_configure_hnsw_session_propagates_transient_db_error_without_poisoning_caps(self):
        from workspaces.rag.vector_search import _HNSW_CAPS

        _HNSW_CAPS.update({'iterative_scan': True, 'ef_search': True})
        cursor = MagicMock()
        cursor.execute.side_effect = DatabaseError('connection reset')

        with self.assertRaises(DatabaseError):
            _configure_hnsw_session(cursor, top_k=5)

        self.assertTrue(_HNSW_CAPS['iterative_scan'])
        self.assertTrue(_HNSW_CAPS['ef_search'])

    @patch('workspaces.rag.vector_search.transaction')
    def test_configure_hnsw_session_probe_propagates_transient_db_error(self, mock_tx):
        from workspaces.rag.vector_search import _HNSW_CAPS

        _HNSW_CAPS.update({'iterative_scan': None, 'ef_search': None})
        mock_tx.atomic.return_value.__enter__ = MagicMock()
        mock_tx.atomic.return_value.__exit__ = MagicMock(return_value=False)
        cursor = MagicMock()
        cursor.execute.side_effect = DatabaseError('connection reset')

        with self.assertRaises(DatabaseError):
            _configure_hnsw_session(cursor, top_k=5)

        self.assertIsNone(_HNSW_CAPS['iterative_scan'])
        self.assertIsNone(_HNSW_CAPS['ef_search'])

    @patch('workspaces.rag.vector_search._configure_hnsw_session')
    @patch('workspaces.rag.vector_search.connection')
    @patch('workspaces.rag.vector_search.transaction')
    @patch('workspaces.rag.vector_search.uses_pgvector', return_value=True)
    @patch('workspaces.rag.vector_search.DocumentChunk')
    def test_search_with_pgvector_configures_hnsw_when_pgvector_active(
        self,
        mock_chunk_model,
        _mock_uses_pgvector,
        mock_tx,
        mock_connection,
        mock_configure,
    ):
        mock_tx.atomic.return_value.__enter__ = MagicMock()
        mock_tx.atomic.return_value.__exit__ = MagicMock(return_value=False)
        mock_cursor = MagicMock()
        mock_connection.cursor.return_value.__enter__ = MagicMock(return_value=mock_cursor)
        mock_connection.cursor.return_value.__exit__ = MagicMock(return_value=False)

        chunk = MagicMock()
        chunk.pk = 1
        chunk.chunk_index = 0
        chunk.content = 'Tenant chunk'
        chunk.distance = 0.1
        chunk.document.original_filename = 'tenant.pdf'

        queryset = MagicMock()
        queryset.annotate.return_value = queryset
        queryset.order_by.return_value = queryset
        queryset.select_related.return_value = queryset
        queryset.__getitem__.return_value = [chunk]
        mock_chunk_model.objects.filter.return_value = queryset

        results = search_with_pgvector(workspace=MagicMock(), query_vector=[0.1] * 768, top_k=4)

        mock_configure.assert_called_once_with(mock_cursor, 4)
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]['document_name'], 'tenant.pdf')


class PostgresTrgmSearchTests(TestCase):
    """Інтеграційний тест українського нечіткого пошуку pg_trgm на PostgreSQL."""

    @unittest.skipUnless(connection.vendor == 'postgresql', 'PostgreSQL pg_trgm only')
    def test_ukrainian_inflected_query_matches_via_pg_trgm(self):
        from workspaces.models import Workspace, WorkspaceDocument
        from workspaces.rag.text_search import search_with_fulltext

        ws = Workspace.objects.create(name='UkrTrgmWS', model_names=['llama3'])
        doc = WorkspaceDocument.objects.create(
            workspace=ws,
            original_filename='enrollment.txt',
            status=WorkspaceDocument.Status.READY,
            file_size=64,
        )
        from django.conf import settings

        DocumentChunk.objects.create(
            document=doc,
            workspace=ws,
            chunk_index=0,
            content='Порядок реєстрації студента на онлайн-курс',
            embedding=[0.0] * settings.RAG_EMBED_DIMENSIONS,
        )

        results = search_with_fulltext(ws, 'реєстрації студентів', top_k=3)
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]['document_name'], 'enrollment.txt')
        self.assertGreater(results[0]['score'], 0.0)


class TestPgvectorRealDatabaseIsolation(TestCase):
    """Інтеграційна перевірка tenant/status ізоляції на реальному PostgreSQL + pgvector."""

    @unittest.skipUnless(connection.vendor == 'postgresql', 'Requires PostgreSQL + pgvector')
    def test_pgvector_search_isolates_workspace_and_failed_docs(self):
        from django.conf import settings

        from workspaces.models import Workspace, WorkspaceDocument

        dims = settings.RAG_EMBED_DIMENSIONS
        query_vec = [1.0] + [0.0] * (dims - 1)
        ws_a = Workspace.objects.create(name='PgIsoA', model_names=['llama3'])
        ws_b = Workspace.objects.create(name='PgIsoB', model_names=['llama3'])

        doc_a_ready = WorkspaceDocument.objects.create(
            workspace=ws_a,
            original_filename='a_ready.txt',
            status=WorkspaceDocument.Status.READY,
            file_size=32,
        )
        doc_a_failed = WorkspaceDocument.objects.create(
            workspace=ws_a,
            original_filename='a_failed.txt',
            status=WorkspaceDocument.Status.FAILED,
            file_size=32,
        )
        doc_b_ready = WorkspaceDocument.objects.create(
            workspace=ws_b,
            original_filename='b_ready.txt',
            status=WorkspaceDocument.Status.READY,
            file_size=32,
        )

        DocumentChunk.objects.create(
            workspace=ws_a,
            document=doc_a_ready,
            chunk_index=0,
            content='Allowed A ready chunk',
            embedding=query_vec,
        )
        DocumentChunk.objects.create(
            workspace=ws_a,
            document=doc_a_failed,
            chunk_index=0,
            content='Disallowed A failed chunk',
            embedding=query_vec,
        )
        DocumentChunk.objects.create(
            workspace=ws_b,
            document=doc_b_ready,
            chunk_index=0,
            content='Disallowed B ready chunk',
            embedding=query_vec,
        )

        results = search_with_pgvector(ws_a, query_vec, top_k=5)
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]['document_name'], 'a_ready.txt')
        self.assertEqual(results[0]['content'], 'Allowed A ready chunk')

    @unittest.skipUnless(connection.vendor == 'postgresql', 'Requires PostgreSQL FTS GIN index')
    def test_fts_gin_index_matches_coalesce_expression_and_returns_hits(self):
        from django.conf import settings

        from workspaces.models import Workspace, WorkspaceDocument
        from workspaces.rag.text_search import search_with_fulltext

        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT indexdef FROM pg_indexes WHERE indexname = 'chunk_content_fts_gin_idx';"
            )
            row = cursor.fetchone()
        self.assertIsNotNone(row)
        self.assertIn('coalesce(content', row[0].lower())

        ws = Workspace.objects.create(name='PgFtsWS', model_names=['llama3'])
        doc = WorkspaceDocument.objects.create(
            workspace=ws,
            original_filename='syllabus.txt',
            status=WorkspaceDocument.Status.READY,
            file_size=64,
        )
        DocumentChunk.objects.create(
            workspace=ws,
            document=doc,
            chunk_index=0,
            content='Дедлайн здачі лабораторної роботи встановлюється викладачем.',
            embedding=[0.0] * settings.RAG_EMBED_DIMENSIONS,
        )

        hits = search_with_fulltext(ws, 'дедлайн лабораторної', top_k=3)
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0]['document_name'], 'syllabus.txt')
