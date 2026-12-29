"""Unit-тести ingest_workspace_document (P0: embed поза atomic + bulk_create)."""
from unittest.mock import MagicMock, patch

from django.test import TestCase, override_settings

from workspaces.models import DocumentChunk, Workspace, WorkspaceDocument
from workspaces.rag.service import ingest_workspace_document


@override_settings(
    RAG_CHUNK_SIZE=800,
    RAG_CHUNK_OVERLAP=100,
    RAG_EMBED_MODEL='nomic-embed-text',
)
class IngestWorkspaceDocumentTests(TestCase):
    def setUp(self):
        self.workspace = Workspace.objects.create(
            name='RAG WS',
            model_names=['llama3'],
        )
        self.document = WorkspaceDocument.objects.create(
            workspace=self.workspace,
            original_filename='faq.md',
            file_size=10,
            status=WorkspaceDocument.Status.PROCESSING,
        )
        self.document.file = MagicMock()
        self.document.file.path = '/tmp/faq.md'

    @patch('workspaces.rag.ingest.OllamaService')
    @patch(
        'workspaces.rag.ingest.extract_text_from_file',
        return_value='Короткий FAQ текст для індексації.',
    )
    def test_ingest_creates_chunks_and_marks_ready(self, _extract, mock_ollama_cls):
        mock_ollama_cls.return_value.embed.return_value = [0.1] * 768

        ingest_workspace_document(self.document)

        self.document.refresh_from_db()
        self.assertEqual(self.document.status, WorkspaceDocument.Status.READY)
        self.assertGreaterEqual(self.document.chunk_count, 1)
        self.assertEqual(
            DocumentChunk.objects.filter(document=self.document).count(),
            self.document.chunk_count,
        )
        mock_ollama_cls.return_value.embed.assert_called()

    @patch('workspaces.rag.ingest.OllamaService')
    @patch(
        'workspaces.rag.ingest.extract_text_from_file',
        side_effect=ValueError('bad file'),
    )
    def test_ingest_marks_failed_on_error(self, _extract, mock_ollama_cls):
        with self.assertRaises(ValueError):
            ingest_workspace_document(self.document)

        self.document.refresh_from_db()
        self.assertEqual(self.document.status, WorkspaceDocument.Status.FAILED)
        self.assertIn('bad file', self.document.error_message)
        self.assertEqual(
            DocumentChunk.objects.filter(document=self.document).count(),
            0,
        )

    @patch('workspaces.rag.ingest.OllamaService')
    @patch(
        'workspaces.rag.ingest.extract_text_from_file',
        return_value='Текст для embeddings.',
    )
    def test_ingest_marks_failed_when_embed_raises(self, _extract, mock_ollama_cls):
        """Падіння Ollama embed → документ FAILED, без чанків."""
        import requests

        mock_ollama_cls.return_value.embed.side_effect = requests.RequestException(
            'ollama down',
        )
        with self.assertRaises(requests.RequestException):
            ingest_workspace_document(self.document)

        self.document.refresh_from_db()
        self.assertEqual(self.document.status, WorkspaceDocument.Status.FAILED)
        self.assertIn('ollama down', self.document.error_message)
        self.assertEqual(
            DocumentChunk.objects.filter(document=self.document).count(),
            0,
        )

    @override_settings(
        RAG_EMBED_BATCH_SIZE=2,
        RAG_EMBED_BATCH_PAUSE_SECONDS=0.0,
        OLLAMA_INGEST_SLOT_WAIT_SECONDS=5.0,
    )
    @patch('workspaces.rag.ingest.release_ollama_slot')
    @patch('workspaces.rag.ingest.acquire_ollama_slot', side_effect=['tok1', 'tok2'])
    @patch('workspaces.rag.ingest.OllamaService')
    @patch(
        'workspaces.rag.ingest.split_text_into_chunks',
        return_value=['c1', 'c2', 'c3'],
    )
    @patch(
        'workspaces.rag.ingest.extract_text_from_file',
        return_value='text',
    )
    def test_ingest_batches_chunks_and_acquires_slot_per_batch(
        self,
        _extract,
        _split,
        mock_ollama_cls,
        mock_acquire,
        mock_release,
    ):
        mock_ollama = mock_ollama_cls.return_value
        mock_ollama.embed_batch.side_effect = [
            [[0.1] * 768, [0.3] * 768],
            [[0.5] * 768],
        ]

        ingest_workspace_document(self.document)

        self.document.refresh_from_db()
        self.assertEqual(self.document.status, WorkspaceDocument.Status.READY)
        self.assertEqual(self.document.chunk_count, 3)
        self.assertEqual(mock_ollama.embed_batch.call_count, 2)
        self.assertEqual(mock_acquire.call_count, 2)
        self.assertEqual(
            [c.args[0] for c in mock_release.call_args_list],
            ['tok1', 'tok2'],
        )

    def test_mark_document_failed_atomic_skips_deleted_and_ready_docs(self):
        """mark_document_failed_atomic не падає на видаленому документі і не затирає READY."""
        from workspaces.models import DocumentChunk
        from workspaces.rag.ingest import mark_document_failed_atomic

        self.document.status = WorkspaceDocument.Status.READY
        self.document.chunk_count = 1
        self.document.save(update_fields=['status', 'chunk_count'])
        DocumentChunk.objects.create(
            document=self.document,
            workspace=self.workspace,
            chunk_index=0,
            content='valid chunk',
            embedding=[0.1] * 768,
        )

        # READY document must not be clobbered by a stale failure
        mark_document_failed_atomic(self.document, RuntimeError('stale retry failure'))
        self.document.refresh_from_db()
        self.assertEqual(self.document.status, WorkspaceDocument.Status.READY)
        self.assertEqual(self.document.chunk_count, 1)
        self.assertEqual(DocumentChunk.objects.filter(document=self.document).count(), 1)

        # Deleted document must not raise DatabaseError
        deleted_pk = self.document.pk
        self.document.delete()
        self.document.pk = deleted_pk
        mark_document_failed_atomic(self.document, RuntimeError('deleted mid-ingest'))

    @override_settings(
        RAG_EMBED_BATCH_SIZE=16,
        RAG_EMBED_BATCH_PAUSE_SECONDS=0.0,
    )
    @patch('workspaces.rag.ingest.OllamaService')
    @patch('workspaces.rag.ingest.split_text_into_chunks')
    @patch('workspaces.rag.ingest.extract_text_from_file', return_value='text')
    def test_incremental_ingest_reuses_unchanged_chunk_embeddings(
        self,
        _extract,
        mock_split,
        mock_ollama_cls,
    ):
        mock_ollama = mock_ollama_cls.return_value
        vec_a = [0.1] * 768
        vec_b = [0.2] * 768
        vec_c = [0.3] * 768

        # 1. Перша індексація: зберігає 64-символьний SHA-256 content_hash.
        mock_split.return_value = ['chunk A', 'chunk B']
        mock_ollama.embed_batch.return_value = [vec_a, vec_b]
        ingest_workspace_document(self.document)

        chunks_v1 = list(
            DocumentChunk.objects.filter(document=self.document).order_by('chunk_index'),
        )
        self.assertEqual(len(chunks_v1), 2)
        self.assertEqual(len(chunks_v1[0].content_hash), 64)
        self.assertEqual(len(chunks_v1[1].content_hash), 64)
        mock_ollama.embed_batch.assert_called_once_with(
            'nomic-embed-text',
            ['chunk A', 'chunk B'],
        )

        # 2. Часткове оновлення: 'chunk A' без змін, 'chunk C' новий → embed лише для 'chunk C'.
        mock_ollama.embed_batch.reset_mock()
        mock_split.return_value = ['chunk A', 'chunk C']
        mock_ollama.embed_batch.return_value = [vec_c]
        ingest_workspace_document(self.document)

        mock_ollama.embed_batch.assert_called_once_with(
            'nomic-embed-text',
            ['chunk C'],
        )
        chunks_v2 = list(
            DocumentChunk.objects.filter(document=self.document).order_by('chunk_index'),
        )
        self.assertEqual([c.content for c in chunks_v2], ['chunk A', 'chunk C'])
        self.assertAlmostEqual(chunks_v2[0].embedding[0], 0.1, places=5)
        self.assertAlmostEqual(chunks_v2[1].embedding[0], 0.3, places=5)

        # 3. Повторна індексація без змін → 0 викликів embed_batch.
        mock_ollama.embed_batch.reset_mock()
        ingest_workspace_document(self.document)
        mock_ollama.embed_batch.assert_not_called()
        self.document.refresh_from_db()
        self.assertEqual(self.document.status, WorkspaceDocument.Status.READY)
        self.assertEqual(self.document.chunk_count, 2)

        # 4. Зміна RAG_EMBED_MODEL інвалідує кешовані хеші та перераховує вектори.
        self.document.file = MagicMock()
        self.document.file.path = '/tmp/faq.md'
        mock_ollama.embed_batch.reset_mock()
        mock_ollama.embed_batch.return_value = [[0.7] * 768, [0.8] * 768]
        with override_settings(RAG_EMBED_MODEL='bge-m3'):
            ingest_workspace_document(self.document)
        mock_ollama.embed_batch.assert_called_once_with('bge-m3', ['chunk A', 'chunk C'])

    @override_settings(
        RAG_EMBED_BATCH_SIZE=16,
        RAG_EMBED_BATCH_PAUSE_SECONDS=0.0,
    )
    @patch('workspaces.rag.ingest.OllamaService')
    @patch('workspaces.rag.ingest.split_text_into_chunks', return_value=['dup', 'unique', 'dup'])
    @patch('workspaces.rag.ingest.extract_text_from_file', return_value='text')
    def test_incremental_ingest_deduplicates_identical_chunks_and_ignores_empty_vectors(
        self,
        _extract,
        _split,
        mock_ollama_cls,
    ):
        from django.db import connection

        DocumentChunk.objects.create(
            document=self.document,
            workspace=self.workspace,
            chunk_index=0,
            content='dup',
            content_hash='',
            embedding=[0.9] * 768 if connection.vendor == 'postgresql' else [],
        )
        mock_ollama = mock_ollama_cls.return_value
        mock_ollama.embed_batch.return_value = [[0.4] * 768, [0.5] * 768]

        ingest_workspace_document(self.document)

        mock_ollama.embed_batch.assert_called_once_with(
            'nomic-embed-text',
            ['dup', 'unique'],
        )
        chunks = list(DocumentChunk.objects.filter(document=self.document).order_by('chunk_index'))
        self.assertEqual(len(chunks), 3)
        self.assertAlmostEqual(chunks[0].embedding[0], 0.4, places=5)
        self.assertAlmostEqual(chunks[2].embedding[0], 0.4, places=5)

    @override_settings(
        RAG_EMBED_BATCH_SIZE=16,
        RAG_EMBED_BATCH_PAUSE_SECONDS=0.0,
    )
    @patch('workspaces.rag.ingest.OllamaService')
    @patch('workspaces.rag.ingest.split_text_into_chunks')
    @patch('workspaces.rag.ingest.extract_text_from_file', return_value='text')
    def test_incremental_chunk_diff_preserves_pks_updates_changed_and_deletes_trailing(
        self,
        _extract,
        mock_split,
        mock_ollama_cls,
    ):
        mock_ollama = mock_ollama_cls.return_value
        mock_split.return_value = ['c0', 'c1', 'c2']
        mock_ollama.embed_batch.return_value = [[0.1] * 768, [0.2] * 768, [0.3] * 768]

        ingest_workspace_document(self.document)
        initial_pks = list(
            DocumentChunk.objects.filter(document=self.document)
            .order_by('chunk_index')
            .values_list('pk', flat=True),
        )
        self.assertEqual(len(initial_pks), 3)

        # Modify c1 and shrink from 3 chunks to 2 chunks; c0 must keep the exact same PK.
        mock_split.return_value = ['c0', 'c1-edited']
        mock_ollama.embed_batch.reset_mock()
        mock_ollama.embed_batch.return_value = [[0.9] * 768]

        ingest_workspace_document(self.document)

        updated_chunks = list(
            DocumentChunk.objects.filter(document=self.document).order_by('chunk_index'),
        )
        self.assertEqual(len(updated_chunks), 2)
        self.assertEqual(updated_chunks[0].pk, initial_pks[0])
        self.assertEqual(updated_chunks[1].pk, initial_pks[1])
        self.assertEqual(updated_chunks[1].content, 'c1-edited')
        self.assertAlmostEqual(updated_chunks[1].embedding[0], 0.9, places=5)
        mock_ollama.embed_batch.assert_called_once()
        self.assertEqual(mock_ollama.embed_batch.call_args.args[1], ['c1-edited'])
        self.assertFalse(DocumentChunk.objects.filter(pk=initial_pks[2]).exists())

        # Grow from 2 to 4 chunks (tests to_create branch while preserving PKs 0..1)
        mock_split.return_value = ['c0', 'c1-edited', 'c2-new', 'c3-new']
        mock_ollama.embed_batch.reset_mock()
        mock_ollama.embed_batch.return_value = [[0.4] * 768, [0.5] * 768]
        ingest_workspace_document(self.document)

        grown_chunks = list(
            DocumentChunk.objects.filter(document=self.document).order_by('chunk_index'),
        )
        self.assertEqual(len(grown_chunks), 4)
        self.assertEqual(grown_chunks[0].pk, initial_pks[0])
        self.assertEqual(grown_chunks[1].pk, initial_pks[1])
        self.assertEqual(grown_chunks[2].content, 'c2-new')
        self.assertEqual(grown_chunks[3].content, 'c3-new')

        # Failed re-ingest of READY document preserves READY status and all existing chunks
        mock_ollama.embed_batch.side_effect = RuntimeError('OllamaBusy')
        mock_split.return_value = ['c0', 'c1-edited', 'c2-new', 'c3-new', 'c4-new']
        with self.assertRaisesRegex(RuntimeError, 'OllamaBusy'):
            ingest_workspace_document(self.document)
        self.document.refresh_from_db()
        self.assertEqual(self.document.status, WorkspaceDocument.Status.READY)
        self.assertEqual(DocumentChunk.objects.filter(document=self.document).count(), 4)


