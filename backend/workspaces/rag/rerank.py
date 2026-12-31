"""Легкий детермінований reranking кандидатів RAG без зовнішніх залежностей."""
import math
import re

_TOKEN_RE = re.compile(r'[\w]+', re.UNICODE)


def _tokenize(text: str) -> list[str]:
    return [tok.lower() for tok in _TOKEN_RE.findall(text or '') if len(tok) >= 2]


def _safe_float(value) -> float:
    if isinstance(value, bool) or value is None:
        return 0.0
    try:
        num = float(value)
    except (TypeError, ValueError):
        return 0.0
    return num if math.isfinite(num) else 0.0


def rerank_chunks(query: str, chunks: list[dict], top_k: int | None = None) -> list[dict]:
    """
    Перевпорядкувати знайдені фрагменти за комбінацією базового score та лексичного збігу.

    Повертає новий список словників без мутації вхідних елементів.
    """
    if top_k is not None and top_k <= 0:
        return []

    items = [dict(c) for c in (chunks or []) if isinstance(c, dict)]
    if not items:
        return []

    query_text = str(query or '').strip().lower()
    query_tokens = set(_tokenize(query_text))
    if not query_tokens:
        return items[:top_k] if top_k is not None else items

    max_base = max(_safe_float(item.get('score')) for item in items)
    denom = max_base if max_base > 0.0 else 1.0

    scored = []
    for idx, item in enumerate(items):
        base_score = _safe_float(item.get('score'))
        norm_base = max(0.0, base_score) / denom

        raw_content = item.get('content')
        content_lower = (raw_content if isinstance(raw_content, str) else '').lower()
        raw_doc = item.get('document_name') or item.get('source')
        doc_name_lower = (raw_doc if isinstance(raw_doc, str) else '').lower()
        content_tokens = set(_tokenize(content_lower))
        doc_tokens = set(_tokenize(doc_name_lower))

        token_coverage = len(query_tokens & content_tokens) / len(query_tokens)
        doc_overlap = len(query_tokens & doc_tokens) / len(query_tokens)
        phrase_bonus = 1.0 if (len(query_text) >= 4 and query_text in content_lower) else 0.0

        combined = (
            0.55 * norm_base
            + 0.30 * token_coverage
            + 0.10 * phrase_bonus
            + 0.05 * doc_overlap
        )
        item['rerank_score'] = round(combined, 4)
        scored.append((combined, -idx, item))

    scored.sort(key=lambda entry: (entry[0], entry[1]), reverse=True)
    reranked = [entry[2] for entry in scored]
    return reranked[:top_k] if top_k is not None else reranked
