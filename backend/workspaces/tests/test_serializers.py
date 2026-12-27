"""Unit-тести для WorkspaceSerializer."""
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings

from workspaces.models import Workspace
from workspaces.serializers import WorkspaceBriefSerializer, WorkspaceSerializer

User = get_user_model()


@override_settings(
    MEILISEARCH_URL='',
    MEILISEARCH_API_KEY='',
)
class WorkspaceSerializerTests(TestCase):
    """Валідація провайдера, Meilisearch та model_names."""

    def setUp(self):
        self.user = User.objects.create_user(username='admin', password='pass')

    def test_rejects_gemini_provider(self):
        serializer = WorkspaceSerializer(data={
            'name': 'Local',
            'llm_provider': 'gemini',
            'model_names': ['llama3.2'],
        })
        self.assertFalse(serializer.is_valid())
        self.assertIn('llm_provider', serializer.errors)

    def test_rejects_gemini_api_key_even_when_blank(self):
        serializer = WorkspaceSerializer(data={
            'name': 'Local',
            'model_names': ['llama3.2'],
            'gemini_api_key': '',
        })
        self.assertFalse(serializer.is_valid())
        self.assertIn('gemini_api_key', serializer.errors)

    def test_ollama_workspace_without_provider_is_valid(self):
        serializer = WorkspaceSerializer(data={
            'name': 'Local',
            'model_names': ['llama3.2'],
        })
        self.assertTrue(serializer.is_valid(), serializer.errors)

    def test_single_model_limit(self):
        """Workspace приймає лише одну модель."""
        serializer = WorkspaceSerializer(data={
            'name': 'Multi',
            'model_names': ['llama3', 'mistral'],
        })
        self.assertFalse(serializer.is_valid())
        self.assertIn('model_names', serializer.errors)

    def test_meilisearch_requires_url(self):
        """Meilisearch search_source вимагає URL."""
        serializer = WorkspaceSerializer(data={
            'name': 'MS',
            'search_source': Workspace.SearchSource.MEILISEARCH,
            'meilisearch_api_key': 'key',
        })
        self.assertFalse(serializer.is_valid())
        self.assertIn('meilisearch_url', serializer.errors)

    @patch(
        'workspaces.rag.meilisearch_http.socket.getaddrinfo',
        return_value=[(2, 1, 6, '', ('93.184.216.34', 443))],
    )
    def test_meilisearch_requires_api_key(self, _mock_dns):
        """Meilisearch search_source вимагає API key."""
        serializer = WorkspaceSerializer(data={
            'name': 'MS',
            'search_source': Workspace.SearchSource.MEILISEARCH,
            'meilisearch_url': 'https://meili.example.com',
        })
        self.assertFalse(serializer.is_valid())
        self.assertIn('meilisearch_api_key', serializer.errors)

    @override_settings(
        MEILISEARCH_URL='http://meili.local',
        MEILISEARCH_API_KEY='global-key',
    )
    def test_meilisearch_uses_global_settings(self):
        """Глобальні MEILISEARCH_* з .env задовольняють валідацію."""
        serializer = WorkspaceSerializer(data={
            'name': 'MS global',
            'search_source': Workspace.SearchSource.HYBRID,
        })
        self.assertTrue(serializer.is_valid(), serializer.errors)

    def test_create_workspace_with_users(self):
        """create зберігає workspace і прив'язує користувачів."""
        serializer = WorkspaceSerializer(data={
            'name': 'Support',
            'model_names': ['llama3'],
            'user_ids': [self.user.pk],
        })
        self.assertTrue(serializer.is_valid(), serializer.errors)
        workspace = serializer.save()
        self.assertEqual(workspace.users.count(), 1)

    def test_workspace_brief_serializer_exposes_has_system_prompt_only(self):
        """WorkspaceBriefSerializer повертає has_system_prompt, а не сирий system_prompt."""
        ws_with = Workspace.objects.create(
            name='WithPrompt',
            system_prompt='Secret instructions',
            model_names=['llama3'],
        )
        ws_without = Workspace.objects.create(
            name='WithoutPrompt',
            system_prompt='   ',
            model_names=['llama3'],
        )
        data_with = WorkspaceBriefSerializer(ws_with).data
        data_without = WorkspaceBriefSerializer(ws_without).data
        self.assertNotIn('system_prompt', data_with)
        self.assertTrue(data_with['has_system_prompt'])
        self.assertFalse(data_without['has_system_prompt'])

    def test_openai_compat_requires_base_url_unless_global_set(self):
        serializer = WorkspaceSerializer(data={
            'name': 'Remote vLLM',
            'llm_provider': Workspace.LLMProvider.OPENAI_COMPAT,
            'model_names': ['Qwen/Qwen2.5-7B'],
        })
        self.assertFalse(serializer.is_valid())
        self.assertIn('openai_base_url', serializer.errors)

    @patch(
        'llm.openai_compat_provider.socket.getaddrinfo',
        return_value=[(2, 1, 6, '', ('93.184.216.34', 443))],
    )
    def test_openai_compat_encrypts_api_key_and_exposes_flag(self, _mock_dns):
        serializer = WorkspaceSerializer(data={
            'name': 'Remote vLLM',
            'llm_provider': Workspace.LLMProvider.OPENAI_COMPAT,
            'openai_base_url': 'https://llm.example.com/v1',
            'openai_api_key': 'sk-live-secret',
            'model_names': ['Qwen/Qwen2.5-7B'],
        })
        self.assertTrue(serializer.is_valid(), serializer.errors)
        ws = serializer.save()

        self.assertTrue(ws.openai_api_key.startswith('enc:v2:'))
        data = WorkspaceSerializer(ws).data
        self.assertTrue(data['openai_api_key_set'])
        self.assertNotIn('openai_api_key', data)
