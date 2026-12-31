"""Юніт-тести RAG 2.0: EmbeddingProvider, rerank_chunks та історія RagGoldenEvalRun."""
from unittest.mock import MagicMock, patch

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from llm.base import LLMProviderError
from workspaces.models import RagGoldenCase, RagGoldenEvalRun, Workspace
from workspaces.rag.embeddings import (
    OllamaEmbeddingProvider,
    OpenAICompatibleEmbeddingProvider,
    resolve_embedding_provider,
)
from workspaces.rag.rerank import rerank_chunks

User = get_user_model()


class EmbeddingProviderTests(TestCase):
    """Тести абстракції EmbeddingProvider."""

    def setUp(self):
        self.ollama_ws = Workspace.objects.create(
            name='Ollama WS',
            llm_provider=Workspace.LLMProvider.OLLAMA,
        )
        self.openai_ws = Workspace.objects.create(
            name='OpenAI WS',
            llm_provider=Workspace.LLMProvider.OPENAI_COMPAT,
            openai_base_url='https://llm.example.com/v1',
        )
        self.openai_ws.openai_api_key = 'sk-test-secret'
        self.openai_ws.save()

    def test_resolve_defaults_to_ollama_when_openai_embed_model_unset(self):
        with override_settings(RAG_OPENAI_EMBED_MODEL='', RAG_EMBED_MODEL='nomic-embed-text'):
            provider, model, is_ollama = resolve_embedding_provider(self.openai_ws)
        self.assertIsInstance(provider, OllamaEmbeddingProvider)
        self.assertEqual(model, 'nomic-embed-text')
        self.assertTrue(is_ollama)

    @patch('workspaces.rag.embeddings.validate_openai_base_url', side_effect=lambda u: u)
    def test_resolve_uses_openai_compat_when_configured(self, _mock_validate):
        with override_settings(RAG_OPENAI_EMBED_MODEL='text-embedding-3-small'):
            provider, model, is_ollama = resolve_embedding_provider(self.openai_ws)
        self.assertIsInstance(provider, OpenAICompatibleEmbeddingProvider)
        self.assertEqual(model, 'text-embedding-3-small')
        self.assertFalse(is_ollama)

    @patch('workspaces.rag.embeddings.validate_openai_base_url', side_effect=lambda u: u)
    @patch('workspaces.rag.embeddings._get_shared_openai_session')
    @override_settings(RAG_EMBED_DIMENSIONS=2)
    def test_openai_compat_embed_batch_sorts_by_index(self, mock_session_fn, _mock_validate):
        resp = MagicMock()
        resp.status_code = 200
        resp.json.return_value = {
            'data': [
                {'index': 1, 'embedding': [0.2, 0.3]},
                {'index': 0, 'embedding': [0.1, 0.9]},
            ],
        }
        cm = MagicMock()
        cm.__enter__.return_value = resp
        cm.__exit__.return_value = False
        mock_session_fn.return_value.post.return_value = cm

        provider = OpenAICompatibleEmbeddingProvider(
            base_url='https://llm.example.com/v1',
            api_key='sk-test',
        )
        vectors = provider.embed_batch('text-embedding-3-small', ['first', 'second'])
        self.assertEqual(vectors, [[0.1, 0.9], [0.2, 0.3]])
        mock_session_fn.return_value.post.assert_called_once()
        self.assertFalse(mock_session_fn.return_value.post.call_args.kwargs['allow_redirects'])

    @patch('workspaces.rag.embeddings.validate_openai_base_url', side_effect=lambda u: u)
    def test_openai_compat_rejects_control_chars_in_api_key(self, _mock_validate):
        with self.assertRaises(ValueError):
            OpenAICompatibleEmbeddingProvider(
                base_url='https://llm.example.com/v1',
                api_key='sk-bad\r\nInjected: 1',
            )

    @patch('workspaces.rag.embeddings.validate_openai_base_url', side_effect=lambda u: u)
    @patch('workspaces.rag.embeddings._get_shared_openai_session')
    def test_openai_compat_rejects_redirect_and_invalid_vectors(self, mock_session_fn, _mock_validate):
        resp_redir = MagicMock(status_code=302)
        cm = MagicMock()
        cm.__enter__.return_value = resp_redir
        cm.__exit__.return_value = False
        mock_session_fn.return_value.post.return_value = cm

        provider = OpenAICompatibleEmbeddingProvider(base_url='https://llm.example.com/v1')
        with self.assertRaises(LLMProviderError):
            provider.embed_batch('m', ['hello'])

        resp_nan = MagicMock(status_code=200)
        resp_nan.json.return_value = {'data': [{'index': 0, 'embedding': [float('nan')]}]}
        cm.__enter__.return_value = resp_nan
        with override_settings(RAG_EMBED_DIMENSIONS=1):
            with self.assertRaises(ValueError):
                provider.embed_batch('m', ['hello'])

        resp_bool_idx = MagicMock(status_code=200)
        resp_bool_idx.json.return_value = {'data': [{'index': True, 'embedding': [0.5]}]}
        cm.__enter__.return_value = resp_bool_idx
        with override_settings(RAG_EMBED_DIMENSIONS=1):
            with self.assertRaises(ValueError):
                provider.embed_batch('m', ['hello'])


class RerankTests(TestCase):
    """Тести легкого лексичного reranking."""

    def test_rerank_boosts_exact_query_token_and_phrase_match(self):
        chunks = [
            {
                'content': 'Загальна інформація про платформу та реєстрацію.',
                'document_name': 'intro.md',
                'score': 0.9,
            },
            {
                'content': 'Щоб отримати сертифікат, потрібно набрати 60% балів.',
                'document_name': 'certificate.md',
                'score': 0.75,
            },
        ]
        reranked = rerank_chunks('Як отримати сертифікат?', chunks, top_k=2)
        self.assertEqual(reranked[0]['document_name'], 'certificate.md')
        self.assertIn('rerank_score', reranked[0])

    def test_rerank_handles_zero_top_k_and_malformed_fields(self):
        chunks = [
            {'content': 123, 'document_name': None, 'score': float('nan')},
            {'content': 'Сертифікат курсу', 'document_name': 'faq.md', 'score': None},
        ]
        self.assertEqual(rerank_chunks('сертифікат', chunks, top_k=0), [])
        res = rerank_chunks('сертифікат', chunks, top_k=2)
        self.assertEqual(len(res), 2)
        self.assertEqual(res[0]['document_name'], 'faq.md')


class GoldenEvalHistoryTests(TestCase):
    """Тести збереження та видачі історії прогонів Golden QA."""

    def setUp(self):
        self.admin = User.objects.create_user(
            username='rag_admin',
            password='pw',
            is_staff=True,
        )
        self.workspace = Workspace.objects.create(name='Golden History WS')
        self.case = RagGoldenCase.objects.create(
            workspace=self.workspace,
            question='Як отримати сертифікат?',
            expected_keyword='сертифікат',
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.admin)

    @patch('workspaces.golden_views.run_golden_eval')
    def test_evaluate_persists_run_and_get_returns_history(self, mock_eval):
        mock_eval.return_value = {
            'total': 1,
            'passed': 1,
            'vector_skipped_count': 0,
            'hit_rate': 1.0,
            'mrr': 1.0,
            'avg_top_score': 0.88,
            'top_k': 5,
            'elapsed_ms': 42,
            'cases': [],
        }

        post_res = self.client.post(
            f'/api/workspaces/{self.workspace.id}/rag-golden/run/',
            {'top_k': 5},
            format='json',
        )
        self.assertEqual(post_res.status_code, 200)
        self.assertIn('run_id', post_res.data)
        self.assertEqual(RagGoldenEvalRun.objects.filter(workspace=self.workspace).count(), 1)

        get_res = self.client.get(f'/api/workspaces/{self.workspace.id}/rag-golden/')
        self.assertEqual(get_res.status_code, 200)
        self.assertEqual(len(get_res.data['history']), 1)
        self.assertEqual(get_res.data['history'][0]['passed'], 1)
        self.assertEqual(get_res.data['history'][0]['mrr'], 1.0)

    def test_zero_case_eval_does_not_persist_run(self):
        RagGoldenCase.objects.filter(workspace=self.workspace).delete()
        post_res = self.client.post(
            f'/api/workspaces/{self.workspace.id}/rag-golden/run/',
            {'top_k': 5},
            format='json',
        )
        self.assertEqual(post_res.status_code, 200)
        self.assertIsNone(post_res.data.get('id'))
        self.assertEqual(RagGoldenEvalRun.objects.filter(workspace=self.workspace).count(), 0)
