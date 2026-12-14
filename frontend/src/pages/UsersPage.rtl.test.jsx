// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import * as AuthContextModule from '../context/AuthContext';
import UsersPage from './UsersPage';

describe('UsersPage role badges', () => {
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
    vi.spyOn(api, 'getUsers').mockResolvedValue([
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
    ]);

    render(<UsersPage />);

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
});
