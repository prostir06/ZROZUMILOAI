import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationContext';
import { copyTextToClipboard } from '../utils/clipboard';

const emptyForm = {
  username: '',
  email: '',
  password: '',
  first_name: '',
  last_name: '',
  is_staff: false,
};

function UsersPage() {
  const { user: currentUser } = useAuth();
  const { confirm } = useNotifications();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [formMode, setFormMode] = useState(null);
  const [editingUserId, setEditingUserId] = useState(null);
  const [error, setError] = useState('');
  const [createdApiKey, setCreatedApiKey] = useState('');
  const [copiedKey, setCopiedKey] = useState(false);
  const copiedTimerRef = useRef(null);
  const [form, setForm] = useState(emptyForm);

  useEffect(() => () => {
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
    }
  }, []);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getUsers();
      setUsers(data);
    } catch (err) {
      console.error('Failed to load users:', err);
      setError('Не вдалося завантажити користувачів');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const resetForm = () => {
    setForm(emptyForm);
    setFormMode(null);
    setEditingUserId(null);
  };

  const openCreateForm = () => {
    setCreatedApiKey('');
    setError('');
    setForm(emptyForm);
    setFormMode('create');
    setEditingUserId(null);
  };

  const openEditForm = (user) => {
    setCreatedApiKey('');
    setError('');
    setForm({
      username: user.username,
      email: user.email,
      password: '',
      first_name: user.first_name || '',
      last_name: user.last_name || '',
      is_staff: user.is_staff,
    });
    setFormMode('edit');
    setEditingUserId(user.id);
  };

  const handleChange = (event) => {
    const { name, value, type, checked } = event.target;
    setForm({
      ...form,
      [name]: type === 'checkbox' ? checked : value,
    });
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    setCreatedApiKey('');

    try {
      if (formMode === 'edit') {
        const payload = {
          username: form.username,
          email: form.email,
          first_name: form.first_name,
          last_name: form.last_name,
          is_staff: form.is_staff,
        };
        if (form.password) {
          payload.password = form.password;
        }
        await api.updateUser(editingUserId, payload);
      } else {
        const created = await api.createUser(form);
        setCreatedApiKey(created.api_key || '');
      }
      resetForm();
      loadUsers();
    } catch (err) {
      console.error('Failed to save user:', err);
      setError(err.message || 'Помилка збереження користувача');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (userId, username) => {
    if (deletingId !== null) return;
    const confirmed = await confirm({
      title: 'Видалити користувача',
      message: `Видалити користувача "${username}"?`,
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;

    setDeletingId(userId);
    setError('');
    try {
      await api.deleteUser(userId);
      if (editingUserId === userId) {
        resetForm();
      }
      loadUsers();
    } catch (err) {
      console.error('Failed to delete user:', err);
      setError(err.message || 'Помилка видалення користувача');
    } finally {
      setDeletingId(null);
    }
  };

  const handleCopyKey = async (key) => {
    try {
      await copyTextToClipboard(key, 'Буфер обміну не підтримується браузером');
      setCopiedKey(true);
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => setCopiedKey(false), 2000);
    } catch (err) {
      console.error('Failed to copy API key to clipboard:', err);
      setError('Не вдалося скопіювати ключ до буфера обміну');
    }
  };

  return (
    <div className="page">
      <header className="page__header page__header--row">
        <div>
          <h2>Користувачі</h2>
          <p>Керування обліковими записами</p>
        </div>
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => (formMode === 'create' ? resetForm() : openCreateForm())}
        >
          {formMode === 'create' ? 'Скасувати' : 'Додати користувача'}
        </button>
      </header>

      {error && <div className="alert alert--error" role="alert">{error}</div>}

      {createdApiKey && (
        <div className="alert alert--success api-key-alert" role="status">
          <p><strong>API ключ створено.</strong> Збережіть його — більше не буде показано:</p>
          <code className="api-key">{createdApiKey}</code>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => handleCopyKey(createdApiKey)}
          >
            {copiedKey ? 'Скопійовано ✓' : 'Копіювати'}
          </button>
        </div>
      )}

      {formMode && (
        <section className="section card">
          <h3 className="section__title">
            {formMode === 'edit' ? 'Редагування користувача' : 'Новий користувач'}
          </h3>
          <form onSubmit={handleSubmit} className="form">
            <div className="form__row">
              <div className="form__group">
                <label htmlFor="user_username">Ім&apos;я користувача</label>
                <input
                  id="user_username"
                  name="username"
                  value={form.username}
                  onChange={handleChange}
                  required
                />
              </div>
              <div className="form__group">
                <label htmlFor="user_email">Email</label>
                <input
                  id="user_email"
                  name="email"
                  type="email"
                  value={form.email}
                  onChange={handleChange}
                  required
                />
              </div>
            </div>

            <div className="form__row">
              <div className="form__group">
                <label htmlFor="user_first_name">Ім&apos;я</label>
                <input
                  id="user_first_name"
                  name="first_name"
                  value={form.first_name}
                  onChange={handleChange}
                />
              </div>
              <div className="form__group">
                <label htmlFor="user_last_name">Прізвище</label>
                <input
                  id="user_last_name"
                  name="last_name"
                  value={form.last_name}
                  onChange={handleChange}
                />
              </div>
            </div>

            <div className="form__group">
              <label htmlFor="user_password">
                {formMode === 'edit' ? 'Новий пароль (необов\'язково)' : 'Пароль'}
              </label>
              <input
                id="user_password"
                name="password"
                type="password"
                value={form.password}
                onChange={handleChange}
                required={formMode === 'create'}
                minLength={form.password ? 8 : undefined}
              />
            </div>

            <label className="checkbox">
              <input
                type="checkbox"
                name="is_staff"
                checked={form.is_staff}
                onChange={handleChange}
                disabled={formMode === 'edit' && editingUserId === currentUser?.id}
              />
              Адміністратор
            </label>

            <div className="form__actions">
              <button type="submit" className="btn btn--primary" disabled={saving}>
                {saving ? 'Збереження...' : formMode === 'edit' ? 'Зберегти' : 'Створити'}
              </button>
              <button type="button" className="btn btn--ghost" onClick={resetForm} disabled={saving}>
                Скасувати
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="section">
        {loading ? (
          <div className="page-loading" role="status" aria-label="Завантаження користувачів">
            <div className="spinner" />
          </div>
        ) : users.length === 0 ? (
          <p className="empty-state">Користувачів не знайдено.</p>
        ) : (
          <div className="table-wrapper">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Користувач</th>
                  <th scope="col">Email</th>
                  <th scope="col">Ім&apos;я</th>
                  <th scope="col">Роль</th>
                  <th scope="col">API ключ</th>
                  <th scope="col">Дії</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td><strong>{u.username}</strong></td>
                    <td>{u.email}</td>
                    <td>{[u.first_name, u.last_name].filter(Boolean).join(' ') || '—'}</td>
                    <td>
                      <span
                        className={`badge ${
                          u.is_staff
                            ? 'badge--admin'
                            : u.is_curator
                              ? 'badge--curator'
                              : ''
                        }`}
                      >
                        {u.is_staff ? 'Адмін' : u.is_curator ? 'Куратор' : 'Користувач'}
                      </span>
                    </td>
                    <td>
                      <code className="api-key api-key--muted">
                        {u.api_key_prefix || '—'}
                      </code>
                    </td>
                    <td className="table__actions">
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => openEditForm(u)}
                      >
                        Редагувати
                      </button>
                      <button
                        type="button"
                        className="btn btn--danger btn--sm"
                        disabled={u.id === currentUser?.id || deletingId !== null}
                        onClick={() => handleDelete(u.id, u.username)}
                      >
                        {deletingId === u.id ? 'Видалення...' : 'Видалити'}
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

export default UsersPage;
