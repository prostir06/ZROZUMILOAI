// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import { AuthProvider, useAuth } from './AuthContext';

function AuthStatusProbe() {
  const { user, loading, isAuthenticated } = useAuth();
  if (loading) return <div>loading</div>;
  return (
    <div>
      <span data-testid="auth-state">{isAuthenticated ? 'authenticated' : 'anonymous'}</span>
      <span data-testid="username">{user?.username || ''}</span>
    </div>
  );
}

describe('AuthProvider localStorage resilience', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(api, 'getAuthConfig').mockResolvedValue({ allow_registration: true });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('keeps user authenticated when localStorage.setItem throws after getCurrentUser', async () => {
    vi.spyOn(api, 'getToken').mockReturnValue('valid-token');
    vi.spyOn(api, 'getCurrentUser').mockResolvedValue({ id: 1, username: 'alice' });
    const clearTokensSpy = vi.spyOn(api, 'clearTokens').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const quotaErr = new DOMException('QuotaExceededError', 'QuotaExceededError');
    vi.spyOn(Storage.prototype, 'getItem').mockReturnValue(null);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw quotaErr;
    });

    render(
      <AuthProvider>
        <AuthStatusProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('auth-state')).toHaveTextContent('authenticated');
    });
    expect(screen.getByTestId('username')).toHaveTextContent('alice');
    expect(clearTokensSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      'Failed to cache user in localStorage:',
      quotaErr,
    );
  });

  it('does not crash when localStorage.getItem throws on mount', async () => {
    vi.spyOn(api, 'getToken').mockReturnValue('valid-token');
    vi.spyOn(api, 'getCurrentUser').mockResolvedValue({ id: 2, username: 'bob' });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {});

    render(
      <AuthProvider>
        <AuthStatusProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('auth-state')).toHaveTextContent('authenticated');
    });
    expect(screen.getByTestId('username')).toHaveTextContent('bob');
    expect(errorSpy).toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
  });
});
