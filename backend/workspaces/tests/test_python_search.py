"""Unit-тести Python fallback RAG-пошуку."""
from unittest.mock import MagicMock, patch

from django.db import DatabaseError
from django.test import SimpleTestCase

from workspaces.rag.python_search import search_with_python


class PythonSearchTests(SimpleTestCase):
    @patch('workspaces.rag.python_search.DocumentChunk')
    def test_empty_chunks(self, mock_chunk_model):
        queryset = MagicMock()
        queryset.only.return_value.iterator.return_value = []
        mock_chunk_model.objects.filter.return_value.select_related.return_value = queryset

        self.assertEqual(search_with_python(MagicMock(), [1.0], 3), [])

    @patch('workspaces.rag.python_search.cosine_similarity', return_value=0.8)
    @patch('workspaces.rag.python_search.DocumentChunk')
    def test_returns_scored_chunk(self, mock_chunk_model, _mock_sim):
        chunk = MagicMock()
        chunk.pk = 1
        chunk.chunk_index = 4
        chunk.embedding = [0.5, 0.5]
        chunk.content = 'контент'
        chunk.document.original_filename = 'doc.txt'

        queryset = MagicMock()
        queryset.only.return_value.iterator.return_value = [chunk]
        mock_chunk_model.objects.filter.return_value.select_related.return_value = queryset

        results = search_with_python(MagicMock(), [1.0, 0.0], top_k=1)

        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]['id'], 1)
        self.assertEqual(results[0]['chunk_index'], 4)
        self.assertEqual(results[0]['document_name'], 'doc.txt')

    @patch('workspaces.rag.python_search.DocumentChunk')
    def test_iterator_database_error_returns_empty(self, mock_chunk_model):
        queryset = MagicMock()
        queryset.only.return_value.iterator.side_effect = DatabaseError('cursor lost')
        mock_chunk_model.objects.filter.return_value.select_related.return_value = queryset

        with self.assertLogs('workspaces.rag.python_search', level='ERROR'):
            results = search_with_python(MagicMock(), [1.0, 0.0], top_k=3)

        self.assertEqual(results, [])
