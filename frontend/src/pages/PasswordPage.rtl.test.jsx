// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import PasswordPage from './PasswordPage';

describe('PasswordPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('submits valid password change, displays success alert, and resets form', async () => {
    const changePasswordSpy = vi.spyOn(api, 'changePassword').mockResolvedValue({});

    render(<PasswordPage />);

    const currentInput = screen.getByLabelText('Поточний пароль');
    const newInput = screen.getByLabelText('Новий пароль');
    const confirmInput = screen.getByLabelText('Підтвердження пароля');

    fireEvent.change(currentInput, { target: { value: 'oldpass123' } });
    fireEvent.change(newInput, { target: { value: 'newpass123' } });
    fireEvent.change(confirmInput, { target: { value: 'newpass123' } });

    fireEvent.click(screen.getByRole('button', { name: 'Змінити пароль' }));

    await waitFor(() => {
      expect(changePasswordSpy).toHaveBeenCalledWith({
        current_password: 'oldpass123',
        new_password: 'newpass123',
        new_password_confirm: 'newpass123',
      });
      expect(screen.getByRole('status')).toHaveTextContent('Пароль успішно змінено');
    });

    expect(currentInput).toHaveValue('');
    expect(newInput).toHaveValue('');
    expect(confirmInput).toHaveValue('');
  });

  it('displays error alert when password change fails on server', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const changePasswordSpy = vi.spyOn(api, 'changePassword').mockRejectedValue(
      new Error('Невірний поточний пароль'),
    );

    render(<PasswordPage />);

    fireEvent.change(screen.getByLabelText('Поточний пароль'), {
      target: { value: 'oldpass123' },
    });
    fireEvent.change(screen.getByLabelText('Новий пароль'), {
      target: { value: 'newpass123' },
    });
    fireEvent.change(screen.getByLabelText('Підтвердження пароля'), {
      target: { value: 'newpass123' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Змінити пароль' }));

    await waitFor(() => {
      expect(changePasswordSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('alert')).toHaveTextContent('Невірний поточний пароль');
    });
  });

  it('validates password mismatch on client without calling API', () => {
    const changePasswordSpy = vi.spyOn(api, 'changePassword');

    render(<PasswordPage />);

    fireEvent.change(screen.getByLabelText('Поточний пароль'), {
      target: { value: 'oldpass123' },
    });
    fireEvent.change(screen.getByLabelText('Новий пароль'), {
      target: { value: 'newpass123' },
    });
    fireEvent.change(screen.getByLabelText('Підтвердження пароля'), {
      target: { value: 'different123' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Змінити пароль' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Паролі не співпадають');
    expect(changePasswordSpy).not.toHaveBeenCalled();
  });
});
