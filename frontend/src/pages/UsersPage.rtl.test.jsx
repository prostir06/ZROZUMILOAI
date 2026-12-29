// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import * as AuthContextModule from '../context/AuthContext';
import { NotificationProvider } from '../context/NotificationContext';
import * as clipboardModule from '../utils/clipboard';
import UsersPage from './UsersPage';

const initialUsers = [
  {
    id: 1,
    username: 'admin',
    email: 'admin@example.com',
    first_name: 'Адмін',
    last_name: '',
    is_staff: true,
    is_curator: false,
    api_key_prefix: 'ak_adm',
  },
  {
    id: 2,
    username: 'curator',
    email: 'curator@example.com',
    first_name: 'Куратор',
    last_name: '',
    is_staff: false,
    is_curator: true,
    api_key_prefix: 'ak_cur',
  },
  {
    id: 3,
    username: 'student',
    email: 'student@example.com',
    first_name: 'Студент',
    last_name: '',
    is_staff: false,
    is_curator: false,
    api_key_prefix: 'ak_stu',
  },
];

function renderUsersPage() {
  return render(
    <NotificationProvider>
      <UsersPage />
    </NotificationProvider>,
  );
}

describe('UsersPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: { id: 1, username: 'admin', is_staff: true },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders Адмін, Куратор, and Користувач role badges accurately', async () => {
    vi.spyOn(api, 'getUsers').mockResolvedValue(initialUsers);

    renderUsersPage();

    await waitFor(() => {
      expect(screen.getByText('admin')).toBeInTheDocument();
    });

    const adminBadge = screen.getByText('Адмін', { selector: 'span.badge' });
    expect(adminBadge).toHaveClass('badge', 'badge--admin');

    const curatorBadge = screen.getByText('Куратор', { selector: 'span.badge' });
    expect(curatorBadge).toHaveClass('badge', 'badge--curator');

    const userBadge = screen.getByText('Користувач', { selector: 'span.badge' });
    expect(userBadge).toHaveClass('badge');
    expect(userBadge).not.toHaveClass('badge--admin');
    expect(userBadge).not.toHaveClass('badge--curator');
  });

  it('creates a new user, displays one-time API key, and copies it to clipboard', async () => {
    const getUsersSpy = vi.spyOn(api, 'getUsers').mockResolvedValue(initialUsers);
    const createUserSpy = vi.spyOn(api, 'createUser').mockResolvedValue({
      id: 4,
      username: 'newuser',
      email: 'newuser@example.com',
      api_key: 'zai_secret_one_time_key',
    });
    const copySpy = vi.spyOn(clipboardModule, 'copyTextToClipboard').mockResolvedValue(undefined);

    renderUsersPage();

    await waitFor(() => {
      expect(screen.getByText('admin')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Додати користувача' }));

    fireEvent.change(screen.getByLabelText("Ім'я користувача"), { target: { value: 'newuser' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'newuser@example.com' } });
    fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: 'StrongPass123!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Створити' }));

    await waitFor(() => {
      expect(createUserSpy).toHaveBeenCalledWith({
        username: 'newuser',
        email: 'newuser@example.com',
        password: 'StrongPass123!',
        first_name: '',
        last_name: '',
        is_staff: false,
      });
    });

    expect(screen.getByText('zai_secret_one_time_key')).toBeInTheDocument();
    expect(getUsersSpy).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: 'Копіювати' }));
    await waitFor(() => {
      expect(copySpy).toHaveBeenCalledWith(
        'zai_secret_one_time_key',
        'Буфер обміну не підтримується браузером',
      );
      expect(screen.getByRole('button', { name: 'Скопійовано ✓' })).toBeInTheDocument();
    });
  });

  it('prevents self-demotion and self-deletion while allowing editing and deleting other users', async () => {
    vi.spyOn(api, 'getUsers').mockResolvedValue(initialUsers);
    const updateUserSpy = vi.spyOn(api, 'updateUser').mockResolvedValue({});
    const deleteUserSpy = vi.spyOn(api, 'deleteUser').mockResolvedValue({});

    renderUsersPage();

    await waitFor(() => {
      expect(screen.getByText('admin')).toBeInTheDocument();
    });

    const adminRow = screen.getByText('admin').closest('tr');
    expect(within(adminRow).getByRole('button', { name: 'Видалити' })).toBeDisabled();

    fireEvent.click(within(adminRow).getByRole('button', { name: 'Редагувати' }));
    expect(screen.getByRole('checkbox', { name: 'Адміністратор' })).toBeDisabled();

    const studentRow = screen.getByText('student').closest('tr');
    fireEvent.click(within(studentRow).getByRole('button', { name: 'Редагувати' }));
    const staffCheckbox = screen.getByRole('checkbox', { name: 'Адміністратор' });
    expect(staffCheckbox).toBeEnabled();

    fireEvent.change(screen.getByLabelText("Ім'я"), { target: { value: 'Оновлений' } });
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }));

    await waitFor(() => {
      expect(updateUserSpy).toHaveBeenCalledWith(3, {
        username: 'student',
        email: 'student@example.com',
        first_name: 'Оновлений',
        last_name: '',
        is_staff: false,
      });
    });

    await waitFor(() => {
      expect(screen.getByText('student')).toBeInTheDocument();
    });
    const refreshedStudentRow = screen.getByText('student').closest('tr');
    fireEvent.click(within(refreshedStudentRow).getByRole('button', { name: 'Видалити' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Видалити користувача "student"?')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Видалити' }));
    await waitFor(() => {
      expect(deleteUserSpy).toHaveBeenCalledWith(3);
    });
  });

  it('renders empty state when no users exist', async () => {
    vi.spyOn(api, 'getUsers').mockResolvedValue([]);

    renderUsersPage();

    expect(await screen.findByText('Користувачів не знайдено.')).toBeInTheDocument();
  });

  it('guards in-flight save and delete requests and recovers on API errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(api, 'getUsers').mockResolvedValue([
      {
        id: 1,
        username: 'admin',
        email: 'admin@example.com',
        first_name: 'Admin',
        last_name: '',
        is_staff: true,
        api_key: 'ak_admin',
      },
      {
        id: 3,
        username: 'student',
        email: 'student@example.com',
        first_name: 'Student',
        last_name: '',
        is_staff: false,
        api_key: 'ak_student',
      },
      {
        id: 4,
        username: 'other',
        email: 'other@example.com',
        first_name: 'Other',
        last_name: '',
        is_staff: false,
        api_key: 'ak_other',
      },
    ]);

    let rejectCreate;
    const createUserSpy = vi.spyOn(api, 'createUser').mockImplementation(
      () => new Promise((_resolve, reject) => {
        rejectCreate = reject;
      }),
    );

    let rejectDelete;
    const deleteUserSpy = vi.spyOn(api, 'deleteUser').mockImplementation(
      () => new Promise((_resolve, reject) => {
        rejectDelete = reject;
      }),
    );

    renderUsersPage();
    expect(await screen.findByText('student')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Додати користувача' }));
    fireEvent.change(screen.getByLabelText("Ім'я користувача"), { target: { value: 'newuser' } });
    fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: 'secret123' } });

    const form = screen.getByRole('button', { name: 'Створити' }).closest('form');
    fireEvent.submit(form);
    fireEvent.submit(form);

    expect(createUserSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Збереження...' })).toBeDisabled();

    rejectCreate(new Error('Помилка створення'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Помилка створення');
    expect(screen.getByRole('button', { name: 'Створити' })).toBeEnabled();

    fireEvent.click(screen.getAllByRole('button', { name: 'Скасувати' })[0]);

    const studentRow = screen.getByText('student').closest('tr');
    const otherRow = screen.getByText('other').closest('tr');
    fireEvent.click(within(studentRow).getByRole('button', { name: 'Видалити' }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Видалити' }));

    await waitFor(() => {
      expect(deleteUserSpy).toHaveBeenCalledTimes(1);
    });
    expect(within(studentRow).getByRole('button', { name: 'Видалення...' })).toBeDisabled();
    expect(within(otherRow).getByRole('button', { name: 'Видалити' })).toBeDisabled();

    rejectDelete(new Error('Помилка видалення'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Помилка видалення');
    expect(within(studentRow).getByRole('button', { name: 'Видалити' })).toBeEnabled();
    expect(within(otherRow).getByRole('button', { name: 'Видалити' })).toBeEnabled();
  });
});
