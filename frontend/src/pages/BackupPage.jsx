import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { useNotifications } from '../context/NotificationContext';
import { formatBytes } from '../utils/format';

function BackupPage() {
  const { confirm } = useNotifications();
  const [backups, setBackups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const mountedRef = useRef(true);
  const creatingRef = useRef(false);
  const pollTimerRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, []);

  const loadBackups = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getBackups();
      if (!mountedRef.current) return;
      setBackups(data.backups || []);
    } catch (err) {
      if (!mountedRef.current) return;
      console.error('Failed to load backups:', err);
      setError(err.message || 'Не вдалося завантажити список');
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadBackups();
  }, [loadBackups]);

  const handleCreate = async () => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    setError('');
    setSuccess('');
    try {
      let data = await api.createBackup();
      if (data?.task_id && data?.status === 'pending') {
        const deadline = Date.now() + 180000;
        while (mountedRef.current && Date.now() < deadline) {
          await new Promise((resolve) => {
            pollTimerRef.current = setTimeout(resolve, 1500);
          });
          pollTimerRef.current = null;
          if (!mountedRef.current) return;
          data = await api.getBackupTaskStatus(data.task_id);
          if (data?.status === 'completed' || data?.status === 'failed') {
            break;
          }
        }
        if (!mountedRef.current) return;
        if (data?.status === 'pending') {
          throw new Error('Створення резервної копії триває у фоні. Оновіть список трохи пізніше.');
        }
      }
      if (!mountedRef.current) return;
      if (data?.status === 'failed') {
        throw new Error(data.error || 'Помилка створення backup');
      }
      const backup = data?.result || data;
      if (data?.status !== 'completed' && !backup?.filename) {
        throw new Error(data?.error || 'Невідомий статус створення резервної копії');
      }
      setSuccess(`Резервну копію створено: ${backup?.filename || ''}`.trim());
      loadBackups();
    } catch (err) {
      console.error('Failed to create backup:', err);
      if (mountedRef.current) {
        setError(err.message || 'Помилка створення backup');
      }
    } finally {
      creatingRef.current = false;
      if (mountedRef.current) {
        setCreating(false);
      }
    }
  };

  const handleDownload = async (filename) => {
    try {
      await api.downloadBackup(filename);
    } catch (err) {
      console.error('Failed to download backup:', err);
      setError(err.message || 'Помилка завантаження');
    }
  };

  const handleDelete = async (filename) => {
    const confirmed = await confirm({
      title: 'Видалити резервну копію',
      message: `Видалити резервну копію "${filename}"?`,
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;

    try {
      await api.deleteBackup(filename);
      loadBackups();
    } catch (err) {
      console.error('Failed to delete backup:', err);
      setError(err.message || 'Помилка видалення');
    }
  };

  return (
    <div className="page">
      <header className="page__header page__header--row">
        <div>
          <h2>Резервні копії</h2>
          <p>Створення та керування backup бази даних</p>
        </div>
        <button
          type="button"
          className="btn btn--primary"
          onClick={handleCreate}
          disabled={creating}
        >
          {creating ? 'Створення...' : 'Створити backup'}
        </button>
      </header>

      {error && <div className="alert alert--error" role="alert">{error}</div>}
      {success && <div className="alert alert--success" role="status">{success}</div>}

      <section className="section">
        <div className="section__header">
          <h3 className="section__title">Збережені копії</h3>
          <button type="button" className="btn btn--ghost btn--sm" onClick={loadBackups}>
            Оновити
          </button>
        </div>

        {loading ? (
          <div className="page-loading" role="status" aria-label="Завантаження копій">
            <div className="spinner" />
          </div>
        ) : backups.length === 0 ? (
          <p className="empty-state">Резервних копій ще немає. Створіть першу backup.</p>
        ) : (
          <div className="table-wrapper">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Файл</th>
                  <th scope="col">Розмір</th>
                  <th scope="col">Тип БД</th>
                  <th scope="col">Дата</th>
                  <th scope="col">Дії</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((item) => (
                  <tr key={item.filename}>
                    <td><strong>{item.filename}</strong></td>
                    <td>{formatBytes(item.size)}</td>
                    <td>{item.engine}</td>
                    <td>{new Date(item.created_at).toLocaleString('uk-UA')}</td>
                    <td className="table__actions">
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => handleDownload(item.filename)}
                      >
                        Завантажити
                      </button>
                      <button
                        type="button"
                        className="btn btn--danger btn--sm"
                        onClick={() => handleDelete(item.filename)}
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

export default BackupPage;
