// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as authContext from '../context/AuthContext';
import * as workspaceContext from '../context/WorkspaceContext';
import ChatHomePage from './ChatHomePage';

vi.mock('./ChatPage', () => ({
  default: () => <div data-testid="mock-chat-page">Admin ChatPage</div>,
}));

describe('ChatHomePage', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders ChatPage for admin users', async () => {
    vi.spyOn(authContext, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(workspaceContext, 'useWorkspaces').mockReturnValue({ workspaces: [], loading: false });

    render(
      <MemoryRouter>
        <ChatHomePage />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('mock-chat-page')).toBeInTheDocument();
  });

  it('renders loading spinner while workspaces are loading for non-admin', () => {
    vi.spyOn(authContext, 'useAuth').mockReturnValue({ isAdmin: false });
    vi.spyOn(workspaceContext, 'useWorkspaces').mockReturnValue({ workspaces: [], loading: true });

    render(
      <MemoryRouter>
        <ChatHomePage />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('Завантаження')).toBeInTheDocument();
  });

  it('renders NoWorkspacePage when non-admin has no workspaces', () => {
    vi.spyOn(authContext, 'useAuth').mockReturnValue({ isAdmin: false });
    vi.spyOn(workspaceContext, 'useWorkspaces').mockReturnValue({ workspaces: [], loading: false });

    render(
      <MemoryRouter>
        <ChatHomePage />
      </MemoryRouter>,
    );

    expect(screen.getByText('Немає доступних workspace')).toBeInTheDocument();
  });

  it('redirects non-admin to first workspace when available', () => {
    vi.spyOn(authContext, 'useAuth').mockReturnValue({ isAdmin: false });
    vi.spyOn(workspaceContext, 'useWorkspaces').mockReturnValue({
      workspaces: [{ id: 7, name: 'WS 7' }],
      loading: false,
    });

    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<ChatHomePage />} />
          <Route path="/workspace/:workspaceId" element={<div>Workspace 7 Route</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Workspace 7 Route')).toBeInTheDocument();
  });
});
