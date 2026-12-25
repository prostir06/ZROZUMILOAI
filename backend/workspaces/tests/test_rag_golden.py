"""Тести сервісу оцінки та API для Golden QA Set (RAG)."""
from types import SimpleNamespace
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from workspaces.golden_views import MAX_GOLDEN_CASES_PER_WORKSPACE
from workspaces.models import RagGoldenCase, Workspace
from workspaces.rag.golden_eval import evaluate_golden_case, run_golden_eval

User = get_user_model()


class GoldenEvalServiceTests(APITestCase):
    """Юніт-тести evaluate_golden_case та run_golden_eval."""

    def setUp(self):
        self.workspace = Workspace.objects.create(
            name='Eval Workspace',
            model_names=['gemma3:latest'],
        )

    def test_evaluate_golden_case_matches_doc_and_keyword_case_insensitive(self):
        case = SimpleNamespace(
            id=1,
            question='Що таке декоратор?',
            expected_document='SYLLABUS.PDF',
            expected_keyword='ФУНКЦІЯ',
        )
        results = [
            {
                'document_name': 'syllabus.pdf',
                'score': 0.91234,
                'content': 'Вступ до курсу.',
            },
            {
                'source': 'Advanced Syllabus.pdf',
                'score': 0.75,
                'content': 'Декоратор — це функція вищого порядку.',
            },
        ]

        res = evaluate_golden_case(case, results)
        self.assertTrue(res['passed'])
        self.assertEqual(res['matched_rank'], 2)
        self.assertEqual(res['top_score'], 0.9123)
        self.assertEqual(res['top_document'], 'syllabus.pdf')

    def test_evaluate_golden_case_handles_empty_and_invalid_scores(self):
        case = SimpleNamespace(
            id=2,
            question='Тест',
            expected_document='guide.md',
            expected_keyword='',
        )
        self.assertEqual(
            evaluate_golden_case(case, []),
            {
                'id': 2,
                'question': 'Тест',
                'expected_document': 'guide.md',
                'expected_keyword': '',
                'passed': False,
                'matched_rank': None,
                'top_score': 0.0,
                'top_document': '',
            },
        )

        nan_res = evaluate_golden_case(
            case,
            [{'source': 'other.md', 'score': float('nan'), 'content': 'text'}],
        )
        self.assertFalse(nan_res['passed'])
        self.assertIsNone(nan_res['matched_rank'])
        self.assertEqual(nan_res['top_score'], 0.0)
        self.assertEqual(nan_res['top_document'], 'other.md')

        bool_res = evaluate_golden_case(
            case,
            [{'document_name': 'guide.md', 'score': True, 'content': 'ok'}],
        )
        self.assertTrue(bool_res['passed'])
        self.assertEqual(bool_res['top_score'], 0.0)

    @patch('workspaces.rag.golden_eval.search_workspace_context')
    def test_run_golden_eval_computes_hit_rate_mrr_and_avg_top_score(self, mock_search):
        c1 = RagGoldenCase.objects.create(
            workspace=self.workspace,
            question='Питання 1',
            expected_document='doc1.pdf',
        )
        c2 = RagGoldenCase.objects.create(
            workspace=self.workspace,
            question='Питання 2',
            expected_keyword='ключ',
        )
        c3 = RagGoldenCase.objects.create(
            workspace=self.workspace,
            question='Питання 3',
            expected_document='missing.pdf',
        )

        mock_search.side_effect = [
            [{'document_name': 'doc1.pdf', 'score': 0.9, 'content': 'a'}],
            [
                {'document_name': 'other.pdf', 'score': 0.6, 'content': 'нічого'},
                {'document_name': 'doc2.pdf', 'score': 0.5, 'content': 'тут є Ключ'},
            ],
            [{'document_name': 'unrelated.pdf', 'score': 0.3, 'content': 'текст'}],
        ]

        summary = run_golden_eval(self.workspace, [c1, c2, c3], top_k=5)
        self.assertEqual(summary['total'], 3)
        self.assertEqual(summary['passed'], 2)
        self.assertEqual(summary['hit_rate'], round(2 / 3, 4))
        self.assertEqual(summary['mrr'], round((1.0 + 0.5 + 0.0) / 3, 4))
        self.assertEqual(summary['avg_top_score'], round((0.9 + 0.6 + 0.3) / 3, 4))
        self.assertEqual(summary['top_k'], 5)
        self.assertIsInstance(summary['elapsed_ms'], int)
        self.assertEqual(len(summary['cases']), 3)
        self.assertEqual(summary['cases'][0]['matched_rank'], 1)
        self.assertEqual(summary['cases'][1]['matched_rank'], 2)
        self.assertFalse(summary['cases'][2]['passed'])
        self.assertIn('elapsed_ms', summary['cases'][0])

    @patch('workspaces.rag.golden_eval.search_workspace_context')
    def test_run_golden_eval_empty_cases(self, mock_search):
        summary = run_golden_eval(self.workspace, [], top_k=5)
        mock_search.assert_not_called()
        self.assertEqual(summary['total'], 0)
        self.assertEqual(summary['passed'], 0)
        self.assertEqual(summary['hit_rate'], 0.0)
        self.assertEqual(summary['mrr'], 0.0)
        self.assertEqual(summary['avg_top_score'], 0.0)
        self.assertEqual(summary['vector_skipped_count'], 0)
        self.assertEqual(summary['cases'], [])

    @patch('workspaces.rag.search_context.search_with_fulltext')
    @patch('workspaces.rag.search_context.cached_query_embedding', return_value=None)
    def test_run_golden_eval_reports_vector_skipped_when_embedding_busy(
        self,
        _mock_embed,
        mock_fts,
    ):
        case = RagGoldenCase.objects.create(
            workspace=self.workspace,
            question='Питання під час зайнятої Ollama',
            expected_keyword='відповідь',
        )
        mock_fts.return_value = [
            {'document_name': 'fts.md', 'score': 0.7, 'content': 'Тут є відповідь'},
        ]

        summary = run_golden_eval(self.workspace, [case], top_k=5)

        self.assertEqual(summary['total'], 1)
        self.assertEqual(summary['passed'], 1)
        self.assertEqual(summary['vector_skipped_count'], 1)
        self.assertTrue(summary['cases'][0]['vector_skipped'])


class RagGoldenApiTests(APITestCase):
    """Тести API CRUD, ACL, валідації та запуску Golden QA Set."""

    def setUp(self):
        self.admin = User.objects.create_user(
            username='golden_admin',
            password='password123',
            is_staff=True,
        )
        self.curator = User.objects.create_user(
            username='golden_curator',
            password='password123',
        )
        self.foreign_curator = User.objects.create_user(
            username='golden_foreign_curator',
            password='password123',
        )
        self.student = User.objects.create_user(
            username='golden_student',
            password='password123',
        )

        self.ws_own = Workspace.objects.create(
            name='Курс 1',
            model_names=['gemma3:latest'],
        )
        self.ws_own.curators.add(self.curator)
        self.ws_own.users.add(self.student)

        self.ws_other = Workspace.objects.create(
            name='Курс 2',
            model_names=['gemma3:latest'],
        )
        self.ws_other.curators.add(self.foreign_curator)

    def _list_url(self, workspace_id):
        return reverse('workspace_rag_golden', kwargs={'workspace_id': workspace_id})

    def _delete_url(self, workspace_id, case_id):
        return reverse(
            'workspace_rag_golden_delete',
            kwargs={'workspace_id': workspace_id, 'case_id': case_id},
        )

    def _run_url(self, workspace_id):
        return reverse('workspace_rag_golden_run', kwargs={'workspace_id': workspace_id})

    def test_unauthenticated_returns_401(self):
        self.assertEqual(
            self.client.get(self._list_url(self.ws_own.id)).status_code,
            status.HTTP_401_UNAUTHORIZED,
        )
        self.assertEqual(
            self.client.post(self._list_url(self.ws_own.id), {}).status_code,
            status.HTTP_401_UNAUTHORIZED,
        )
        self.assertEqual(
            self.client.delete(self._delete_url(self.ws_own.id, 1)).status_code,
            status.HTTP_401_UNAUTHORIZED,
        )
        self.assertEqual(
            self.client.post(self._run_url(self.ws_own.id), {}).status_code,
            status.HTTP_401_UNAUTHORIZED,
        )

    def test_student_and_foreign_curator_forbidden(self):
        case = RagGoldenCase.objects.create(
            workspace=self.ws_own,
            question='Питання',
            expected_keyword='слово',
        )
        for user in (self.student, self.foreign_curator):
            self.client.force_authenticate(user=user)
            self.assertEqual(
                self.client.get(self._list_url(self.ws_own.id)).status_code,
                status.HTTP_403_FORBIDDEN,
            )
            self.assertEqual(
                self.client.post(
                    self._list_url(self.ws_own.id),
                    {'question': 'Q', 'expected_keyword': 'K'},
                    format='json',
                ).status_code,
                status.HTTP_403_FORBIDDEN,
            )
            self.assertEqual(
                self.client.delete(
                    self._delete_url(self.ws_own.id, case.id),
                ).status_code,
                status.HTTP_403_FORBIDDEN,
            )
            self.assertEqual(
                self.client.post(self._run_url(self.ws_own.id), {}).status_code,
                status.HTTP_403_FORBIDDEN,
            )

    def test_crud_for_assigned_curator_and_admin(self):
        self.client.force_authenticate(user=self.curator)
        create_resp = self.client.post(
            self._list_url(self.ws_own.id),
            {
                'question': '  Як здати лабораторну?  ',
                'expected_document': '  syllabus.pdf ',
                'expected_keyword': ' дедлайн ',
            },
            format='json',
        )
        self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
        case_id = create_resp.data['id']
        self.assertEqual(create_resp.data['question'], 'Як здати лабораторну?')
        self.assertEqual(create_resp.data['expected_document'], 'syllabus.pdf')
        self.assertEqual(create_resp.data['expected_keyword'], 'дедлайн')
        self.assertIn('created_at', create_resp.data)
        self.assertIn('updated_at', create_resp.data)

        list_resp = self.client.get(self._list_url(self.ws_own.id))
        self.assertEqual(list_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(list_resp.data['cases']), 1)
        self.assertEqual(list_resp.data['cases'][0]['id'], case_id)

        # Delete scoped to workspace: wrong workspace returns 404
        self.client.force_authenticate(user=self.admin)
        wrong_ws_del = self.client.delete(
            self._delete_url(self.ws_other.id, case_id),
        )
        self.assertEqual(wrong_ws_del.status_code, status.HTTP_404_NOT_FOUND)

        del_resp = self.client.delete(self._delete_url(self.ws_own.id, case_id))
        self.assertEqual(del_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(del_resp.data, {'deleted': case_id})
        self.assertFalse(RagGoldenCase.objects.filter(id=case_id).exists())

    def test_validation_errors_and_max_cases_limit(self):
        self.client.force_authenticate(user=self.admin)

        # Empty question
        resp = self.client.post(
            self._list_url(self.ws_own.id),
            {'question': '   ', 'expected_keyword': 'abc'},
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)

        # Missing both doc & keyword
        resp = self.client.post(
            self._list_url(self.ws_own.id),
            {'question': 'Коректне питання', 'expected_document': '', 'expected_keyword': '  '},
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)

        # Exceeding 50 cases per workspace
        RagGoldenCase.objects.bulk_create([
            RagGoldenCase(
                workspace=self.ws_own,
                question=f'Q{i}',
                expected_keyword='kw',
            )
            for i in range(MAX_GOLDEN_CASES_PER_WORKSPACE)
        ])
        resp = self.client.post(
            self._list_url(self.ws_own.id),
            {'question': '51-ше питання', 'expected_keyword': 'kw'},
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)

    @patch('workspaces.rag.golden_eval.search_workspace_context')
    def test_run_endpoint_returns_200_and_clamps_top_k(self, mock_search):
        RagGoldenCase.objects.create(
            workspace=self.ws_own,
            question='Що таке Python?',
            expected_document='intro.pdf',
        )
        mock_search.return_value = [
            {'document_name': 'intro.pdf', 'score': 0.85, 'content': 'Python'},
        ]

        self.client.force_authenticate(user=self.curator)
        resp = self.client.post(
            self._run_url(self.ws_own.id),
            {'top_k': 99},
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data['top_k'], 20)
        self.assertEqual(resp.data['total'], 1)
        self.assertEqual(resp.data['passed'], 1)
        mock_search.assert_called_once_with(
            self.ws_own,
            'Що таке Python?',
            top_k=20,
            diagnostics={},
        )

    def test_run_endpoint_invalid_top_k_returns_400(self):
        self.client.force_authenticate(user=self.admin)
        for bad_val in (True, 3.5, 'abc'):
            resp = self.client.post(
                self._run_url(self.ws_own.id),
                {'top_k': bad_val},
                format='json',
            )
            self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)

    @patch('workspaces.golden_views.run_golden_eval', side_effect=RuntimeError('boom'))
    def test_run_endpoint_handles_unexpected_error_with_500(self, _mock_run):
        self.client.force_authenticate(user=self.admin)
        resp = self.client.post(self._run_url(self.ws_own.id), {}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_500_INTERNAL_SERVER_ERROR)


class RunGoldenEvalCommandTests(TestCase):
    """Тести management-команди run_golden_eval."""

    def setUp(self):
        self.workspace = Workspace.objects.create(name='GoldenCLI', model_names=['llama3'])
        self.case = RagGoldenCase.objects.create(
            workspace=self.workspace,
            question='Що таке RAG?',
            expected_document='rag.pdf',
        )

    @patch('workspaces.management.commands.run_golden_eval.run_golden_eval')
    def test_command_outputs_json_and_passes_thresholds(self, mock_eval):
        import io
        import json

        from django.core.management import call_command

        mock_eval.return_value = {
            'total': 1,
            'passed': 1,
            'vector_skipped_count': 0,
            'hit_rate': 1.0,
            'mrr': 1.0,
            'avg_top_score': 0.9,
            'top_k': 5,
            'elapsed_ms': 12,
            'cases': [],
        }

        out = io.StringIO()
        call_command(
            'run_golden_eval',
            workspace=self.workspace.id,
            min_hit_rate=0.8,
            min_mrr=0.5,
            fail_on_vector_skipped=True,
            json=True,
            stdout=out,
        )
        data = json.loads(out.getvalue())
        self.assertEqual(len(data['workspaces']), 1)
        self.assertEqual(data['workspaces'][0]['workspace_id'], self.workspace.id)
        self.assertEqual(data['workspaces'][0]['hit_rate'], 1.0)

    @patch('workspaces.management.commands.run_golden_eval.run_golden_eval')
    def test_command_fails_when_thresholds_or_vector_skipped_violated(self, mock_eval):
        import io

        from django.core.management import CommandError, call_command

        mock_eval.return_value = {
            'total': 2,
            'passed': 1,
            'vector_skipped_count': 1,
            'hit_rate': 0.5,
            'mrr': 0.25,
            'avg_top_score': 0.4,
            'top_k': 5,
            'elapsed_ms': 15,
            'cases': [],
        }

        with self.assertRaises(CommandError):
            call_command('run_golden_eval', min_hit_rate=0.8, stdout=io.StringIO())
        with self.assertRaises(CommandError):
            call_command('run_golden_eval', min_mrr=0.5, stdout=io.StringIO())
        with self.assertRaises(CommandError):
            call_command('run_golden_eval', fail_on_vector_skipped=True, stdout=io.StringIO())

    def test_command_raises_for_missing_workspace(self):
        from django.core.management import CommandError, call_command

        with self.assertRaises(CommandError):
            call_command('run_golden_eval', workspace=999999)

    def test_evaluate_workspace_propagates_non_diagnostics_type_error(self):
        from workspaces.rag.golden_eval import run_golden_eval

        ws = Workspace.objects.create(name='GoldenTypeErr')
        case = RagGoldenCase.objects.create(workspace=ws, question='Q?', expected_keyword='A')

        with patch(
            'workspaces.rag.golden_eval.search_workspace_context',
            side_effect=TypeError('unexpected internal bug'),
        ):
            with self.assertRaises(TypeError):
                run_golden_eval(ws, [case])
