// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import WorkspacesPage from './WorkspacesPage';

const INITIAL_WORKSPACE = {
  id: 1,
  name: 'Фінансова грамотність',
  temperature: 0.5,
  users: [{ id: 10, username: 'teacher1' }],
  model_names: ['llama3.2:latest'],
  telegram_bots: [{ id: 5, name: 'Фін-бот', bot_username: 'fin_bot' }],
  updated_at: '2026-11-20T12:00:00Z',
};

describe('WorkspacesPage RTL interactions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(api, 'getUsers').mockResolvedValue([{ id: 10, username: 'teacher1' }]);
    vi.spyOn(api, 'getModels').mockResolvedValue({
      models: [{ name: 'llama3.2:latest', provider: 'ollama' }],
    });
    vi.spyOn(api, 'getTelegramBots').mockResolvedValue([
      { id: 5, name: 'Фін-бот', bot_username: 'fin_bot' },
    ]);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('loads workspaces table, creates a new workspace, and deletes an existing one', async () => {
    const createdWorkspace = {
      id: 2,
      name: 'Курс аналітики',
      temperature: 0.7,
      users: [],
      model_names: ['llama3.2:latest'],
      telegram_bots: [],
      updated_at: '2026-11-21T10:00:00Z',
    };

    const getWorkspacesSpy = vi.spyOn(api, 'getWorkspaces')
      .mockResolvedValueOnce([INITIAL_WORKSPACE])
      .mockResolvedValueOnce([INITIAL_WORKSPACE, createdWorkspace])
      .mockResolvedValueOnce([createdWorkspace]);
    const createSpy = vi.spyOn(api, 'createWorkspace').mockResolvedValue(createdWorkspace);
    const deleteSpy = vi.spyOn(api, 'deleteWorkspace').mockResolvedValue(true);
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<WorkspacesPage />);

    expect(await screen.findByText('Фінансова грамотність')).toBeInTheDocument();
    expect(screen.getByText('teacher1')).toBeInTheDocument();
    expect(screen.getByText('Фін-бот (@fin_bot)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Створити workspace' }));
    expect(screen.getByText('Новий workspace')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Назва'), { target: { value: 'Курс аналітики' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Створити' }).closest('form'));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Курс аналітики' }),
      );
      expect(screen.getByText('Курс аналітики')).toBeInTheDocument();
    });

    const deleteButtons = screen.getAllByRole('button', { name: 'Видалити' });
    fireEvent.click(deleteButtons[0]);

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith(1);
      expect(getWorkspacesSpy).toHaveBeenCalledTimes(3);
      expect(screen.queryByText('Фінансова грамотність')).not.toBeInTheDocument();
    });
  });

  it('displays error alert when initial workspaces load fails', async () => {
    vi.spyOn(api, 'getWorkspaces').mockRejectedValue(new Error('Network down'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<WorkspacesPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Не вдалося завантажити дані');
    });
    expect(consoleSpy).toHaveBeenCalled();
  });
});
