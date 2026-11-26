// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as AuthContextModule from '../context/AuthContext';
import * as ChatContextModule from '../context/ChatContext';
import * as TourContextModule from '../context/TourContext';
import * as WorkspaceContextModule from '../context/WorkspaceContext';
import Layout from './Layout';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

const SAMPLE_WORKSPACES = [
  { id: 1, name: 'Фізика 101', model_names: ['gemma3:latest'] },
  { id: 2, name: 'Алгебра', model_names: ['llama3.2:latest'] },
];

const SAMPLE_CHATS = [
  { id: 10, title: 'Закони Ньютона', workspace: 1, updated_at: '2026-11-26T10:00:00Z' },
  { id: 11, title: 'Похідні функцій', workspace: 2, updated_at: '2026-11-26T09:00:00Z' },
  { id: 12, title: 'Загальний чат', workspace: null, updated_at: '2026-11-26T08:00:00Z' },
];

describe('Layout sidebar search and chat management', () => {
  let renameChatMock;
  let deleteChatMock;

  beforeEach(() => {
    vi.restoreAllMocks();
    renameChatMock = vi.fn().mockResolvedValue({});
    deleteChatMock = vi.fn().mockResolvedValue(true);

    vi.spyOn(TourContextModule, 'useTour').mockReturnValue({ startTour: vi.fn() });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: SAMPLE_WORKSPACES,
      loading: false,
    });
    vi.spyOn(ChatContextModule, 'useChats').mockReturnValue({
      chats: SAMPLE_CHATS,
      loading: false,
      renameChat: renameChatMock,
      deleteChat: deleteChatMock,
    });
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: { username: 'admin1', is_staff: true, is_curator: false },
      isAdmin: true,
      canManageWorkspaces: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function renderLayout(initialEntry = '/chat/10') {
    return render(
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route index element={<LocationProbe />} />
            <Route path="workspace/:workspaceId" element={<LocationProbe />} />
            <Route path="chat/:chatId" element={<LocationProbe />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
  }

  it('filters chats by search input, clears on button/Escape, and shows empty state', () => {
    renderLayout('/');

    const search = screen.getByRole('searchbox', { name: 'Пошук чатів' });
    fireEvent.change(search, { target: { value: 'Ньютона' } });

    expect(screen.getByRole('link', { name: /Закони Ньютона/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Похідні функцій/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Алгебра$/i })).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'Неіснуючий запит' } });
    expect(screen.getByText('Нічого не знайдено')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Очистити пошук' }));
    expect(search).toHaveValue('');
    expect(screen.getByRole('link', { name: /Похідні функцій/i })).toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'Загальний' } });
    expect(screen.queryByRole('link', { name: /Закони Ньютона/i })).not.toBeInTheDocument();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toHaveValue('');
    expect(screen.getByRole('link', { name: /Закони Ньютона/i })).toBeInTheDocument();
  });

  it('triggers renameChat from sidebar item', async () => {
    renderLayout('/chat/10');

    const renameButtons = screen.getAllByRole('button', { name: 'Перейменувати чат' });
    fireEvent.click(renameButtons[0]);

    const input = screen.getByRole('textbox', { name: 'Нова назва чату' });
    fireEvent.change(input, { target: { value: 'Нова тема з фізики' } });
    fireEvent.submit(input.closest('form'));

    await waitFor(() => {
      expect(renameChatMock).toHaveBeenCalledWith(10, 'Нова тема з фізики');
    });
  });

  it('redirects to workspace when active workspace chat is deleted, and stays when non-active chat is deleted', async () => {
    let currentChats = [...SAMPLE_CHATS];
    let triggerRender = () => {};
    vi.spyOn(ChatContextModule, 'useChats').mockImplementation(() => ({
      chats: currentChats,
      loading: false,
      renameChat: renameChatMock,
      deleteChat: async (id) => {
        await deleteChatMock(id);
        currentChats = currentChats.filter((chat) => chat.id !== id);
        triggerRender((tick) => tick + 1);
        return true;
      },
    }));

    function StatefulHost() {
      const [, setTick] = useState(0);
      triggerRender = setTick;
      return (
        <MemoryRouter initialEntries={['/chat/10']}>
          <Routes>
            <Route path="/" element={<Layout />}>
              <Route index element={<LocationProbe />} />
              <Route path="workspace/:workspaceId" element={<LocationProbe />} />
              <Route path="chat/:chatId" element={<LocationProbe />} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
    }

    render(<StatefulHost />);
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/chat/10');

    // Видаляємо НЕактивний чат (індекс 1 -> id 11)
    let deleteButtons = screen.getAllByRole('button', { name: 'Видалити чат' });
    fireEvent.click(deleteButtons[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити видалення' }));

    await waitFor(() => {
      expect(deleteChatMock).toHaveBeenCalledWith(11);
      expect(screen.queryByRole('link', { name: /Похідні функцій/i })).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/chat/10');

    // Видаляємо АКТИВНИЙ чат (індекс 0 -> id 10, workspace 1)
    deleteButtons = screen.getAllByRole('button', { name: 'Видалити чат' });
    fireEvent.click(deleteButtons[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити видалення' }));

    await waitFor(() => {
      expect(deleteChatMock).toHaveBeenCalledWith(10);
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/workspace/1');
    });
  });

  it('redirects to "/" when active orphan chat is deleted', async () => {
    renderLayout('/chat/12');
    const deleteButtons = screen.getAllByRole('button', { name: 'Видалити чат' });
    fireEvent.click(deleteButtons[2]);
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити видалення' }));

    await waitFor(() => {
      expect(deleteChatMock).toHaveBeenCalledWith(12);
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/');
    });
  });

  it('supports sidebar search and nested chat delete redirect for non-admin users', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: { username: 'student1', is_staff: false, is_curator: false },
      isAdmin: false,
      canManageWorkspaces: false,
    });

    renderLayout('/chat/10');

    expect(screen.queryByRole('link', { name: /Загальний чат/i })).not.toBeInTheDocument();

    const search = screen.getByRole('searchbox', { name: 'Пошук чатів' });
    fireEvent.change(search, { target: { value: 'Алгебра' } });

    expect(screen.getByRole('link', { name: /Похідні функцій/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Закони Ньютона/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Фізика 101/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Очистити пошук' }));
    expect(screen.getByRole('link', { name: /Закони Ньютона/i })).toBeInTheDocument();

    const deleteButtons = screen.getAllByRole('button', { name: 'Видалити чат' });
    expect(deleteButtons).toHaveLength(2);
    fireEvent.click(deleteButtons[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити видалення' }));

    await waitFor(() => {
      expect(deleteChatMock).toHaveBeenCalledWith(10);
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/workspace/1');
    });
  });

  it('clears search filter and restores workspaces when the last matching chat is deleted', async () => {
    function SingleChatHost() {
      const [chats, setChats] = useState([
        { id: 10, title: 'Закони Ньютона', workspace: 1, updated_at: '2026-11-26T10:00:00Z' },
      ]);
      vi.spyOn(ChatContextModule, 'useChats').mockReturnValue({
        chats,
        loading: false,
        renameChat: renameChatMock,
        deleteChat: async (id) => {
          await deleteChatMock(id);
          setChats((prev) => prev.filter((item) => item.id !== id));
          return true;
        },
      });

      return (
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<Layout />}>
              <Route index element={<LocationProbe />} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
    }

    render(<SingleChatHost />);

    const search = screen.getByRole('searchbox', { name: 'Пошук чатів' });
    fireEvent.change(search, { target: { value: 'Ньютона' } });
    expect(screen.queryByRole('link', { name: /^Алгебра$/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Видалити чат' }));
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити видалення' }));

    await waitFor(() => {
      expect(deleteChatMock).toHaveBeenCalledWith(10);
      expect(screen.queryByText('Нічого не знайдено')).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: /^Фізика 101$/i })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /^Алгебра$/i })).toBeInTheDocument();
    });
  });
});
