// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import {
  HANDOFF_POLL_INTERVAL_MS,
  HandoffProvider,
  formatHandoffBadgeCount,
  useHandoff,
  useOptionalHandoff,
} from './HandoffContext';

const mockUseAuth = vi.fn();

vi.mock('./AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

function HandoffConsumer() {
  const { unresolvedCount, refreshHandoffCount } = useHandoff();
  return (
    <div>
      <span data-testid="handoff-count">{unresolvedCount}</span>
      <button type="button" onClick={refreshHandoffCount}>
        Refresh
      </button>
    </div>
  );
}

function OptionalHandoffConsumer() {
  const { unresolvedCount, refreshHandoffCount } = useOptionalHandoff();
  return (
    <div>
      <span data-testid="optional-count">{unresolvedCount}</span>
      <button type="button" onClick={refreshHandoffCount}>
        Optional Refresh
      </button>
    </div>
  );
}

function setDocumentHidden(hidden) {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });
}

describe('HandoffContext', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setDocumentHidden(false);
    vi.spyOn(api, 'getUnresolvedHandoffCount').mockResolvedValue({ count: 0 });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    mockUseAuth.mockReset();
  });

  it('formats badge counts up to 99 and caps higher values at 99+', () => {
    expect(formatHandoffBadgeCount(0)).toBe('0');
    expect(formatHandoffBadgeCount(7)).toBe('7');
    expect(formatHandoffBadgeCount(99)).toBe('99');
    expect(formatHandoffBadgeCount(100)).toBe('99+');
    expect(formatHandoffBadgeCount(250)).toBe('99+');
  });

  it('fetches unresolved count for admin and curator, and skips API calls for student', async () => {
    api.getUnresolvedHandoffCount.mockResolvedValueOnce({ count: 4 });
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      isAdmin: true,
      isCurator: false,
      canManageWorkspaces: true,
    });

    render(
      <HandoffProvider>
        <HandoffConsumer />
      </HandoffProvider>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(api.getUnresolvedHandoffCount).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('handoff-count')).toHaveTextContent('4');

    cleanup();
    api.getUnresolvedHandoffCount.mockClear();
    api.getUnresolvedHandoffCount.mockResolvedValueOnce({ count: 2 });
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      isAdmin: false,
      isCurator: true,
      canManageWorkspaces: true,
    });

    render(
      <HandoffProvider>
        <HandoffConsumer />
      </HandoffProvider>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(api.getUnresolvedHandoffCount).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('handoff-count')).toHaveTextContent('2');

    cleanup();
    api.getUnresolvedHandoffCount.mockClear();
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      isAdmin: false,
      isCurator: false,
      canManageWorkspaces: false,
    });

    render(
      <HandoffProvider>
        <HandoffConsumer />
      </HandoffProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(HANDOFF_POLL_INTERVAL_MS * 2);
    });

    expect(api.getUnresolvedHandoffCount).not.toHaveBeenCalled();
    expect(screen.getByTestId('handoff-count')).toHaveTextContent('0');
  });

  it('polls every 30s when visible, skips ticks when hidden, and refreshes on visibilitychange', async () => {
    api.getUnresolvedHandoffCount
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 3 })
      .mockResolvedValueOnce({ count: 6 });

    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      isAdmin: false,
      isCurator: true,
      canManageWorkspaces: true,
    });

    render(
      <HandoffProvider>
        <HandoffConsumer />
      </HandoffProvider>,
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getUnresolvedHandoffCount).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('handoff-count')).toHaveTextContent('1');

    // Visible tick after 30s -> triggers poll
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HANDOFF_POLL_INTERVAL_MS);
    });
    expect(api.getUnresolvedHandoffCount).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('handoff-count')).toHaveTextContent('3');

    // Tab becomes hidden -> ticks are skipped
    setDocumentHidden(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HANDOFF_POLL_INTERVAL_MS * 2);
    });
    expect(api.getUnresolvedHandoffCount).toHaveBeenCalledTimes(2);

    // Tab becomes visible again -> immediate refresh
    setDocumentHidden(false);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(api.getUnresolvedHandoffCount).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('handoff-count')).toHaveTextContent('6');
  });

  it('logs console.warn on API failure without throwing or resetting existing count', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    api.getUnresolvedHandoffCount
      .mockResolvedValueOnce({ count: 5 })
      .mockRejectedValueOnce(new Error('Network down'));

    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      isAdmin: true,
      isCurator: false,
      canManageWorkspaces: true,
    });

    render(
      <HandoffProvider>
        <HandoffConsumer />
      </HandoffProvider>,
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId('handoff-count')).toHaveTextContent('5');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(HANDOFF_POLL_INTERVAL_MS);
    });

    expect(warnSpy).toHaveBeenCalled();
    expect(screen.getByTestId('handoff-count')).toHaveTextContent('5');
  });

  it('provides safe fallback from useOptionalHandoff outside HandoffProvider', async () => {
    render(<OptionalHandoffConsumer />);
    expect(screen.getByTestId('optional-count')).toHaveTextContent('0');
  });
});
