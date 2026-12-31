// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import * as authContext from '../context/AuthContext';
import { NotificationProvider } from '../context/NotificationContext';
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

    render(
      <NotificationProvider>
        <WorkspacesPage />
      </NotificationProvider>,
    );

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
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Видалити' }));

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

  it('hides admin-only actions, columns, and admin API calls in curator mode', async () => {
    vi.spyOn(authContext, 'useOptionalAuth').mockReturnValue({ isAdmin: false });
    const getUsersSpy = vi.spyOn(api, 'getUsers');
    const getModelsSpy = vi.spyOn(api, 'getModels');
    const getBotsSpy = vi.spyOn(api, 'getTelegramBots');
    const getTokensSpy = vi.spyOn(api, 'getWidgetTokens');
    const getDocsSpy = vi.spyOn(api, 'getWorkspaceDocuments').mockResolvedValue([]);
    const getStatsSpy = vi.spyOn(api, 'getWorkspaceRagStats').mockResolvedValue({
      documents_total: 0,
      documents_ready: 0,
      documents_processing: 0,
      documents_failed: 0,
      chunks_total: 0,
    });
    vi.spyOn(api, 'getWorkspaceAnalytics').mockResolvedValue({
      total_queries: 0,
      unique_users: 0,
      channels: { web: 0, telegram: 0, widget: 0 },
      handoff_count: 0,
      handoff_rate: 0,
      feedback_up: 0,
      feedback_down: 0,
      csat_score: 0,
      knowledge_gaps: [],
      timeline: [],
    });
    vi.spyOn(api, 'getWorkspaces').mockResolvedValue([INITIAL_WORKSPACE]);
    const updateSpy = vi.spyOn(api, 'updateWorkspace').mockResolvedValue(INITIAL_WORKSPACE);

    render(<WorkspacesPage />);

    expect(await screen.findByText('Фінансова грамотність')).toBeInTheDocument();
    expect(getUsersSpy).not.toHaveBeenCalled();
    expect(getModelsSpy).not.toHaveBeenCalled();
    expect(getBotsSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Створити workspace' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Видалити' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Користувачі' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Куратори' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Телеграм-боти' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Редагувати' }));

    expect(getTokensSpy).not.toHaveBeenCalled();
    expect(getDocsSpy).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Назва')).toBeDisabled();
    expect(screen.queryByText('Куратори (викладачі)')).not.toBeInTheDocument();
    expect(screen.queryByText('Телеграм-боти')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Віджет' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Документи (RAG)' }));
    await waitFor(() => {
      expect(getDocsSpy).toHaveBeenCalledWith(1);
      expect(getStatsSpy).toHaveBeenCalledWith(1);
    });
    expect(screen.getByText('Документи (RAG)', { selector: 'h4' })).toBeInTheDocument();
    expect(screen.getByLabelText('Завантажити файл')).toHaveAttribute(
      'accept',
      '.txt,.md,.markdown,.pdf,.docx,.html,.htm',
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Аналітика' }));
    expect(await screen.findByText('Аналітика та прогалини знань')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Основні' }));
    fireEvent.change(screen.getByLabelText('Системний промпт'), { target: { value: 'Оновлений промпт' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Зберегти' }).closest('form'));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(1, {
        system_prompt: 'Оновлений промпт',
        temperature: 0.5,
        embed_greeting: '',
        embed_faq_questions: [],
      });
    });
  });

  it('preserves input focus while typing in WorkspaceModal and closes on Escape', async () => {
    vi.spyOn(authContext, 'useAuth').mockReturnValue({
      user: { username: 'admin', is_staff: true },
    });
    vi.spyOn(api, 'getWorkspaces').mockResolvedValue([INITIAL_WORKSPACE]);
    vi.spyOn(api, 'getUsers').mockResolvedValue([]);
    vi.spyOn(api, 'getModels').mockResolvedValue({ models: [] });
    vi.spyOn(api, 'getTelegramBots').mockResolvedValue([]);
    vi.spyOn(api, 'getWidgetTokens').mockResolvedValue([]);
    vi.spyOn(api, 'getWorkspaceDocuments').mockResolvedValue([]);
    vi.spyOn(api, 'getWorkspaceRagStats').mockResolvedValue({});
    vi.spyOn(api, 'getWorkspaceAnalytics').mockResolvedValue({
      total_queries: 0,
      avg_response_time_ms: 0,
      thumbs_up: 0,
      thumbs_down: 0,
      knowledge_gaps: [],
      timeline: [],
    });

    render(
      <NotificationProvider>
        <WorkspacesPage />
      </NotificationProvider>,
    );
    expect(await screen.findByText('Фінансова грамотність')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Редагувати' }));
    const nameInput = screen.getByLabelText('Назва');
    nameInput.focus();
    expect(document.activeElement).toBe(nameInput);

    fireEvent.change(nameInput, { target: { value: 'Нова назва' } });
    expect(document.activeElement).toBe(nameInput);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByLabelText('Назва')).not.toBeInTheDocument();
  });
});
