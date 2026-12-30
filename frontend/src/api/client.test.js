import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { ApiClient } from './client';

describe('ApiClient resolveKnowledgeGap', () => {
  let client;
  let originalFetch;
  let originalLocalStorage;

  beforeEach(() => {
    client = new ApiClient();
    originalFetch = globalThis.fetch;
    originalLocalStorage = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: vi.fn().mockReturnValue('mock-token'),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.localStorage = originalLocalStorage;
    vi.restoreAllMocks();
  });

  it('sends PATCH request to resolve endpoint with default resolved = true', async () => {
    const mockResponse = {
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({
        success: true,
        log_id: 42,
        is_resolved: true,
        resolved_at: '2026-11-09T17:00:00Z',
      }),
    };
    globalThis.fetch = vi.fn().mockResolvedValue(mockResponse);

    const result = await client.resolveKnowledgeGap(1, 42);

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    const [url, options] = globalThis.fetch.mock.calls[0];
    expect(url).toBe('/api/workspaces/1/analytics/gaps/42/resolve/');
    expect(options.method).toBe('PATCH');
    expect(JSON.parse(options.body)).toEqual({ resolved: true });
    expect(result.success).toBe(true);
    expect(result.is_resolved).toBe(true);
  });

  it('sends PATCH request with resolved = false to reopen gap', async () => {
    const mockResponse = {
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({
        success: true,
        log_id: 42,
        is_resolved: false,
        resolved_at: null,
      }),
    };
    globalThis.fetch = vi.fn().mockResolvedValue(mockResponse);

    const result = await client.resolveKnowledgeGap(1, 42, false);

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    const [, options] = globalThis.fetch.mock.calls[0];
    expect(options.method).toBe('PATCH');
    expect(JSON.parse(options.body)).toEqual({ resolved: false });
    expect(result.is_resolved).toBe(false);
  });

  it('throws descriptive error on failed response', async () => {
    const mockResponse = {
      ok: false,
      status: 404,
      json: vi.fn().mockResolvedValue({ error: 'Прогалину знань не знайдено' }),
    };
    globalThis.fetch = vi.fn().mockResolvedValue(mockResponse);

    await expect(client.resolveKnowledgeGap(1, 999)).rejects.toThrow(
      'Прогалину знань не знайдено',
    );
  });
});

describe('ApiClient non-JSON error resilience', () => {
  let client;
  let originalFetch;
  let originalLocalStorage;

  beforeEach(() => {
    client = new ApiClient();
    originalFetch = globalThis.fetch;
    originalLocalStorage = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: vi.fn().mockReturnValue('mock-token'),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.localStorage = originalLocalStorage;
    vi.restoreAllMocks();
  });

  function mockBadGateway() {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      json: vi.fn().mockRejectedValue(new SyntaxError('Unexpected token < in JSON')),
    });
  }

  it('throws fallback errors instead of SyntaxError on non-JSON 502 error responses', async () => {
    mockBadGateway();

    await expect(client.createWorkspace({ name: 'WS' })).rejects.toThrow('Не вдалося створити workspace');
    await expect(client.updateWorkspace(1, { name: 'WS' })).rejects.toThrow('Не вдалося оновити workspace');
    await expect(client.createWidgetToken(1, 'lbl')).rejects.toThrow('Не вдалося створити widget token');
    await expect(client.createChat({ title: 'Chat' })).rejects.toThrow('Не вдалося створити чат');
    await expect(client.updateChat(1, { title: 'Chat' })).rejects.toThrow('Не вдалося оновити чат');
    await expect(client.getModels()).rejects.toThrow('Не вдалося отримати моделі');
    await expect(client.getBackups()).rejects.toThrow('Не вдалося отримати резервні копії');
    await expect(client.createBackup()).rejects.toThrow('Не вдалося створити резервну копію');
    await expect(client.deleteBackup('test.tar.gz')).rejects.toThrow('Не вдалося видалити резервну копію');
  });

  it('reports fallback error in pullModelStream when error response is not JSON', async () => {
    mockBadGateway();

    const onProgress = vi.fn();
    client.pullModelStream('llama3', onProgress);

    await vi.waitFor(() => {
      expect(onProgress).toHaveBeenCalledWith({
        error: 'Не вдалося завантажити модель',
      });
    });
  });

  it('suppresses AbortError in pullModelStream without logging or reporting error', async () => {
    const abortError = new DOMException('Aborted', 'AbortError');
    globalThis.fetch = vi.fn().mockRejectedValue(abortError);
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onProgress = vi.fn();

    const controller = client.pullModelStream('llama3', onProgress);
    controller.abort();

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(consoleSpy).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('uses this.request and revokes object URL even if link.click throws in exportWorkspaceChatLogs and downloadBackup', async () => {
    const requestSpy = vi.spyOn(client, 'request').mockResolvedValue({
      ok: true,
      blob: vi.fn().mockResolvedValue(new Blob(['data'])),
      headers: { get: () => 'attachment; filename="logs.csv"' },
    });
    const revokeObjectURL = vi.fn();
    const createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    const removeSpy = vi.fn();
    const mockLink = {
      href: '',
      download: '',
      click: vi.fn(() => {
        throw new Error('Click blocked');
      }),
      remove: removeSpy,
    };

    const originalWindow = globalThis.window;
    const originalDocument = globalThis.document;
    globalThis.window = { URL: { createObjectURL, revokeObjectURL } };
    globalThis.document = { createElement: vi.fn().mockReturnValue(mockLink) };

    try {
      await expect(client.exportWorkspaceChatLogs('csv', { range: '7d' })).rejects.toThrow('Click blocked');
      expect(requestSpy).toHaveBeenCalledWith('/chats/logs/export/?export_format=csv&range=7d');
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
      expect(removeSpy).toHaveBeenCalledTimes(1);

      await expect(client.downloadBackup('backup.tar.gz')).rejects.toThrow('Click blocked');
      expect(requestSpy).toHaveBeenCalledWith('/backups/backup.tar.gz/download/');
      expect(revokeObjectURL).toHaveBeenCalledTimes(2);
      expect(removeSpy).toHaveBeenCalledTimes(2);
    } finally {
      globalThis.window = originalWindow;
      globalThis.document = originalDocument;
    }
  });

  it('uses extended 300s timeout for POST /chats/logs/analysis/ and 30s timeout for normal GET requests', async () => {
    vi.useFakeTimers();
    const signals = [];
    globalThis.fetch = vi.fn((_url, init) => {
      signals.push(init.signal);
      return new Promise(() => {});
    });

    try {
      client.analyzeWorkspaceChatLogs({});
      client.request('/chats/logs/analysis/?workspace_id=1', { method: 'POST', body: '{}' });
      client.pullModelStream('llama3', () => {});
      client.request('/chats/logs/');

      expect(signals).toHaveLength(4);
      await vi.advanceTimersByTimeAsync(30000);

      expect(signals[0].aborted).toBe(false);
      expect(signals[1].aborted).toBe(false);
      expect(signals[2].aborted).toBe(false);
      expect(signals[3].aborted).toBe(true);
      expect(signals[3].reason?.message).toBe('Час очікування відповіді вичерпано');
    } finally {
      vi.useRealTimers();
    }
  });
});
