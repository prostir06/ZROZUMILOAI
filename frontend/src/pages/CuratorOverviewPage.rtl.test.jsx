// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import * as AuthContextModule from '../context/AuthContext';
import * as HandoffContextModule from '../context/HandoffContext';
import CuratorOverviewPage from './CuratorOverviewPage';

describe('CuratorOverviewPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: { username: 'curator1', first_name: 'Олена' },
    });
    vi.spyOn(HandoffContextModule, 'useOptionalHandoff').mockReturnValue({
      unresolvedCount: 4,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders loading status, then displays assigned courses and handoff count', async () => {
    vi.spyOn(api, 'getWorkspaces').mockResolvedValue([
      { id: 10, name: 'Фінансова грамотність', model_names: ['gemma3'] },
    ]);

    render(
      <MemoryRouter>
        <CuratorOverviewPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('status', { name: 'Завантаження огляду куратора' })).toBeInTheDocument();

    expect(await screen.findByText('Фінансова грамотність')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Чати курсу' })).toHaveAttribute(
      'href',
      '/admin/chats?workspace_id=10',
    );
  });

  it('renders empty state when no workspaces are assigned and shows error alert on failure', async () => {
    vi.spyOn(api, 'getWorkspaces').mockResolvedValueOnce([]);

    render(
      <MemoryRouter>
        <CuratorOverviewPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Вам ще не призначено жодного workspace.')).toBeInTheDocument();
    cleanup();

    vi.spyOn(api, 'getWorkspaces').mockRejectedValueOnce(new Error('API error'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <MemoryRouter>
        <CuratorOverviewPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('API error');
    });
    expect(consoleSpy).toHaveBeenCalled();
  });
});
