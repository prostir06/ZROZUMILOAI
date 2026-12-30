import { safeJson } from '../utils/safeJson.js';
import { consumeSSE } from '../utils/sse.js';

const API_BASE = import.meta.env.VITE_API_URL || '/api';
const DEFAULT_REQUEST_TIMEOUT_MS = 30000;
const LONG_REQUEST_TIMEOUT_MS = 300000;
const REFRESH_TIMEOUT_MS = 15000;
const AUTH_CONFIG_TIMEOUT_MS = 10000;

function isLongRunningRequest(path, method = 'GET') {
  if (String(method).toUpperCase() !== 'POST') {
    return false;
  }
  const cleanPath = String(path || '').split('?')[0];
  return (
    cleanPath === '/backups/'
    || cleanPath.startsWith('/chats/logs/analysis/')
    || cleanPath === '/ollama/models/pull/'
    || /^\/workspaces\/\d+\/rag-golden\/run\/?$/.test(cleanPath)
  );
}

function withDefaultTimeout(options = {}, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS) {
  if (options.signal || typeof AbortController === 'undefined') {
    return { signal: options.signal, cleanup: () => {} };
  }
  const controller = new AbortController();
  const timerId = setTimeout(() => {
    controller.abort(new DOMException('Час очікування відповіді вичерпано', 'TimeoutError'));
  }, timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timerId),
  };
}

const PUBLIC_AUTH_PATHS = [
  '/auth/login/',
  '/auth/refresh/',
  '/auth/register/',
  '/auth/config/',
];

const NON_REFRESHABLE_AUTH_PATHS = [
  ...PUBLIC_AUTH_PATHS,
  '/auth/logout/',
];

export class BaseApiClient {
  constructor() {
    this.baseUrl = API_BASE;
    this._refreshPromise = null;
    this._lastRefreshTransientError = false;
  }

  getToken() {
    try {
      return localStorage.getItem('access_token');
    } catch (err) {
      console.warn('Failed to read access token from localStorage:', err);
      return null;
    }
  }

  getRefreshToken() {
    try {
      return localStorage.getItem('refresh_token');
    } catch (err) {
      console.warn('Failed to read refresh token from localStorage:', err);
      return null;
    }
  }

  setTokens(access, refresh) {
    try {
      localStorage.setItem('access_token', access);
      localStorage.setItem('refresh_token', refresh);
    } catch (err) {
      console.warn('Failed to store auth tokens in localStorage:', err);
    }
  }

  clearTokens() {
    try {
      localStorage.removeItem('access_token');
      localStorage.removeItem('refresh_token');
      localStorage.removeItem('user');
    } catch (err) {
      console.warn('Failed to clear auth tokens from localStorage:', err);
    }
  }

  async logout() {
    const refresh = this.getRefreshToken();
    try {
      if (refresh && this.getToken()) {
        await this.request('/auth/logout/', {
          method: 'POST',
          body: JSON.stringify({ refresh }),
        });
      }
    } catch (err) {
      console.warn('Logout request failed:', err);
    } finally {
      this.clearTokens();
    }
  }

  _isNonRefreshableAuthPath(path) {
    return NON_REFRESHABLE_AUTH_PATHS.some((prefix) => path.startsWith(prefix));
  }

  _isPublicAuthPath(path) {
    return PUBLIC_AUTH_PATHS.some((prefix) => path.startsWith(prefix));
  }

  async _fetchWithAuth(path, options = {}, isRetry = false) {
    const headers = {
      ...options.headers,
    };

    const isFormData = options.body instanceof FormData;
    const hasContentType = Object.keys(headers).some(
      (key) => key.toLowerCase() === 'content-type',
    );
    if (options.body !== undefined && !isFormData && !hasContentType) {
      headers['Content-Type'] = 'application/json';
    }

    const token = this.getToken();
    if (token && !this._isPublicAuthPath(path)) {
      headers.Authorization = `Bearer ${token}`;
    }

    const { timeoutMs: customTimeoutMs, ...fetchOptions } = options;
    const effectiveTimeoutMs = Number.isFinite(customTimeoutMs) && customTimeoutMs > 0
      ? customTimeoutMs
      : (isLongRunningRequest(path, fetchOptions.method)
        ? LONG_REQUEST_TIMEOUT_MS
        : DEFAULT_REQUEST_TIMEOUT_MS);
    const { signal, cleanup } = withDefaultTimeout(fetchOptions, effectiveTimeoutMs);
    let response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        ...fetchOptions,
        headers,
        signal,
      });
    } finally {
      cleanup();
    }

    if (response.status === 401 && !this._isNonRefreshableAuthPath(path) && !isRetry) {
      const refreshed = await this.refreshToken();
      if (refreshed) {
        return this._fetchWithAuth(path, options, true);
      }
      if (!this._lastRefreshTransientError) {
        this.clearTokens();
        window.location.href = '/login';
      }
      throw new Error('Unauthorized');
    }

    return response;
  }

  async _consumeSSE(response, onChunk, signal = null, sseOptions = {}) {
    await consumeSSE(response, onChunk, { ...sseOptions, signal });
  }

  async request(path, options = {}) {
    return this._fetchWithAuth(path, options);
  }

  async refreshToken() {
    if (this._refreshPromise) {
      return this._refreshPromise;
    }

    this._refreshPromise = this._performRefresh().finally(() => {
      this._refreshPromise = null;
    });
    return this._refreshPromise;
  }

  async _performRefresh() {
    this._lastRefreshTransientError = false;
    const refresh = this.getRefreshToken();
    if (!refresh) return false;

    const { signal, cleanup } = withDefaultTimeout({}, REFRESH_TIMEOUT_MS);
    try {
      const response = await fetch(`${this.baseUrl}/auth/refresh/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh }),
        signal,
      });

      if (!response.ok) {
        if (response.status >= 500) {
          this._lastRefreshTransientError = true;
        }
        return false;
      }

      const data = await safeJson(response, null);
      if (!data?.access) return false;

      try {
        localStorage.setItem('access_token', data.access);
        if (data.refresh) {
          localStorage.setItem('refresh_token', data.refresh);
        }
      } catch (storageErr) {
        console.warn('Failed to persist refreshed tokens in localStorage:', storageErr);
      }
      return true;
    } catch (err) {
      this._lastRefreshTransientError = true;
      console.error('Token refresh request failed:', err);
      return false;
    } finally {
      cleanup();
    }
  }

  async getAuthConfig() {
    const { signal, cleanup } = withDefaultTimeout({}, AUTH_CONFIG_TIMEOUT_MS);
    try {
      const response = await fetch(`${this.baseUrl}/auth/config/`, { signal });
      if (!response.ok) {
        return { allow_registration: true };
      }
      return await response.json();
    } catch (err) {
      console.warn('Failed to fetch auth config, using fallback:', err);
      return { allow_registration: true };
    } finally {
      cleanup();
    }
  }

  async login(username, password) {
    const response = await this.request('/auth/login/', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });

    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(error.detail || 'Помилка входу');
    }

    const data = await safeJson(response, null);
    if (!data?.access || !data?.refresh) {
      throw new Error('Некоректна відповідь сервера при вході');
    }
    this.setTokens(data.access, data.refresh);
    if (data.user) {
      try {
        localStorage.setItem('user', JSON.stringify(data.user));
      } catch (storageErr) {
        console.warn('Failed to cache user in localStorage:', storageErr);
      }
    }
    return data;
  }

  async register(userData) {
    const response = await this.request('/auth/register/', {
      method: 'POST',
      body: JSON.stringify(userData),
    });

    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(
        error.detail || error.non_field_errors?.[0] || JSON.stringify(error),
      );
    }

    return safeJson(response);
  }

  async getCurrentUser() {
    const response = await this.request('/auth/me/');
    if (!response.ok) throw new Error('Не вдалося отримати профіль');
    return safeJson(response, null);
  }

  async changePassword({ current_password, new_password, new_password_confirm }) {
    const response = await this.request('/auth/me/change-password/', {
      method: 'POST',
      body: JSON.stringify({
        current_password,
        new_password,
        new_password_confirm,
      }),
    });

    if (!response.ok) {
      const error = await safeJson(response, {});
      const message = error.detail
        || error.current_password?.[0]
        || error.new_password?.[0]
        || error.new_password_confirm?.[0]
        || Object.values(error).flat()[0]
        || 'Не вдалося змінити пароль';
      throw new Error(message);
    }

    return safeJson(response, {});
  }

  async getUsers() {
    const response = await this.request('/auth/users/');
    if (!response.ok) throw new Error('Не вдалося отримати список користувачів');
    return safeJson(response, []);
  }

  async createUser(userData) {
    const response = await this.request('/auth/users/', {
      method: 'POST',
      body: JSON.stringify(userData),
    });

    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(error.detail || error.non_field_errors?.[0] || JSON.stringify(error));
    }

    return safeJson(response, null);
  }

  async deleteUser(userId) {
    const response = await this.request(`/auth/users/${userId}/`, {
      method: 'DELETE',
    });

    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(
        error.detail
        || error.non_field_errors?.[0]
        || 'Не вдалося видалити користувача',
      );
    }
    return true;
  }

  async updateUser(userId, userData) {
    const response = await this.request(`/auth/users/${userId}/`, {
      method: 'PATCH',
      body: JSON.stringify(userData),
    });

    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(
        error.detail
        || error.non_field_errors?.[0]
        || Object.values(error).flat()[0]
        || 'Не вдалося оновити користувача',
      );
    }

    return safeJson(response, null);
  }

  async getSystemHealthDetails() {
    const response = await this.request('/health/details/');
    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(error.detail || error.error || 'Не вдалося отримати деталі стану системи');
    }
    return safeJson(response, null);
  }
}
