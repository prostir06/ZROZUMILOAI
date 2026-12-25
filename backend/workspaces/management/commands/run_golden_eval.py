"""Management command to run Golden QA RAG regression evaluation."""
import json

from django.core.management.base import BaseCommand, CommandError

from workspaces.models import RagGoldenCase, Workspace
from workspaces.rag.golden_eval import run_golden_eval


class Command(BaseCommand):
    help = 'Run Golden QA RAG search evaluation across workspaces and enforce quality thresholds.'

    def add_arguments(self, parser):
        parser.add_argument(
            '--workspace',
            type=int,
            default=None,
            help='Evaluate only the specified workspace ID.',
        )
        parser.add_argument(
            '--top-k',
            type=int,
            default=5,
            help='Number of retrieved chunks per case (clamped to 1..20).',
        )
        parser.add_argument(
            '--min-hit-rate',
            type=float,
            default=None,
            help='Fail if any workspace hit_rate is below this threshold (0.0..1.0).',
        )
        parser.add_argument(
            '--min-mrr',
            type=float,
            default=None,
            help='Fail if any workspace MRR is below this threshold (0.0..1.0).',
        )
        parser.add_argument(
            '--fail-on-vector-skipped',
            action='store_true',
            help='Fail if vector search was skipped for any case.',
        )
        parser.add_argument(
            '--json',
            action='store_true',
            dest='as_json',
            help='Output evaluation report as JSON.',
        )

    def handle(self, *args, **options):
        workspace_id = options['workspace']
        top_k = max(1, min(20, int(options['top_k'])))
        min_hit_rate = options['min_hit_rate']
        min_mrr = options['min_mrr']
        fail_on_vector_skipped = options['fail_on_vector_skipped']
        as_json = options['as_json']

        if workspace_id is not None:
            try:
                workspaces = [
                    Workspace.objects.prefetch_related('rag_golden_cases').get(pk=workspace_id),
                ]
            except Workspace.DoesNotExist as exc:
                raise CommandError(f'Workspace {workspace_id} not found') from exc
        else:
            ws_ids = (
                RagGoldenCase.objects.values_list('workspace_id', flat=True)
                .distinct()
                .order_by('workspace_id')
            )
            workspaces = list(
                Workspace.objects.filter(pk__in=ws_ids)
                .prefetch_related('rag_golden_cases')
                .order_by('id'),
            )

        if not workspaces:
            if as_json:
                self.stdout.write(json.dumps({'workspaces': []}, ensure_ascii=False))
            else:
                self.stdout.write('No Golden QA cases found.')
            return

        reports = []
        failures = []

        for ws in workspaces:
            cases = list(ws.rag_golden_cases.all())
            summary = run_golden_eval(ws, cases, top_k=top_k)
            reports.append({
                'workspace_id': ws.id,
                'workspace_name': ws.name,
                **summary,
            })

            if min_hit_rate is not None and summary['hit_rate'] < min_hit_rate:
                failures.append(
                    f'Workspace {ws.id} ({ws.name}) hit_rate={summary["hit_rate"]} < {min_hit_rate}',
                )
            if min_mrr is not None and summary['mrr'] < min_mrr:
                failures.append(
                    f'Workspace {ws.id} ({ws.name}) mrr={summary["mrr"]} < {min_mrr}',
                )
            if fail_on_vector_skipped and summary['vector_skipped_count'] > 0:
                failures.append(
                    f'Workspace {ws.id} ({ws.name}) vector_skipped_count={summary["vector_skipped_count"]}',
                )

        if as_json:
            self.stdout.write(json.dumps({'workspaces': reports}, ensure_ascii=False))
        else:
            for rep in reports:
                self.stdout.write(
                    f'[{rep["workspace_id"]}] {rep["workspace_name"]}: '
                    f'passed={rep["passed"]}/{rep["total"]} '
                    f'hit_rate={rep["hit_rate"]:.4f} mrr={rep["mrr"]:.4f} '
                    f'vector_skipped={rep["vector_skipped_count"]} '
                    f'({rep["elapsed_ms"]}ms)',
                )

        if failures:
            raise CommandError('; '.join(failures))
