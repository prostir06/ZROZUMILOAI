// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChatStream } from './useChatStream';

describe('useChatStream', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('initializes with default streaming and loading states', () => {
    const { result } = renderHook(() => useChatStream());

    expect(result.current.streaming).toBe(false);
    expect(result.current.loading).toBe(false);
    expect(typeof result.current.startStream).toBe('function');
    expect(typeof result.current.abortStream).toBe('function');
  });

  it('transitions loading/streaming states, batches chunks via rAF, and calls onDone', async () => {
    let rafCallback = null;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallback = cb;
      return 1;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    const { result } = renderHook(() => useChatStream());
    const onChunk = vi.fn();
    const onDone = vi.fn();

    let resolveStream;
    const streamPromise = new Promise((resolve) => {
      resolveStream = resolve;
    });

    let activePromise;
    await act(async () => {
      activePromise = result.current.startStream({
        apiCall: async (_signal, handleChunk) => {
          handleChunk({ message: { content: 'Hello ' } });
          handleChunk({ message: { content: 'World!' } });
          await streamPromise;
        },
        onChunk,
        onDone,
      });
    });

    expect(result.current.streaming).toBe(true);
    expect(result.current.loading).toBe(true);
    expect(onChunk).not.toHaveBeenCalled();
    expect(typeof rafCallback).toBe('function');

    act(() => {
      rafCallback();
    });
    expect(onChunk).toHaveBeenCalledTimes(1);
    expect(onChunk).toHaveBeenCalledWith('Hello World!');

    await act(async () => {
      resolveStream();
      await activePromise;
    });

    expect(result.current.streaming).toBe(false);
    expect(result.current.loading).toBe(false);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('forwards sources and metadata callbacks', async () => {
    const { result } = renderHook(() => useChatStream());
    const onSources = vi.fn();
    const onMeta = vi.fn();

    const mockSources = [{ document_name: 'test.pdf', score: 0.9 }];
    const mockMeta = { log_id: 123, needs_handoff: false };

    await act(async () => {
      await result.current.startStream({
        apiCall: async (_signal, handleChunk) => {
          handleChunk({ sources: mockSources });
          handleChunk(mockMeta);
        },
        onSources,
        onMeta,
      });
    });

    expect(onSources).toHaveBeenCalledWith(mockSources);
    expect(onMeta).toHaveBeenCalledWith(mockMeta);
  });

  it('handles errors from apiCall and chunk.error via onError', async () => {
    const { result } = renderHook(() => useChatStream());
    const onError = vi.fn();
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await act(async () => {
      await result.current.startStream({
        apiCall: async () => {
          throw new Error('Network failure');
        },
        onError,
      });
    });

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Network failure' }));

    onError.mockClear();
    await act(async () => {
      await result.current.startStream({
        apiCall: async (_signal, handleChunk) => {
          handleChunk({ error: 'Stream chunk failure' });
        },
        onError,
      });
    });

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Stream chunk failure' }));
    consoleSpy.mockRestore();
  });

  it('handles abort error gracefully without calling onError and aborts on unmount', async () => {
    const { result, unmount } = renderHook(() => useChatStream());
    const onError = vi.fn();
    const onDone = vi.fn();

    await act(async () => {
      await result.current.startStream({
        apiCall: async () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          throw err;
        },
        onError,
        onDone,
      });
    });

    expect(onError).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);

    let capturedSignal = null;
    act(() => {
      result.current.startStream({
        apiCall: async (signal) => {
          capturedSignal = signal;
          await new Promise(() => {});
        },
      });
    });

    expect(capturedSignal).not.toBeNull();
    expect(capturedSignal.aborted).toBe(false);

    unmount();
    expect(capturedSignal.aborted).toBe(true);
  });

  it('abortStream flushes buffered chunks, aborts signal, and resets streaming state', async () => {
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    const cafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const { result } = renderHook(() => useChatStream());
    const onChunk = vi.fn();
    let capturedSignal = null;

    act(() => {
      result.current.startStream({
        apiCall: async (signal, handleChunk) => {
          capturedSignal = signal;
          handleChunk({ message: { content: 'Buffered' } });
          await new Promise(() => {});
        },
        onChunk,
      });
    });

    expect(result.current.streaming).toBe(true);
    expect(onChunk).not.toHaveBeenCalled();

    act(() => {
      result.current.abortStream();
    });

    expect(capturedSignal.aborted).toBe(true);
    expect(onChunk).toHaveBeenCalledWith('Buffered');
    expect(result.current.streaming).toBe(false);

    rafSpy.mockRestore();
    cafSpy.mockRestore();
  });
});
