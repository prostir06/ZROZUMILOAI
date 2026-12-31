import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useOptionalHandoff } from '../context/HandoffContext';

function CuratorOverviewPage() {
  const { user } = useAuth();
  const { unresolvedCount } = useOptionalHandoff();
  const [workspaces, setWorkspaces] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api
      .getWorkspaces()
      .then((data) => {
        if (!cancelled) {
          setWorkspaces(Array.isArray(data) ? data : []);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          console.error('Failed to load curator workspaces:', err);
          setError(err?.message || 'Не вдалося завантажити призначені курси');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <div className="page-loading" role="status" aria-live="polite" aria-label="Завантаження огляду куратора">
        <div className="spinner" />
      </div>
    );
  }

  return (
    <div className="page">
      <header className="page__header">
        <h2>Огляд куратора</h2>
        <p>Вітаємо, {user?.first_name || user?.username}! Ваші курси та запити студентів.</p>
      </header>

      {error && <div className="alert alert--error" role="alert">{error}</div>}

      <div className="grid grid--cards">
        <article className="card">
          <h3 className="card__title">Мої курси (Workspaces)</h3>
          <p className="card__value">{workspaces.length}</p>
          <Link to="/admin/workspaces" className="card__link">Керувати матеріалами →</Link>
        </article>

        <article className="card">
          <h3 className="card__title">Очікують відповіді (Handoff)</h3>
          <p className="card__value">{unresolvedCount ?? 0}</p>
          <Link to="/admin/chats" className="card__link">Перейти до Chats Info →</Link>
        </article>
      </div>

      <section className="section">
        <h3 className="section__title">Призначені курси</h3>
        {workspaces.length === 0 ? (
          <p className="empty-state">Вам ще не призначено жодного workspace.</p>
        ) : (
          <div className="table-wrapper">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Курс / Workspace</th>
                  <th scope="col">Модель</th>
                  <th scope="col">Дії</th>
                </tr>
              </thead>
              <tbody>
                {workspaces.map((ws) => (
                  <tr key={ws.id}>
                    <td><strong>{ws.name}</strong></td>
                    <td>{ws.model_names?.[0] || '—'}</td>
                    <td className="table__actions">
                      <Link to="/admin/workspaces" className="btn btn--ghost btn--sm">
                        Редагувати RAG / Аналітику
                      </Link>
                      <Link to={`/admin/chats?workspace_id=${ws.id}`} className="btn btn--ghost btn--sm">
                        Чати курсу
                      </Link>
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

export default CuratorOverviewPage;
