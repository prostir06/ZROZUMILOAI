"""Сервіс оцінки якості RAG-пошуку на наборі еталонних питань (Golden QA)."""
import math
import time

from .service import search_workspace_context


def _safe_score(raw_score):
    """Нормалізує score у скінченний float (4 знаки) або 0.0."""
    if raw_score is None or isinstance(raw_score, bool):
        return 0.0
    try:
        value = float(raw_score)
    except (TypeError, ValueError):
        return 0.0
    if not math.isfinite(value):
        return 0.0
    return round(value, 4)


def _chunk_doc_name(chunk):
    return (chunk.get('document_name') or chunk.get('source') or '').strip()


def evaluate_golden_case(case, results):
    """Оцінити один еталонний кейс проти списку знайдених фрагментів."""
    expected_doc = (case.expected_document or '').strip().lower()
    expected_kw = (case.expected_keyword or '').strip().lower()
    has_criteria = bool(expected_doc or expected_kw)

    matched_rank = None
    chunks = [item for item in (results or []) if isinstance(item, dict)]

    if has_criteria:
        for rank, chunk in enumerate(chunks, start=1):
            doc_name = _chunk_doc_name(chunk)
            content = chunk.get('content') or ''
            if expected_doc and expected_doc not in doc_name.lower():
                continue
            if expected_kw and expected_kw not in content.lower():
                continue
            matched_rank = rank
            break

    top_chunk = chunks[0] if chunks else None
    top_score = _safe_score(top_chunk.get('score')) if top_chunk else 0.0
    top_document = _chunk_doc_name(top_chunk) if top_chunk else ''

    return {
        'id': getattr(case, 'id', None),
        'question': case.question,
        'expected_document': case.expected_document,
        'expected_keyword': case.expected_keyword,
        'passed': matched_rank is not None,
        'matched_rank': matched_rank,
        'top_score': top_score,
        'top_document': top_document,
    }


def run_golden_eval(workspace, cases, top_k=5):
    """Запустити RAG-пошук для всіх еталонних кейсів та порахувати Hit@K і MRR."""
    total_started = time.perf_counter()
    case_list = list(cases)

    evaluated_cases = []
    passed_count = 0
    vector_skipped_count = 0
    mrr_sum = 0.0
    top_score_sum = 0.0

    for case in case_list:
        case_started = time.perf_counter()
        case_diag = {}
        try:
            results = search_workspace_context(
                workspace,
                case.question,
                top_k=top_k,
                diagnostics=case_diag,
            ) or []
        except TypeError as exc:
            # Сумісність зі старою сигнатурою без параметра diagnostics
            if 'diagnostics' not in str(exc):
                raise
            results = search_workspace_context(workspace, case.question, top_k=top_k) or []
        case_elapsed_ms = int(round((time.perf_counter() - case_started) * 1000))

        item = evaluate_golden_case(case, results)
        item['elapsed_ms'] = case_elapsed_ms
        item['vector_skipped'] = bool(case_diag.get('vector_skipped', False))
        evaluated_cases.append(item)

        if item['vector_skipped']:
            vector_skipped_count += 1
        if item['passed']:
            passed_count += 1
            mrr_sum += 1.0 / item['matched_rank']
        top_score_sum += item['top_score']

    total = len(case_list)
    hit_rate = round(passed_count / total, 4) if total else 0.0
    mrr = round(mrr_sum / total, 4) if total else 0.0
    avg_top_score = round(top_score_sum / total, 4) if total else 0.0
    elapsed_ms = int(round((time.perf_counter() - total_started) * 1000))

    return {
        'total': total,
        'passed': passed_count,
        'vector_skipped_count': vector_skipped_count,
        'hit_rate': hit_rate,
        'mrr': mrr,
        'avg_top_score': avg_top_score,
        'top_k': top_k,
        'elapsed_ms': elapsed_ms,
        'cases': evaluated_cases,
    }
