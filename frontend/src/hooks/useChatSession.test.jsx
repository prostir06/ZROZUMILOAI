// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import { useChatSession } from './useChatSession';

function makeBaseProps(overrides = {}) {
  return {
    chatId: '42',
    routeWorkspaceId: '',
    chats: [{ id: 42, title: 'Initial Sidebar Title' }],
    messages: [],
    title: 'Новий чат',
    selectedModel: 'llama3',
    selectedWorkspaceId: '',
    streaming: false,
    setMessages: vi.fn(),
    setTitle: vi.fn(),
    setSelectedModel: vi.fn(),
    setSelectedWorkspaceId: vi.fn(),
    manualNoWorkspaceRef: { current: false },
    streamSessionRef: { current: 0 },
    abortStream: vi.fn(),
    navigate: vi.fn(),
    ...overrides,
  };
}

describe('useChatSession', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('redirects to "/" when api.getChat fails (e.g. 404)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(api, 'getChat').mockRejectedValue(new Error('Not found'));
    const navigate = vi.fn();

    renderHook(() => useChatSession(makeBaseProps({ navigate })));

    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith('/', { replace: true });
    });
  });

  it('applies sidebar rename that arrived while getChat was still in flight', async () => {
    let resolveGetChat;
    vi.spyOn(api, 'getChat').mockImplementation(
      () => new Promise((resolve) => {
        resolveGetChat = resolve;
      }),
    );

    const setTitle = vi.fn();
    const initialProps = makeBaseProps({ setTitle });
    const { rerender } = renderHook((props) => useChatSession(props), {
      initialProps,
    });

    // Rename arrives in sidebar while getChat is still pending
    rerender(
      makeBaseProps({
        setTitle,
        chats: [{ id: 42, title: 'Renamed In Sidebar' }],
      }),
    );

    await act(async () => {
      resolveGetChat({
        id: 42,
        title: 'Old Server Title',
        model: 'llama3',
        workspace: null,
        messages: [{ role: 'user', content: 'Hi' }],
      });
    });

    await waitFor(() => {
      expect(setTitle).toHaveBeenCalledWith('Renamed In Sidebar');
    });
  });

  it('handles debounced autosave errors without throwing unhandled rejections', async () => {
    vi.useFakeTimers();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(api, 'getChat').mockResolvedValue({
      id: 42,
      title: 'Existing Chat',
      model: 'llama3',
      workspace: null,
      messages: [{ role: 'user', content: 'Hi' }],
    });
    const updateSpy = vi.spyOn(api, 'updateChat').mockRejectedValue(new Error('Save failed'));

    const props = makeBaseProps({
      title: 'Existing Chat',
      messages: [{ role: 'user', content: 'Hi' }],
    });
    const { rerender } = renderHook((p) => useChatSession(p), { initialProps: props });

    // Let getChat promise, .finally(), and setTimeout(..., 0) for skipSaveRef settle
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(10);
    });

    rerender({
      ...props,
      messages: [
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'Hello!' },
      ],
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
      await Promise.resolve();
    });

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalled();
  });
});
