import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { BaseApiClient } from './base';

describe('ApiBase error resilience', () => {
  const originalFetch = globalThis.fetch;
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalLocalStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = originalLocalStorage;
    }
  });

  it('getAuthConfig returns fallback config when fetch throws network error', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    const api = new BaseApiClient();
    const config = await api.getAuthConfig();

    expect(config).toEqual({ allow_registration: true });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/auth/config/',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('getAuthConfig returns fallback config when response is not ok', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
    });

    const api = new BaseApiClient();
    const config = await api.getAuthConfig();

    expect(config).toEqual({ allow_registration: true });
  });

  it('getAuthConfig returns parsed JSON when response is ok', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ allow_registration: false, default_model: 'llama3' }),
    });

    const api = new BaseApiClient();
    const config = await api.getAuthConfig();

    expect(config).toEqual({ allow_registration: false, default_model: 'llama3' });
  });

  it('refreshToken saves rotated refresh token and deduplicates concurrent calls', async () => {
    const storage = new Map([['refresh_token', 'old-refresh']]);
    globalThis.localStorage = {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    };

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ access: 'new-access', refresh: 'new-refresh' }),
    });

    const api = new BaseApiClient();
    const [ok1, ok2] = await Promise.all([api.refreshToken(), api.refreshToken()]);

    expect(ok1).toBe(true);
    expect(ok2).toBe(true);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(storage.get('access_token')).toBe('new-access');
    expect(storage.get('refresh_token')).toBe('new-refresh');
  });

  it('deleteUser and updateUser throw clean fallback errors on non-JSON error responses', async () => {
    globalThis.localStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError('Unexpected token < in JSON');
      },
    });

    const api = new BaseApiClient();
    await expect(api.deleteUser(5)).rejects.toThrow('Не вдалося видалити користувача');
    await expect(api.updateUser(5, { is_staff: false })).rejects.toThrow('Не вдалося оновити користувача');
  });

  it('login throws descriptive error when 200 response returns invalid JSON or missing tokens', async () => {
    const setItem = vi.fn();
    globalThis.localStorage = {
      getItem: () => null,
      setItem,
      removeItem: () => {},
    };

    const api = new BaseApiClient();

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected end of JSON input');
      },
    });
    await expect(api.login('admin', 'secret')).rejects.toThrow(
      'Некоректна відповідь сервера при вході',
    );

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ access: 'only-access' }),
    });
    await expect(api.login('admin', 'secret')).rejects.toThrow(
      'Некоректна відповідь сервера при вході',
    );
    expect(setItem).not.toHaveBeenCalled();
  });

  it('getSystemHealthDetails fetches /health/details/ and throws clean error on non-JSON failure', async () => {
    globalThis.localStorage = {
      getItem: () => 'token-1',
      setItem: () => {},
      removeItem: () => {},
    };
    const payload = {
      status: 'ok',
      celery: { status: 'ok', workers: 1 },
      telegram_poller: { status: 'ok', active_bots: 1, bots_with_errors: 0 },
      rag: { total_documents: 2, processing: 0, ready: 2, failed: 0 },
    };

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => payload,
    });
    const api = new BaseApiClient();
    await expect(api.getSystemHealthDetails()).resolves.toEqual(payload);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/health/details/',
      expect.any(Object),
    );

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => {
        throw new SyntaxError('Bad gateway');
      },
    });
    await expect(api.getSystemHealthDetails()).rejects.toThrow(
      'Не вдалося отримати деталі стану системи',
    );
  });

  it('handles throwing localStorage gracefully across token helpers and login', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storageError = new Error('Storage disabled');
    globalThis.localStorage = {
      getItem: vi.fn().mockImplementation(() => {
        throw storageError;
      }),
      setItem: vi.fn().mockImplementation(() => {
        throw storageError;
      }),
      removeItem: vi.fn().mockImplementation(() => {
        throw storageError;
      }),
    };

    const api = new BaseApiClient();
    expect(api.getToken()).toBeNull();
    expect(api.getRefreshToken()).toBeNull();
    expect(() => api.setTokens('a', 'r')).not.toThrow();
    expect(() => api.clearTokens()).not.toThrow();

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ access: 'acc', refresh: 'ref', user: { id: 1, username: 'admin' } }),
    });
    const loginData = await api.login('admin', 'secret');
    expect(loginData.user.username).toBe('admin');
    expect(warnSpy).toHaveBeenCalled();
  });

  it('sets Content-Type only when a non-FormData body is present and respects existing header case-insensitively', async () => {
    globalThis.localStorage = {
      getItem: () => 'token-1',
      setItem: () => {},
      removeItem: () => {},
    };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    globalThis.fetch = fetchMock;

    const api = new BaseApiClient();
    await api.request('/backups/latest/download/');
    expect(fetchMock.mock.calls[0][1].headers['Content-Type']).toBeUndefined();

    await api.request('/chats/', { method: 'POST', body: JSON.stringify({ title: 'Test' }) });
    expect(fetchMock.mock.calls[1][1].headers['Content-Type']).toBe('application/json');

    await api.request('/custom/', {
      method: 'POST',
      body: 'raw',
      headers: { 'content-type': 'text/plain' },
    });
    expect(fetchMock.mock.calls[2][1].headers['Content-Type']).toBeUndefined();
    expect(fetchMock.mock.calls[2][1].headers['content-type']).toBe('text/plain');
  });

  it('refreshes expired JWT on protected /auth/me/ 401 and retries with new access token', async () => {
    const storage = new Map([
      ['access_token', 'expired-access'],
      ['refresh_token', 'valid-refresh'],
    ]);
    globalThis.localStorage = {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    };

    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 401 })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ access: 'fresh-access', refresh: 'fresh-refresh' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 1, username: 'admin' }),
      });
    globalThis.fetch = fetchMock;

    const api = new BaseApiClient();
    const res = await api.request('/auth/me/');

    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][0]).toBe('/api/auth/refresh/');
    expect(fetchMock.mock.calls[2][0]).toBe('/api/auth/me/');
    expect(fetchMock.mock.calls[2][1].headers.Authorization).toBe('Bearer fresh-access');
    expect(storage.get('access_token')).toBe('fresh-access');
    expect(storage.get('refresh_token')).toBe('fresh-refresh');
  });

  it('does not call /auth/refresh/ on 401 from /auth/login/', async () => {
    globalThis.localStorage = {
      getItem: () => 'some-refresh',
      setItem: () => {},
      removeItem: () => {},
    };
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 401 });
    globalThis.fetch = fetchMock;

    const api = new BaseApiClient();
    const res = await api.request('/auth/login/', {
      method: 'POST',
      body: JSON.stringify({ username: 'u', password: 'p' }),
    });

    expect(res.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/login/');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });

  it('does not trigger refresh redirect on 401 from /auth/logout/', async () => {
    const storage = new Map([
      ['access_token', 'expired-access'],
      ['refresh_token', 'expired-refresh'],
    ]);
    globalThis.localStorage = {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    };
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 401 });
    globalThis.fetch = fetchMock;

    const api = new BaseApiClient();
    await api.logout();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/logout/');
    expect(storage.has('refresh_token')).toBe(false);
  });

  it('preserves refresh_token when /auth/refresh/ fails with transient 503', async () => {
    const storage = new Map([
      ['access_token', 'old-access'],
      ['refresh_token', 'valid-refresh'],
    ]);
    globalThis.localStorage = {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    };
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 401 })
      .mockResolvedValueOnce({ ok: false, status: 503 });

    const api = new BaseApiClient();
    await expect(api.request('/auth/me/')).rejects.toThrow('Unauthorized');
    expect(storage.get('refresh_token')).toBe('valid-refresh');
  });

  it('attaches a default AbortSignal when caller omits signal', async () => {
    globalThis.localStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    globalThis.fetch = fetchMock;

    const api = new BaseApiClient();
    await api.request('/health/');

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/health/',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });
});
