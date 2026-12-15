// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import * as AuthContextModule from './AuthContext';
import { ChatProvider, useChats } from './ChatContext';

function TestConsumer({ onReady }) {
  const ctx = useChats();
  onReady(ctx);
  return (
    <ul>
      {ctx.chats.map((chat) => (
        <li key={chat.id}>{chat.title}</li>
      ))}
    </ul>
  );
}

describe('ChatContext renameChat and deleteChat', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAuthenticated: true });
    vi.spyOn(api, 'getChats').mockResolvedValue([
      { id: 1, title: 'Перший чат', workspace: 10, updated_at: '2026-11-26T10:00:00Z' },
      { id: 2, title: 'Другий чат', workspace: null, updated_at: '2026-11-26T09:00:00Z' },
    ]);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renames chat via api.updateChat and updates local state', async () => {
    const updateSpy = vi.spyOn(api, 'updateChat').mockResolvedValue({
      id: 1,
      title: 'Оновлена назва',
      updated_at: '2026-11-26T10:05:00Z',
    });

    let latestCtx;
    render(
      <ChatProvider>
        <TestConsumer onReady={(ctx) => { latestCtx = ctx; }} />
      </ChatProvider>,
    );

    expect(await screen.findByText('Перший чат')).toBeInTheDocument();

    await act(async () => {
      await latestCtx.renameChat(1, '  Оновлена назва  ');
    });

    expect(updateSpy).toHaveBeenCalledWith(1, { title: 'Оновлена назва' });
    await waitFor(() => {
      expect(screen.getByText('Оновлена назва')).toBeInTheDocument();
      expect(screen.queryByText('Перший чат')).not.toBeInTheDocument();
    });
  });

  it('rejects empty title on rename without calling API', async () => {
    const updateSpy = vi.spyOn(api, 'updateChat');
    let latestCtx;
    render(
      <ChatProvider>
        <TestConsumer onReady={(ctx) => { latestCtx = ctx; }} />
      </ChatProvider>,
    );

    expect(await screen.findByText('Перший чат')).toBeInTheDocument();

    await expect(latestCtx.renameChat(1, '   ')).rejects.toThrow(
      'Назва чату не може бути порожньою',
    );
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('deletes chat via api.deleteChat and removes it from local state', async () => {
    const deleteSpy = vi.spyOn(api, 'deleteChat').mockResolvedValue(true);
    let latestCtx;
    render(
      <ChatProvider>
        <TestConsumer onReady={(ctx) => { latestCtx = ctx; }} />
      </ChatProvider>,
    );

    expect(await screen.findByText('Другий чат')).toBeInTheDocument();

    await act(async () => {
      await latestCtx.deleteChat(2);
    });

    expect(deleteSpy).toHaveBeenCalledWith(2);
    await waitFor(() => {
      expect(screen.queryByText('Другий чат')).not.toBeInTheDocument();
      expect(screen.getByText('Перший чат')).toBeInTheDocument();
    });
  });

  it('truncates rename title to 200 characters and returns updated chat', async () => {
    const longTitle = 'а'.repeat(230);
    const expectedTitle = 'а'.repeat(200);
    const updateSpy = vi.spyOn(api, 'updateChat').mockResolvedValue({
      id: 1,
      title: expectedTitle,
      updated_at: '2026-11-26T10:10:00Z',
    });

    let latestCtx;
    render(
      <ChatProvider>
        <TestConsumer onReady={(ctx) => { latestCtx = ctx; }} />
      </ChatProvider>,
    );

    expect(await screen.findByText('Перший чат')).toBeInTheDocument();

    let result;
    await act(async () => {
      result = await latestCtx.renameChat(1, `  ${longTitle}  `);
    });

    expect(updateSpy).toHaveBeenCalledWith(1, { title: expectedTitle });
    expect(result).toEqual({
      id: 1,
      title: expectedTitle,
      updated_at: '2026-11-26T10:10:00Z',
    });
    expect(screen.getByText(expectedTitle)).toBeInTheDocument();
  });

  it('propagates API error on deleteChat without removing chat from state', async () => {
    vi.spyOn(api, 'deleteChat').mockRejectedValue(new Error('Не вдалося видалити чат'));
    let latestCtx;
    render(
      <ChatProvider>
        <TestConsumer onReady={(ctx) => { latestCtx = ctx; }} />
      </ChatProvider>,
    );

    expect(await screen.findByText('Другий чат')).toBeInTheDocument();

    await expect(latestCtx.deleteChat(2)).rejects.toThrow('Не вдалося видалити чат');
    expect(screen.getByText('Другий чат')).toBeInTheDocument();
    expect(screen.getByText('Перший чат')).toBeInTheDocument();
  });

  it('toggles pin via api.updateChat and reorders chats with pinned first', async () => {
    const updateSpy = vi.spyOn(api, 'updateChat')
      .mockResolvedValueOnce({
        id: 2,
        is_pinned: true,
        updated_at: '2026-11-26T09:00:00Z',
      })
      .mockResolvedValueOnce({
        id: 2,
        is_pinned: false,
        updated_at: '2026-11-26T09:00:00Z',
      });

    let latestCtx;
    render(
      <ChatProvider>
        <TestConsumer onReady={(ctx) => { latestCtx = ctx; }} />
      </ChatProvider>,
    );

    expect(await screen.findByText('Другий чат')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Перший чат',
      'Другий чат',
    ]);

    await act(async () => {
      await latestCtx.togglePinChat(2, true);
    });

    expect(updateSpy).toHaveBeenNthCalledWith(1, 2, { is_pinned: true });
    await waitFor(() => {
      expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
        'Другий чат',
        'Перший чат',
      ]);
    });

    await act(async () => {
      await latestCtx.togglePinChat(2, false);
    });

    expect(updateSpy).toHaveBeenNthCalledWith(2, 2, { is_pinned: false });
    await waitFor(() => {
      expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
        'Перший чат',
        'Другий чат',
      ]);
    });
  });
});
