import { describe, expect, it, vi } from 'vitest';

import { consumeSSE } from './sse.js';

function makeResponse(chunks) {
  let index = 0;
  const encoder = new TextEncoder();
  return {
    body: {
      getReader() {
        return {
          async read() {
            if (index >= chunks.length) {
              return { done: true, value: undefined };
            }
            const value = encoder.encode(chunks[index]);
            index += 1;
            return { done: false, value };
          },
          cancel: vi.fn(),
        };
      },
    },
  };
}

describe('consumeSSE', () => {
  it('парсить data: рядки', async () => {
    const received = [];
    const response = makeResponse([
      'data: {"message":{"content":"Hi"}}\n\n',
      'data: {"done":true}\n\n',
    ]);
    await consumeSSE(response, (chunk) => received.push(chunk));
    expect(received).toHaveLength(2);
    expect(received[0].message.content).toBe('Hi');
  });

  it('ігнорує биті JSON', async () => {
    const received = [];
    const response = makeResponse(['data: {not-json}\n\n', 'data: {"ok":1}\n\n']);
    await consumeSSE(response, (chunk) => received.push(chunk));
    expect(received).toEqual([{ ok: 1 }]);
  });

  it('обробляє фінальний data: рядок без завершального перенесення рядка', async () => {
    const received = [];
    const response = makeResponse([
      'data: {"message":{"content":"Part 1"}}\n\n',
      'data: {"done":true,"log_id":42}',
    ]);
    await consumeSSE(response, (chunk) => received.push(chunk));
    expect(received).toEqual([
      { message: { content: 'Part 1' } },
      { done: true, log_id: 42 },
    ]);
  });

  it('не створює unhandled rejection якщо reader.cancel() відхиляється при abort', async () => {
    const cancelError = new Error('Stream already errored');
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const controller = new AbortController();
    const response = {
      body: {
        getReader() {
          return {
            read: vi.fn().mockImplementation(
              () => new Promise((_, reject) => {
                controller.signal.addEventListener('abort', () => {
                  reject(new DOMException('Aborted', 'AbortError'));
                }, { once: true });
              }),
            ),
            cancel: vi.fn().mockRejectedValue(cancelError),
          };
        },
      },
    };

    const promise = consumeSSE(response, () => {}, { signal: controller.signal });
    controller.abort();

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => {
      expect(debugSpy).toHaveBeenCalledWith('Reader cancel error:', cancelError);
    });
    debugSpy.mockRestore();
  });

  it('кидає AbortError якщо reader.read() повертає done: true після abort', async () => {
    const controller = new AbortController();
    let resolveRead;
    const response = {
      body: {
        getReader() {
          return {
            read: vi.fn().mockImplementation(
              () => new Promise((resolve) => {
                resolveRead = resolve;
              }),
            ),
            cancel: vi.fn().mockImplementation(() => {
              resolveRead?.({ done: true, value: undefined });
              return Promise.resolve();
            }),
          };
        },
      },
    };

    const promise = consumeSSE(response, () => {}, { signal: controller.signal });
    controller.abort();

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('підтримує data: без пробілу, CRLF та ігнорує data: null', async () => {
    const received = [];
    const response = makeResponse([
      'data:{"message":{"content":"Hi"}}\r\n\r\n',
      'data: null\r\n\r\n',
      'data:{"done":true}\r\n',
    ]);
    await consumeSSE(response, (chunk) => received.push(chunk));
    expect(received).toEqual([
      { message: { content: 'Hi' } },
      { done: true },
    ]);
  });

  it('не ковтає помилку колбека onChunk як помилку парсингу JSON', async () => {
    const response = makeResponse(['data: {"ok":1}\n\n']);
    await expect(
      consumeSSE(response, () => {
        throw new Error('Callback boom');
      }),
    ).rejects.toThrow('Callback boom');
  });

  it('перериває потік по inactivityTimeoutMs при завислому reader.read()', async () => {
    vi.useFakeTimers();
    const cancelSpy = vi.fn().mockResolvedValue(undefined);
    const response = {
      body: {
        getReader: () => ({
          read: () => new Promise(() => {}),
          cancel: cancelSpy,
        }),
      },
    };

    try {
      const promise = consumeSSE(response, () => {}, { inactivityTimeoutMs: 500 });
      const assertion = expect(promise).rejects.toThrow('Час очікування відповіді вичерпано');
      await vi.advanceTimersByTimeAsync(500);
      await assertion;
      expect(cancelSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('негайно відхиляє потік із AbortError при перериванні signal під час очікування', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const cancelSpy = vi.fn().mockResolvedValue(undefined);
    const response = {
      body: {
        getReader: () => ({
          read: () => new Promise(() => {}),
          cancel: cancelSpy,
        }),
      },
    };

    try {
      const promise = consumeSSE(response, () => {}, {
        signal: controller.signal,
        inactivityTimeoutMs: 5000,
      });
      const assertion = expect(promise).rejects.toMatchObject({ name: 'AbortError' });
      controller.abort();
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});
