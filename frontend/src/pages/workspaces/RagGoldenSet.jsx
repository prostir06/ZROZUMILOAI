import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import { useNotifications } from '../../context/NotificationContext';
import '../../styles/analytics.css';

const TOP_K_OPTIONS = [3, 5, 10];

function normalizeCasesPayload(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.results)) return data.results;
  if (Array.isArray(data?.cases)) return data.cases;
  return [];
}

/**
 * Golden QA Set для перевірки регресії якості RAG-пошуку в межах workspace.
 */
export default function RagGoldenSet({ workspaceId, documents = [] }) {
  const { confirm } = useNotifications();
  const [cases, setCases] = useState([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [running, setRunning] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [error, setError] = useState('');

  const [question, setQuestion] = useState('');
  const [expectedDocument, setExpectedDocument] = useState('');
  const [expectedKeyword, setExpectedKeyword] = useState('');
  const [topK, setTopK] = useState(5);
  const [evalResult, setEvalResult] = useState(null);
  const [history, setHistory] = useState([]);

  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;

    setCases([]);
    setQuestion('');
    setExpectedDocument('');
    setExpectedKeyword('');
    setEvalResult(null);
    setHistory([]);
    setError('');
    setSubmitting(false);
    setRunning(false);
    setDeletingId(null);

    if (!workspaceId) {
      setLoading(false);
      return;
    }

    setLoading(true);
    api
      .getWorkspaceGoldenCases(workspaceId)
      .then((data) => {
        if (!mountedRef.current || requestSeqRef.current !== seq) return;
        setCases(normalizeCasesPayload(data));
        setHistory(Array.isArray(data?.history) ? data.history : []);
      })
      .catch((err) => {
        if (!mountedRef.current || requestSeqRef.current !== seq) return;
        setError(err?.message || 'Не вдалося отримати Golden QA Set');
      })
      .finally(() => {
        if (mountedRef.current && requestSeqRef.current === seq) {
          setLoading(false);
        }
      });
  }, [workspaceId]);

  const uniqueFilenames = useMemo(
    () =>
      Array.from(
        new Set(
          (Array.isArray(documents) ? documents : [])
            .map((doc) => doc?.original_filename)
            .filter(Boolean),
        ),
      ),
    [documents],
  );

  const evalByCaseId = useMemo(() => {
    const map = new Map();
    const results = Array.isArray(evalResult?.cases)
      ? evalResult.cases
      : (Array.isArray(evalResult?.results) ? evalResult.results : []);
    for (const item of results) {
      const id = item?.case_id ?? item?.id;
      if (id !== undefined && id !== null) {
        map.set(id, item);
      }
    }
    return map;
  }, [evalResult]);

  if (!workspaceId) {
    return null;
  }

  const datalistId = `golden-docs-${workspaceId}`;

  async function handleAdd(event) {
    event.preventDefault();
    const trimmedQuestion = question.trim();
    const trimmedDocument = expectedDocument.trim();
    const trimmedKeyword = expectedKeyword.trim();
    if (!trimmedQuestion || (!trimmedDocument && !trimmedKeyword) || submitting) return;

    const seq = requestSeqRef.current;
    setSubmitting(true);
    setError('');

    try {
      const created = await api.createWorkspaceGoldenCase(workspaceId, {
        question: trimmedQuestion,
        expected_document: trimmedDocument,
        expected_keyword: trimmedKeyword,
      });
      if (!mountedRef.current || requestSeqRef.current !== seq) return;
      setCases((prev) => [...prev, created]);
      setQuestion('');
      setExpectedDocument('');
      setExpectedKeyword('');
    } catch (err) {
      if (!mountedRef.current || requestSeqRef.current !== seq) return;
      setError(err?.message || 'Не вдалося додати еталонне питання');
    } finally {
      if (mountedRef.current && requestSeqRef.current === seq) {
        setSubmitting(false);
      }
    }
  }

  async function handleDelete(caseId) {
    if (deletingId !== null || running) return;
    const confirmed = await confirm({
      title: 'Видалити еталон',
      message: 'Видалити цей еталонний кейс Golden QA?',
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;
    const seq = requestSeqRef.current;
    setDeletingId(caseId);
    setError('');

    try {
      await api.deleteWorkspaceGoldenCase(workspaceId, caseId);
      if (!mountedRef.current || requestSeqRef.current !== seq) return;
      setCases((prev) => prev.filter((item) => item.id !== caseId));
    } catch (err) {
      if (!mountedRef.current || requestSeqRef.current !== seq) return;
      setError(err?.message || 'Не вдалося видалити еталон');
    } finally {
      if (mountedRef.current && requestSeqRef.current === seq) {
        setDeletingId(null);
      }
    }
  }

  async function handleRunEval() {
    if (running || cases.length === 0) return;
    const seq = requestSeqRef.current;
    setRunning(true);
    setError('');

    try {
      const result = await api.runWorkspaceGoldenEval(workspaceId, { topK });
      if (!mountedRef.current || requestSeqRef.current !== seq) return;
      setEvalResult(result);
      if (result) {
        setHistory((prev) => [
          {
            id: result.run_id || Date.now(),
            total: result.total ?? 0,
            passed: result.passed ?? 0,
            hit_rate: result.hit_rate ?? 0,
            mrr: result.mrr ?? 0,
            top_k: result.top_k ?? topK,
            created_at: new Date().toISOString(),
          },
          ...prev,
        ].slice(0, 10));
      }
    } catch (err) {
      if (!mountedRef.current || requestSeqRef.current !== seq) return;
      setError(err?.message || 'Не вдалося виконати перевірку Golden QA');
    } finally {
      if (mountedRef.current && requestSeqRef.current === seq) {
        setRunning(false);
      }
    }
  }

  return (
    <section className="rag-golden" aria-label="Golden QA Set для RAG">
      <div className="rag-golden__header">
        <h5 className="rag-golden__title">Golden QA Set (регресія RAG)</h5>
        <p className="rag-golden__subtitle">
          Збережіть еталонні запитання й очікувані документи для перевірки якості пошуку в 1 клік.
        </p>
      </div>

      <form className="rag-golden__form" onSubmit={handleAdd}>
        <input
          type="text"
          className="rag-golden__input rag-golden__input--question"
          placeholder="Еталонне запитання…"
          aria-label="Еталонне запитання"
          maxLength={1000}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          disabled={submitting}
        />
        <input
          type="text"
          className="rag-golden__input rag-golden__input--doc"
          list={datalistId}
          placeholder="Очікуваний документ (напр. syllabus.pdf)"
          aria-label="Очікуваний документ"
          maxLength={255}
          value={expectedDocument}
          onChange={(e) => setExpectedDocument(e.target.value)}
          disabled={submitting}
        />
        <datalist id={datalistId}>
          {uniqueFilenames.map((filename) => (
            <option key={filename} value={filename} />
          ))}
        </datalist>
        <input
          type="text"
          className="rag-golden__input rag-golden__input--keyword"
          placeholder="Ключова фраза (опційно)"
          aria-label="Ключова фраза"
          maxLength={255}
          value={expectedKeyword}
          onChange={(e) => setExpectedKeyword(e.target.value)}
          disabled={submitting}
        />
        <button
          type="submit"
          className="btn btn--secondary btn--sm rag-golden__add"
          disabled={
            submitting
            || !question.trim()
            || (!expectedDocument.trim() && !expectedKeyword.trim())
          }
        >
          {submitting ? 'Додавання…' : '+ Додати еталон'}
        </button>
      </form>

      {error && (
        <div className="alert alert--error" role="alert">
          {error}
        </div>
      )}

      {cases.length > 0 && (
        <div className="rag-golden__toolbar">
          <select
            className="select rag-golden__topk"
            aria-label="Глибина перевірки Golden QA"
            value={topK}
            onChange={(e) => setTopK(Number(e.target.value))}
            disabled={running}
          >
            {TOP_K_OPTIONS.map((option) => (
              <option key={option} value={option}>
                Топ-{option}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn--primary btn--sm rag-golden__run"
            onClick={handleRunEval}
            disabled={running}
          >
            {running ? 'Перевірка…' : 'Перевірити якість RAG'}
          </button>
        </div>
      )}

      {evalResult && (
        <div className="rag-golden__kpis" aria-label="Результати Golden QA">
          <span className="rag-golden__kpi">
            Hit@{evalResult.top_k}: {Math.round((evalResult.hit_rate || 0) * 100)}%
          </span>
          <span className="rag-golden__kpi">
            MRR: {Number(evalResult.mrr || 0).toFixed(2)}
          </span>
          <span className="rag-golden__kpi">
            Пройдено: {evalResult.passed}/{evalResult.total}
          </span>
          <span className="rag-golden__kpi">
            Час: {evalResult.elapsed_ms ?? 0} мс
          </span>
        </div>
      )}

      {history.length > 0 && (
        <details className="rag-golden__history">
          <summary>Історія перевірок ({history.length})</summary>
          <ul className="rag-golden__history-list">
            {history.map((run) => (
              <li key={run.id}>
                <span>{new Date(run.created_at).toLocaleString('uk-UA')}</span>
                {' · '}
                <span>Hit@{run.top_k}: {Math.round((run.hit_rate || 0) * 100)}%</span>
                {' · '}
                <span>MRR: {Number(run.mrr || 0).toFixed(2)}</span>
                {' · '}
                <span>{run.passed}/{run.total}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {loading ? (
        <p className="rag-golden__loading">Завантаження еталонів…</p>
      ) : cases.length === 0 ? (
        <p className="empty-state">
          Додайте перший еталон, щоб перевіряти якість RAG після змін документів.
        </p>
      ) : (
        <ul className="rag-golden__list">
          {cases.map((item) => {
            const evalItem = evalByCaseId.get(item.id);
            return (
              <li key={item.id} className="rag-golden__item">
                <div className="rag-golden__item-main">
                  <p className="rag-golden__question">{item.question}</p>
                  <div className="rag-golden__badges">
                    {item.expected_document && (
                      <span className="rag-golden__badge">
                        {item.expected_document}
                      </span>
                    )}
                    {item.expected_keyword && (
                      <span className="rag-golden__badge rag-golden__badge--keyword">
                        {item.expected_keyword}
                      </span>
                    )}
                    {evalItem && (
                      evalItem.passed ? (
                        <span className="rag-golden__status rag-golden__status--pass">
                          ✓ Ранг #{evalItem.matched_rank}
                        </span>
                      ) : (
                        <>
                          <span className="rag-golden__status rag-golden__status--fail">
                            ✗ Не знайдено
                          </span>
                          {evalItem.top_document && (
                            <span className="rag-golden__top-doc">
                              Знайдено: {evalItem.top_document}
                            </span>
                          )}
                        </>
                      )
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn--danger btn--sm rag-golden__delete"
                  onClick={() => handleDelete(item.id)}
                  disabled={deletingId === item.id || running}
                >
                  Видалити
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
