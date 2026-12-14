// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as AuthContextModule from '../context/AuthContext';
import LoginPage from './LoginPage';

function renderLoginPage() {
  return render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<div>Головна сторінка</div>} />
        <Route path="/register" element={<div>Сторінка реєстрації</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('LoginPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('submits username and password, calls login, and navigates to /', async () => {
    const loginMock = vi.fn().mockResolvedValue({});
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      login: loginMock,
      allowRegistration: false,
    });

    renderLoginPage();

    fireEvent.change(screen.getByLabelText("Ім'я користувача"), {
      target: { value: 'alice' },
    });
    fireEvent.change(screen.getByLabelText('Пароль'), {
      target: { value: 'secret123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Увійти' }));

    await waitFor(() => {
      expect(loginMock).toHaveBeenCalledWith('alice', 'secret123');
      expect(screen.getByText('Головна сторінка')).toBeInTheDocument();
    });
  });

  it('displays error alert when login fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const loginMock = vi.fn().mockRejectedValue(new Error('Невірний логін або пароль'));
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      login: loginMock,
      allowRegistration: false,
    });

    renderLoginPage();

    fireEvent.change(screen.getByLabelText("Ім'я користувача"), {
      target: { value: 'alice' },
    });
    fireEvent.change(screen.getByLabelText('Пароль'), {
      target: { value: 'wrongpass' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Увійти' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Невірний логін або пароль');
    });
  });

  it('renders registration link only when allowRegistration is true', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      login: vi.fn(),
      allowRegistration: true,
    });

    renderLoginPage();
    expect(screen.getByRole('link', { name: 'Зареєструватися' })).toHaveAttribute('href', '/register');
  });
});
