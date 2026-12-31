"""API для управління Golden QA Set та запуску оцінки RAG-пошуку workspace."""
import logging

from django.db import IntegrityError
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import RagGoldenCase, RagGoldenEvalRun
from .permissions import IsAdminOrCurator, get_manageable_workspace_or_404
from .rag.golden_eval import run_golden_eval

logger = logging.getLogger(__name__)

MAX_GOLDEN_CASES_PER_WORKSPACE = 50
MAX_QUESTION_LENGTH = 1000
MAX_EXPECTATION_LENGTH = 255


def _serialize_case(case):
    return {
        'id': case.id,
        'question': case.question,
        'expected_document': case.expected_document,
        'expected_keyword': case.expected_keyword,
        'created_at': case.created_at.isoformat(),
        'updated_at': case.updated_at.isoformat(),
    }


def _serialize_run(run):
    return {
        'id': run.id,
        'total': run.total,
        'passed': run.passed,
        'hit_rate': run.hit_rate,
        'mrr': run.mrr,
        'avg_top_score': run.avg_top_score,
        'top_k': run.top_k,
        'vector_skipped_count': run.vector_skipped_count,
        'elapsed_ms': run.elapsed_ms,
        'created_at': run.created_at.isoformat(),
    }


def _parse_optional_str(payload, field_name, max_length):
    raw_value = payload.get(field_name)
    if raw_value is None:
        return '', None
    if not isinstance(raw_value, str):
        return None, f'{field_name} має бути рядком'
    cleaned = raw_value.strip()
    if len(cleaned) > max_length:
        return None, f'{field_name} не може перевищувати {max_length} символів'
    return cleaned, None


def _parse_top_k(raw_top_k):
    if raw_top_k is None or raw_top_k == '':
        return 5, None
    if isinstance(raw_top_k, (bool, float)):
        return None, 'top_k має бути цілим числом від 1 до 20'
    try:
        top_k = int(raw_top_k)
    except (TypeError, ValueError):
        return None, 'top_k має бути цілим числом від 1 до 20'
    return max(1, min(top_k, 20)), None


class RagGoldenCaseListCreateView(APIView):
    """Список або створення еталонного питання (Golden QA) для workspace."""

    permission_classes = (IsAdminOrCurator,)

    def get(self, request, workspace_id):
        workspace = get_manageable_workspace_or_404(request.user, workspace_id)
        cases = workspace.rag_golden_cases.all()
        runs = workspace.rag_golden_runs.all()[:10]
        return Response({
            'cases': [_serialize_case(c) for c in cases],
            'history': [_serialize_run(r) for r in runs],
        })

    def post(self, request, workspace_id):
        workspace = get_manageable_workspace_or_404(request.user, workspace_id)
        payload = request.data if isinstance(request.data, dict) else {}

        raw_question = payload.get('question')
        question = raw_question.strip() if isinstance(raw_question, str) else ''
        if not question or len(question) > MAX_QUESTION_LENGTH:
            return Response(
                {'error': f'Введіть питання (до {MAX_QUESTION_LENGTH} символів)'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        expected_document, doc_err = _parse_optional_str(
            payload, 'expected_document', MAX_EXPECTATION_LENGTH,
        )
        if doc_err:
            return Response({'error': doc_err}, status=status.HTTP_400_BAD_REQUEST)

        expected_keyword, kw_err = _parse_optional_str(
            payload, 'expected_keyword', MAX_EXPECTATION_LENGTH,
        )
        if kw_err:
            return Response({'error': kw_err}, status=status.HTTP_400_BAD_REQUEST)

        if not expected_document and not expected_keyword:
            return Response(
                {'error': 'Вкажіть очікуваний документ або ключове слово'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        from django.db import transaction

        with transaction.atomic():
            locked_ws = workspace.__class__.objects.select_for_update().get(
                pk=workspace.pk,
            )
            if locked_ws.rag_golden_cases.count() >= MAX_GOLDEN_CASES_PER_WORKSPACE:
                return Response(
                    {
                        'error': (
                            f'Досягнуто ліміт ({MAX_GOLDEN_CASES_PER_WORKSPACE} '
                            'еталонних питань на workspace)'
                        ),
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

            try:
                case = RagGoldenCase.objects.create(
                    workspace=locked_ws,
                    question=question,
                    expected_document=expected_document,
                    expected_keyword=expected_keyword,
                )
            except IntegrityError:
                return Response(
                    {'error': 'Не вдалося зберегти еталонне питання'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        return Response(_serialize_case(case), status=status.HTTP_201_CREATED)


class RagGoldenCaseDeleteView(APIView):
    """Видалення еталонного питання (Golden QA) workspace."""

    permission_classes = (IsAdminOrCurator,)

    def delete(self, request, workspace_id, case_id):
        workspace = get_manageable_workspace_or_404(request.user, workspace_id)
        try:
            case = RagGoldenCase.objects.get(pk=case_id, workspace_id=workspace.id)
        except RagGoldenCase.DoesNotExist:
            return Response(
                {'error': 'Еталонне питання не знайдено'},
                status=status.HTTP_404_NOT_FOUND,
            )

        case.delete()
        return Response({'deleted': case_id})


class RagGoldenEvalRunView(APIView):
    """Запуск оцінки якості RAG-пошуку на Golden QA Set workspace."""

    permission_classes = (IsAdminOrCurator,)
    throttle_scope = 'rag_eval'

    def get_throttles(self):
        from accounts.throttling import ClientIPScopedRateThrottle

        return [ClientIPScopedRateThrottle()]

    def post(self, request, workspace_id):
        workspace = get_manageable_workspace_or_404(request.user, workspace_id)
        payload = request.data if isinstance(request.data, dict) else {}

        top_k, err = _parse_top_k(payload.get('top_k'))
        if err:
            return Response({'error': err}, status=status.HTTP_400_BAD_REQUEST)

        cases = list(workspace.rag_golden_cases.all())
        try:
            summary = run_golden_eval(workspace, cases, top_k=top_k)
        except Exception as exc:
            logger.exception(
                'Golden QA eval failed for workspace %s: %s',
                workspace_id,
                exc,
            )
            return Response(
                {'error': 'Не вдалося виконати оцінку Golden QA'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        if not cases:
            return Response({**summary, 'id': None}, status=status.HTTP_200_OK)

        run = RagGoldenEvalRun.objects.create(
            workspace=workspace,
            total=summary.get('total', 0),
            passed=summary.get('passed', 0),
            hit_rate=summary.get('hit_rate', 0.0),
            mrr=summary.get('mrr', 0.0),
            avg_top_score=summary.get('avg_top_score', 0.0),
            top_k=summary.get('top_k', top_k),
            vector_skipped_count=summary.get('vector_skipped_count', 0),
            elapsed_ms=summary.get('elapsed_ms', 0),
            created_by=request.user if request.user.is_authenticated else None,
        )
        return Response({**summary, 'run_id': run.id})
