import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { useNotifications } from '../context/NotificationContext';
import { formatBytes } from '../utils/format';
import {
  isModelInstalled,
  REQUIRED_CHAT_MODEL,
  REQUIRED_RAG_MODEL,
  shouldShowRequiredModels,
} from '../utils/models.js';

function ModelsPage() {
  const { confirm } = useNotifications();
  const [models, setModels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pullName, setPullName] = useState('');
  const [pulling, setPulling] = useState(false);
  const [pullProgress, setPullProgress] = useState('');
  const [pullPercent, setPullPercent] = useState(null);
  const [error, setError] = useState('');
  const pullControllerRef = useRef(null);

  const loadModels = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getModels();
      setModels(data.models || []);
    } catch (err) {
      console.error('Failed to load models:', err);
      setError(err.message);
      setModels([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadModels();
  }, [loadModels]);

  useEffect(() => () => {
    pullControllerRef.current?.abort();
    pullControllerRef.current = null;
  }, []);

  const handlePull = (name) => {
    const modelName = name || pullName.trim();
    if (!modelName || pulling) return;

    pullControllerRef.current?.abort();
    setPulling(true);
    setPullProgress('Початок завантаження...');
    setPullPercent(null);
    setError('');

    pullControllerRef.current = api.pullModelStream(modelName, (data) => {
      if (data.error) {
        setError(data.error);
        setPulling(false);
        setPullPercent(null);
        pullControllerRef.current = null;
        return;
      }
      if (data.status) {
        setPullProgress(data.status);
      }
      if (data.completed && data.total) {
        const pct = Math.round((data.completed / data.total) * 100);
        setPullPercent(pct);
        setPullProgress(`${data.status || 'Завантаження'}: ${pct}%`);
      }
      if (data.status === 'done') {
        setPulling(false);
        setPullProgress('');
        setPullPercent(null);
        setPullName('');
        pullControllerRef.current = null;
        loadModels();
      }
    });
  };

  const handleCancelPull = () => {
    pullControllerRef.current?.abort();
    pullControllerRef.current = null;
    setPulling(false);
    setPullProgress('');
    setPullPercent(null);
  };

  const handleDelete = async (name) => {
    const confirmed = await confirm({
      title: 'Видалити модель',
      message: `Видалити модель "${name}"?`,
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;

    try {
      await api.deleteModel(name);
      loadModels();
    } catch (err) {
      console.error('Failed to delete model:', err);
      setError(err.message);
    }
  };

  const showRequiredModels = shouldShowRequiredModels(models);

  return (
    <div className="page">
      <header className="page__header" data-tour="models-header">
        <h2>Моделі Ollama</h2>
        <p>
          Керуйте встановленими моделями або завантажуйте нові. Ваги кожної моделі мають
          окрему ліцензію (напр. Gemma Terms of Use або Apache-2.0) — перевіряйте умови у{' '}
          <a href="https://ollama.com/library" target="_blank" rel="noopener noreferrer">
            бібліотеці Ollama
          </a>.
        </p>
      </header>

      <section className="section">
        <h3 className="section__title">Завантажити модель</h3>
        <form
          className="pull-form"
          onSubmit={(e) => {
            e.preventDefault();
            handlePull();
          }}
        >
          <input
            type="text"
            value={pullName}
            onChange={(e) => setPullName(e.target.value)}
            aria-label="Назва моделі для завантаження"
            placeholder="Назва моделі, напр. llama3.2"
            disabled={pulling}
            className="input"
          />
          <button
            type="submit"
            className="btn btn--primary"
            disabled={pulling || !pullName.trim()}
          >
            {pulling ? 'Завантаження...' : 'Завантажити'}
          </button>
          {pulling && (
            <button
              type="button"
              className="btn btn--ghost"
              onClick={handleCancelPull}
            >
              Скасувати
            </button>
          )}
        </form>

        {pullProgress && (
          <div
            className="progress-bar"
            role="progressbar"
            aria-label="Прогрес завантаження моделі"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pullPercent ?? undefined}
            aria-valuetext={pullProgress}
            aria-live="polite"
          >
            <span>{pullProgress}</span>
          </div>
        )}

        {showRequiredModels && (
          <div className="model-tags model-tags--required">
            <span className="model-tags__label">Необхідні для роботи:</span>
            {!isModelInstalled(models, REQUIRED_CHAT_MODEL) && (
              <div className="model-tags__group">
                <span className="model-tags__group-label">Чату</span>
                <button
                  type="button"
                  className="tag tag--required"
                  onClick={() => handlePull(REQUIRED_CHAT_MODEL)}
                  disabled={pulling}
                >
                  {REQUIRED_CHAT_MODEL}
                </button>
              </div>
            )}
            {!isModelInstalled(models, REQUIRED_RAG_MODEL) && (
              <div className="model-tags__group">
                <span className="model-tags__group-label">Документи (RAG)</span>
                <button
                  type="button"
                  className="tag tag--required"
                  onClick={() => handlePull(REQUIRED_RAG_MODEL)}
                  disabled={pulling}
                >
                  {REQUIRED_RAG_MODEL}
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {error && <div className="alert alert--error" role="alert">{error}</div>}

      <section className="section">
        <div className="section__header">
          <h3 className="section__title">Встановлені моделі</h3>
          <button type="button" className="btn btn--ghost btn--sm" onClick={loadModels}>
            Оновити
          </button>
        </div>

        {loading ? (
          <div className="page-loading" role="status" aria-label="Завантаження моделей">
            <div className="spinner" />
          </div>
        ) : models.length === 0 ? (
          <p className="empty-state">Моделі не знайдено. Завантажте першу модель.</p>
        ) : (
          <div className="table-wrapper">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Назва</th>
                  <th scope="col">Розмір</th>
                  <th scope="col">Оновлено</th>
                  <th scope="col">Дії</th>
                </tr>
              </thead>
              <tbody>
                {models.map((model) => (
                  <tr key={model.name}>
                    <td><strong>{model.name}</strong></td>
                    <td>{formatBytes(model.size)}</td>
                    <td>{new Date(model.modified_at).toLocaleString('uk-UA')}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn--danger btn--sm"
                        onClick={() => handleDelete(model.name)}
                      >
                        Видалити
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export default ModelsPage;
