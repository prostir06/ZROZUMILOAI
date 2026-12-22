// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as AuthContextModule from '../context/AuthContext';
import ProfileLayout from './ProfileLayout';

describe('ProfileLayout', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders profile navigation links and logs out to /login on click', () => {
    const logoutMock = vi.fn();
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      logout: logoutMock,
    });

    render(
      <MemoryRouter initialEntries={['/profile/appearance']}>
        <Routes>
          <Route path="/profile" element={<ProfileLayout />}>
            <Route path="appearance" element={<div>Appearance content</div>} />
            <Route path="password" element={<div>Password content</div>} />
          </Route>
          <Route path="/login" element={<div>Login page</div>} />
        </Routes>
      </MemoryRouter>,
    );

    const appearanceLink = screen.getByRole('link', { name: 'Оформлення' });
    const passwordLink = screen.getByRole('link', { name: 'Пароль' });
    expect(appearanceLink).toHaveAttribute('href', '/profile/appearance');
    expect(passwordLink).toHaveAttribute('href', '/profile/password');
    expect(screen.getByText('Appearance content')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Вийти' }));
    expect(logoutMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Login page')).toBeInTheDocument();
  });
});
