import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import '../../styles/analytics.css';

const TOP_K_OPTIONS = [3, 5, 10];

function formatScorePercent(score) {
  const numeric = Number(score);
  if (!Number.isFinite(numeric)) return '0%';
  const normalized = numeric <= 1 ? Math.round(numeric * 100) : Math.round(numeric);
  return `${normalized}%`;
}

/**
 * Інтерактивний тест RAG-пошуку (RAG Playground) без запуску генерації LLM.
 */
export default function RagPlayground({ workspaceId }) {
  const [query, setQuery] = useState('');
  const [topK, setTopK] = useState(5);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [response, setResponse] = useState(null);

  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    requestSeqRef.current += 1;
    setQuery('');
    setResponse(null);
    setError('');
    setSearching(false);
  }, [workspaceId]);

  async function handleSearch(event) {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed || !workspaceId || searching) return;

    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setSearching(true);
    setError('');

    try {
      const data = await api.testWorkspaceRagSearch(workspaceId, {
        query: trimmed,
        topK,
      });
      if (!mountedRef.current || requestSeqRef.current !== seq) return;
      setResponse(data);
    } catch (err) {
      if (!mountedRef.current || requestSeqRef.current !== seq) return;
      setResponse(null);
      setError(err?.message || 'Не вдалося виконати тестовий пошук RAG');
    } finally {
      if (mountedRef.current && requestSeqRef.current === seq) {
        setSearching(false);
      }
    }
  }

  const results = Array.isArray(response?.results) ? response.results : [];

  return (
    <section className="rag-playground" aria-label="Тест RAG-пошуку">
      <div className="rag-playground__header">
        <h5 className="rag-playground__title">Тест RAG-пошуку</h5>
        <p className="rag-playground__subtitle">
          Перевірте, які фрагменти бази знань знаходить пошук без запуску LLM.
        </p>
      </div>

      <form className="rag-playground__form" onSubmit={handleSearch}>
        <input
          type="search"
          className="rag-playground__input"
          placeholder="Введіть тестовий запит…"
          aria-label="Тестовий запит RAG"
          maxLength={1000}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          disabled={searching}
        />
        <select
          className="select rag-playground__topk"
          aria-label="Кількість фрагментів"
          value={topK}
          onChange={(e) => setTopK(Number(e.target.value))}
          disabled={searching}
        >
          {TOP_K_OPTIONS.map((option) => (
            <option key={option} value={option}>
              Топ-{option}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="btn btn--primary btn--sm rag-playground__submit"
          disabled={searching || !query.trim()}
        >
          {searching ? 'Пошук…' : 'Перевірити пошук'}
        </button>
      </form>

      {error && (
        <div className="alert alert--error" role="alert">
          {error}
        </div>
      )}

      {response && (
        <div className="rag-playground__results">
          <p className="rag-playground__summary">
            Знайдено {results.length} · {response.elapsed_ms ?? 0} мс · джерело:{' '}
            {response.search_source || 'internal'}
          </p>

          {results.length === 0 ? (
            <p className="empty-state">
              Нічого не знайдено — спробуйте інше формулювання або перевірте індексацію документів.
            </p>
          ) : (
            <ol className="rag-playground__list">
              {results.map((item, idx) => (
                <li
                  key={`${item.document_name || 'doc'}-${item.chunk_index ?? idx}-${idx}`}
                  className="rag-playground__item"
                >
                  <div className="rag-playground__item-header">
                    <strong className="rag-playground__doc-name">
                      {item.document_name || 'Джерело'}
                    </strong>
                    <div className="rag-playground__badges">
                      {item.chunk_index !== null && item.chunk_index !== undefined && (
                        <span className="rag-playground__badge">
                          Чанк #{item.chunk_index}
                        </span>
                      )}
                      <span className="rag-playground__score">
                        {formatScorePercent(item.score)}
                      </span>
                    </div>
                  </div>
                  <p className="rag-playground__content">{item.content}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
