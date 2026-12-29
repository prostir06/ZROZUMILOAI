// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import RegisterPage from './RegisterPage';

function renderRegisterPage() {
  return render(
    <MemoryRouter initialEntries={['/register']}>
      <Routes>
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/login" element={<div>Сторінка входу</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

function fillRequiredFields() {
  fireEvent.change(screen.getByLabelText("Ім'я користувача"), {
    target: { value: 'newuser' },
  });
  fireEvent.change(screen.getByLabelText('Email'), {
    target: { value: 'newuser@example.com' },
  });
  fireEvent.change(screen.getByLabelText('Пароль'), {
    target: { value: 'strongpass1' },
  });
  fireEvent.change(screen.getByLabelText('Підтвердження'), {
    target: { value: 'strongpass1' },
  });
}

describe('RegisterPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('submits registration form and navigates to /login when no api_key is returned', async () => {
    const registerSpy = vi.spyOn(api, 'register').mockResolvedValue({});

    renderRegisterPage();
    fillRequiredFields();

    fireEvent.click(screen.getByRole('button', { name: 'Зареєструватися' }));

    await waitFor(() => {
      expect(registerSpy).toHaveBeenCalledWith({
        username: 'newuser',
        email: 'newuser@example.com',
        password: 'strongpass1',
        password_confirm: 'strongpass1',
        first_name: '',
        last_name: '',
      });
      expect(screen.getByText('Сторінка входу')).toBeInTheDocument();
    });
  });

  it('displays generated api_key and navigates to /login on button click', async () => {
    vi.spyOn(api, 'register').mockResolvedValue({ api_key: 'ak_test_12345' });

    renderRegisterPage();
    fillRequiredFields();

    fireEvent.click(screen.getByRole('button', { name: 'Зареєструватися' }));

    await waitFor(() => {
      expect(screen.getByText('Реєстрація успішна')).toBeInTheDocument();
      expect(screen.getByText('ak_test_12345')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Перейти до входу' }));
    expect(screen.getByText('Сторінка входу')).toBeInTheDocument();
  });

  it('displays error alert when registration fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(api, 'register').mockRejectedValue(new Error('Паролі не співпадають'));

    renderRegisterPage();
    fillRequiredFields();

    fireEvent.click(screen.getByRole('button', { name: 'Зареєструватися' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Паролі не співпадають');
    });
  });

  it('validates password mismatch on client without calling register API', () => {
    const registerSpy = vi.spyOn(api, 'register');

    renderRegisterPage();
    fillRequiredFields();
    fireEvent.change(screen.getByLabelText('Підтвердження'), {
      target: { value: 'different123' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Зареєструватися' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Паролі не співпадають');
    expect(registerSpy).not.toHaveBeenCalled();
  });

  it('copies one-time API key after successful registration', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    vi.spyOn(api, 'register').mockResolvedValue({ api_key: 'zai_new_key_123' });

    renderRegisterPage();
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: 'Зареєструватися' }));

    await waitFor(() => {
      expect(screen.getByText('zai_new_key_123')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Копіювати ключ' }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('zai_new_key_123');
      expect(screen.getByRole('button', { name: 'Скопійовано ✓' })).toBeInTheDocument();
    });
  });
});
