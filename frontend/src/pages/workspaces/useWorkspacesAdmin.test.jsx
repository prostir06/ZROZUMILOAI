// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  useWorkspacesAdmin,
  emptyForm,
  parseIndexes,
  formatIndexes,
} from './useWorkspacesAdmin';
import WorkspaceModal from './WorkspaceModal';
import { api } from '../../api/client';

describe('useWorkspacesAdmin helpers', () => {
  it('parses comma-separated indexes correctly', () => {
    expect(parseIndexes('course_info, courseware_content')).toEqual([
      'course_info',
      'courseware_content',
    ]);
    expect(parseIndexes('  alpha , , beta  , gamma ')).toEqual([
      'alpha',
      'beta',
      'gamma',
    ]);
    expect(parseIndexes('')).toEqual([]);
    expect(parseIndexes(null)).toEqual([]);
  });

  it('formats array of indexes into comma-separated string', () => {
    expect(formatIndexes(['idx1', 'idx2'])).toBe('idx1, idx2');
    expect(formatIndexes([])).toBe('');
    expect(formatIndexes(null)).toBe('');
    expect(formatIndexes(undefined)).toBe('');
  });

  it('provides default emptyForm structure', () => {
    expect(emptyForm.name).toBe('');
    expect(emptyForm.system_prompt).toBe('');
    expect(emptyForm.temperature).toBe(0.7);
    expect(emptyForm.user_ids).toEqual([]);
    expect(emptyForm.curator_ids).toEqual([]);
    expect(emptyForm.telegram_bot_ids).toEqual([]);
    expect(emptyForm.model_name).toBe('');
    expect(emptyForm.search_source).toBe('internal');
  });
});

describe('useWorkspacesAdmin hook', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(api, 'getWorkspaces').mockResolvedValue([]);
    vi.spyOn(api, 'getUsers').mockResolvedValue([]);
    vi.spyOn(api, 'getModels').mockResolvedValue({ models: [] });
    vi.spyOn(api, 'getTelegramBots').mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('initializes with expected default state and exposed functions', () => {
    const { result } = renderHook(() => useWorkspacesAdmin());

    expect(result.current).toBeDefined();
    expect(result.current.workspaces).toEqual([]);
    expect(result.current.users).toEqual([]);
    expect(result.current.models).toEqual([]);
    expect(result.current.telegramBots).toEqual([]);
    expect(result.current.providerModels).toEqual([]);
    expect(result.current.loading).toBe(true);
    expect(result.current.formMode).toBeNull();
    expect(result.current.editingId).toBeNull();
    expect(result.current.error).toBe('');
    expect(result.current.form).toEqual(emptyForm);

    expect(typeof result.current.loadData).toBe('function');
    expect(typeof result.current.handleSave).toBe('function');
    expect(typeof result.current.handleDelete).toBe('function');
    expect(typeof result.current.openCreate).toBe('function');
    expect(typeof result.current.openEdit).toBe('function');
    expect(typeof result.current.closeForm).toBe('function');
    expect(typeof result.current.toggleCuratorId).toBe('function');
    expect(typeof result.current.toggleTelegramBotId).toBe('function');
  });

  it('calls API endpoints when loadData is invoked', async () => {
    api.getWorkspaces.mockResolvedValue([{ id: 1, name: 'Workspace 1' }]);
    api.getUsers.mockResolvedValue([{ id: 10, username: 'admin' }]);
    api.getModels.mockResolvedValue({
      models: [{ name: 'llama3:latest', provider: 'ollama' }],
    });
    api.getTelegramBots.mockResolvedValue([
      { id: 101, name: 'Support Bot', bot_username: 'support_bot' },
    ]);

    const { result } = renderHook(() => useWorkspacesAdmin());
    await act(async () => {
      await result.current.loadData();
    });

    expect(api.getWorkspaces).toHaveBeenCalled();
    expect(api.getUsers).toHaveBeenCalled();
    expect(api.getModels).toHaveBeenCalled();
    expect(api.getTelegramBots).toHaveBeenCalled();
    expect(result.current.workspaces).toEqual([{ id: 1, name: 'Workspace 1' }]);
  });

  it('handles delete when user confirms', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(api, 'deleteWorkspace').mockResolvedValue(true);

    const { result } = renderHook(() => useWorkspacesAdmin());
    await act(async () => {
      await result.current.handleDelete(5, 'Test Workspace');
    });

    expect(window.confirm).toHaveBeenCalledWith('Видалити workspace "Test Workspace"?');
    expect(api.deleteWorkspace).toHaveBeenCalledWith(5);
  });

  it('does not delete when user cancels confirmation', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    vi.spyOn(api, 'deleteWorkspace').mockResolvedValue(true);

    const { result } = renderHook(() => useWorkspacesAdmin());
    await act(async () => {
      await result.current.handleDelete(5, 'Test Workspace');
    });

    expect(api.deleteWorkspace).not.toHaveBeenCalled();
  });

  it('populates telegram_bot_ids when openEditForm is called without eager tab fetches', () => {
    const getTokensSpy = vi.spyOn(api, 'getWidgetTokens').mockResolvedValue([]);
    const getDocsSpy = vi.spyOn(api, 'getWorkspaceDocuments').mockResolvedValue([]);

    const { result } = renderHook(() => useWorkspacesAdmin());

    const sampleWorkspace = {
      id: 7,
      name: 'Sales Workspace',
      telegram_bots: [
        { id: 10, name: 'Bot 1' },
        { id: 20, name: 'Bot 2' },
      ],
    };

    act(() => {
      result.current.openEditForm(sampleWorkspace);
    });

    expect(result.current.formMode).toBe('edit');
    expect(result.current.editingId).toBe(7);
    expect(result.current.form.telegram_bot_ids).toEqual([10, 20]);
    expect(getTokensSpy).not.toHaveBeenCalled();
    expect(getDocsSpy).not.toHaveBeenCalled();
  });

  it('toggles telegram bot id in form.telegram_bot_ids via toggleTelegramBotId', () => {
    const { result } = renderHook(() => useWorkspacesAdmin());

    expect(result.current.form.telegram_bot_ids).toEqual([]);

    act(() => {
      result.current.toggleTelegramBotId(10);
    });
    expect(result.current.form.telegram_bot_ids).toEqual([10]);

    act(() => {
      result.current.toggleTelegramBotId(20);
    });
    expect(result.current.form.telegram_bot_ids).toEqual([10, 20]);

    act(() => {
      result.current.toggleTelegramBotId(10);
    });
    expect(result.current.form.telegram_bot_ids).toEqual([20]);
  });

  it('includes telegram_bot_ids in API payload on submit for create and edit', async () => {
    const createSpy = vi.spyOn(api, 'createWorkspace').mockResolvedValue({ id: 1 });
    const updateSpy = vi.spyOn(api, 'updateWorkspace').mockResolvedValue({ id: 2 });

    const { result } = renderHook(() => useWorkspacesAdmin());

    act(() => {
      result.current.openCreateForm();
      result.current.handleNameChange({ target: { value: 'New WS' } });
      result.current.toggleTelegramBotId(42);
      result.current.toggleTelegramBotId(43);
    });

    await act(async () => {
      await result.current.handleSave();
    });

    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'New WS',
        telegram_bot_ids: [42, 43],
      }),
    );

    act(() => {
      result.current.openEditForm({
        id: 99,
        name: 'Existing WS',
        telegram_bots: [{ id: 42, name: 'Bot 42' }],
      });
      result.current.toggleTelegramBotId(42);
      result.current.toggleTelegramBotId(999);
    });

    await act(async () => {
      await result.current.handleSave();
    });

    expect(updateSpy).toHaveBeenCalledWith(
      99,
      expect.objectContaining({
        name: 'Existing WS',
        telegram_bot_ids: [999],
      }),
    );
  });

  it('populates, toggles, and saves curator_ids in admin mode', async () => {
    const createSpy = vi.spyOn(api, 'createWorkspace').mockResolvedValue({ id: 1 });
    const updateSpy = vi.spyOn(api, 'updateWorkspace').mockResolvedValue({ id: 2 });

    const { result } = renderHook(() => useWorkspacesAdmin());

    act(() => {
      result.current.openCreateForm();
      result.current.handleNameChange({ target: { value: 'Curated WS' } });
      result.current.toggleCuratorId(5);
      result.current.toggleCuratorId(8);
    });
    expect(result.current.form.curator_ids).toEqual([5, 8]);

    act(() => {
      result.current.toggleCuratorId(5);
    });
    expect(result.current.form.curator_ids).toEqual([8]);

    await act(async () => {
      await result.current.handleSave();
    });
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Curated WS',
        curator_ids: [8],
      }),
    );

    act(() => {
      result.current.openEditForm({
        id: 77,
        name: 'Existing Curated WS',
        curators: [{ id: 11, username: 'curator1' }],
      });
    });
    expect(result.current.form.curator_ids).toEqual([11]);

    act(() => {
      result.current.toggleCuratorId(11);
      result.current.toggleCuratorId(12);
    });

    await act(async () => {
      await result.current.handleSave();
    });

    expect(updateSpy).toHaveBeenCalledWith(
      77,
      expect.objectContaining({
        name: 'Existing Curated WS',
        curator_ids: [12],
      }),
    );
  });

  it('calls onWorkspacesChange after save and delete and warns without throwing if it rejects', async () => {
    vi.spyOn(api, 'createWorkspace').mockResolvedValue({ id: 55, name: 'Synced WS' });
    vi.spyOn(api, 'deleteWorkspace').mockResolvedValue({});
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    const onWorkspacesChange = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Refresh failed'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { result } = renderHook(() => useWorkspacesAdmin({ onWorkspacesChange }));

    act(() => {
      result.current.openCreateForm();
      result.current.handleNameChange({ target: { value: 'Synced WS' } });
    });

    await act(async () => {
      await result.current.handleSave();
    });
    expect(onWorkspacesChange).toHaveBeenCalledTimes(1);

    await act(async () => {
      await expect(result.current.handleDelete(55, 'Synced WS')).resolves.not.toThrow();
    });
    expect(onWorkspacesChange).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalledWith(
      'Failed to refresh workspace context:',
      expect.any(Error),
    );
  });

  it('catches error and logs when loadWidgetTokens fails', async () => {
    vi.spyOn(api, 'getWidgetTokens').mockRejectedValue(new Error('Tokens API down'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { result } = renderHook(() => useWorkspacesAdmin());
    await act(async () => {
      await expect(result.current.loadWidgetTokens(1)).resolves.not.toThrow();
    });
    expect(consoleSpy).toHaveBeenCalledWith('Failed to load widget tokens:', expect.any(Error));
  });

  it('catches error and logs when loadDocuments fails', async () => {
    vi.spyOn(api, 'getWorkspaceDocuments').mockRejectedValue(new Error('Storage unavailable'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { result } = renderHook(() => useWorkspacesAdmin());
    await act(async () => {
      await expect(result.current.loadDocuments(1)).resolves.not.toThrow();
    });
    expect(consoleSpy).toHaveBeenCalledWith('Failed to load workspace documents:', expect.any(Error));
  });
});

describe('WorkspaceModal component', () => {
  const defaultProps = {
    formMode: null,
    editingId: null,
    form: emptyForm,
    setForm: () => {},
    users: [{ id: 1, username: 'testuser', is_staff: false }],
    providerModels: [{ name: 'llama3:latest', provider: 'ollama' }],
    telegramBots: [],
    toggleTelegramBotId: () => {},
    handleNameChange: () => {},
    handlePromptChange: () => {},
    handleTemperatureChange: () => {},
    toggleUserId: () => {},
    handleModelChange: () => {},
    handleSave: () => {},
    closeForm: () => {},
    widgetTokenLabel: '',
    setWidgetTokenLabel: () => {},
    widgetTokenCourseId: '',
    setWidgetTokenCourseId: () => {},
    handleCreateWidgetToken: () => {},
    newWidgetToken: '',
    widgetEmbedSnippet: '',
    widgetTokens: [],
    handleDeleteWidgetToken: () => {},
    documents: [],
    ragStats: null,
    uploadingDocument: false,
    handleDocumentUpload: () => {},
    handleRetryDocument: () => {},
    handleDeleteDocument: () => {},
    handleReindexFailed: () => {},
    handleUploadMaterial: () => {},
    loadWidgetTokens: () => {},
    loadDocuments: () => {},
  };

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders nothing when formMode is null', () => {
    const html = renderToString(<WorkspaceModal {...defaultProps} formMode={null} />);
    expect(html).toBe('');
  });

  it('renders create modal when formMode is create', () => {
    const html = renderToString(
      <WorkspaceModal
        {...defaultProps}
        formMode="create"
        form={{ ...emptyForm, name: 'New Team' }}
      />,
    );

    expect(html).toContain('Новий workspace');
    expect(html).toContain('New Team');
    expect(html).toContain('testuser');
    expect(html).toContain('llama3:latest');
    expect(html).toContain('Створити');
    expect(html).not.toContain('Widget token для embed');
  });

  it('renders edit modal with lazy tabs that load data only when activated', () => {
    const loadWidgetTokens = vi.fn();
    const loadDocuments = vi.fn();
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

    render(
      <WorkspaceModal
        {...defaultProps}
        formMode="edit"
        editingId={42}
        form={{ ...emptyForm, name: 'Support Team' }}
        loadWidgetTokens={loadWidgetTokens}
        loadDocuments={loadDocuments}
      />,
    );

    expect(screen.getByText('Редагування workspace')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Support Team')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Зберегти' })).toBeInTheDocument();

    expect(loadWidgetTokens).not.toHaveBeenCalled();
    expect(loadDocuments).not.toHaveBeenCalled();
    expect(screen.queryByText('Widget token для embed')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Віджет' }));
    expect(loadWidgetTokens).toHaveBeenCalledWith(42);
    expect(screen.getByText('Widget token для embed')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Документи (RAG)' }));
    expect(loadDocuments).toHaveBeenCalledWith(42);
    expect(screen.getByText('Документи (RAG)', { selector: 'h4' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Аналітика' }));
    expect(screen.getByText('Аналітика та прогалини знань')).toBeInTheDocument();
  });

  it('renders telegram bots empty state hint when no bots exist', () => {
    const html = renderToString(
      <WorkspaceModal
        {...defaultProps}
        formMode="create"
        telegramBots={[]}
      />,
    );

    expect(html).toContain('Телеграм-боти');
    expect(html).toContain(
      'Немає створених Телеграм-ботів. Додайте їх у розділі «Телеграм-бот».',
    );
  });

  it('renders telegram bots checkboxes, usernames, and elsewhere note', () => {
    const sampleBots = [
      {
        id: 1,
        name: 'Support Bot',
        bot_username: 'support_ua_bot',
        workspace: 10,
        workspace_name: 'Other WS',
      },
      {
        id: 2,
        name: 'Sales Bot',
        bot_username: '',
        workspace: 42,
        workspace_name: 'Current WS',
      },
      {
        id: 3,
        name: 'Unassigned Bot',
        bot_username: 'unassigned_bot',
        workspace: null,
        workspace_name: null,
      },
    ];

    const html = renderToString(
      <WorkspaceModal
        {...defaultProps}
        formMode="edit"
        editingId={42}
        telegramBots={sampleBots}
        form={{
          ...emptyForm,
          name: 'Current WS',
          telegram_bot_ids: [2],
        }}
      />,
    );

    expect(html).toContain('Телеграм-боти');
    expect(html).toContain('Support Bot');
    expect(html).toContain('@support_ua_bot');
    expect(html).toContain('(зараз у: Other WS)');
    expect(html).toContain('Sales Bot');
    expect(html).not.toContain('(зараз у: Current WS)');
    expect(html).toContain('Unassigned Bot');
    expect(html).toContain('@unassigned_bot');
  });

  it('renders clarified greeting and FAQ labels shared across chat, Telegram, and widget', () => {
    const html = renderToString(
      <WorkspaceModal
        {...defaultProps}
        formMode="create"
      />,
    );

    expect(html).toContain('Привітання чату / віджета (опційно)');
    expect(html).toContain('Швидкі питання FAQ (чат, Telegram, віджет — по одному на рядок)');
  });

  it('renders OpenAI-compatible provider fields when llm_provider is openai_compat', () => {
    const html = renderToString(
      <WorkspaceModal
        {...defaultProps}
        formMode="create"
        form={{
          ...emptyForm,
          llm_provider: 'openai_compat',
          openai_base_url: 'https://llm.example.com/v1',
          openai_api_key_set: true,
          model_name: 'Qwen/Qwen2.5-7B-Instruct',
        }}
        openaiModels={[{ name: 'Qwen/Qwen2.5-7B-Instruct', provider: 'openai_compat' }]}
      />,
    );

    expect(html).toContain('workspace_llm_provider');
    expect(html).toContain('workspace_openai_base_url');
    expect(html).toContain('workspace_openai_api_key');
    expect(html).toContain('(збережено)');
    expect(html).toContain('Qwen/Qwen2.5-7B-Instruct');
  });
});
