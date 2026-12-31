// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import * as authContext from '../context/AuthContext';
import * as handoffContext from '../context/HandoffContext';
import WorkspaceChatsPage from './WorkspaceChatsPage';

const SAMPLE_WORKSPACES = [
  { id: 1, name: 'Фінансова грамотність' },
  { id: 2, name: 'Курс лідерства' },
];

const SAMPLE_LOGS = [
  {
    id: 101,
    sent_by: 'olena',
    channel: 'web',
    workspace: 'Фінансова грамотність',
    prompt: 'Що таке бюджет?',
    response: 'Бюджет — це план доходів і витрат.',
    feedback: 'up',
    needs_handoff: false,
    sent_at: '2026-11-20T10:00:00Z',
  },
  {
    id: 102,
    sent_by: 'tg:@ivan',
    channel: 'telegram',
    workspace: 'Курс лідерства',
    prompt: 'Як отримати сертифікат?',
    response: 'Завершіть усі модулі курсу.',
    feedback: '',
    needs_handoff: true,
    is_resolved: false,
    sent_at: '2026-11-20T10:05:00Z',
  },
  {
    id: 103,
    sent_by: 'widget:edx-1',
    channel: 'widget',
    workspace: 'Фінансова грамотність',
    prompt: 'Коли дедлайн?',
    response: 'До кінця місяця.',
    feedback: 'down',
    needs_handoff: false,
    sent_at: '2026-11-20T10:10:00Z',
  },
];

describe('WorkspaceChatsPage RTL integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(api, 'getWorkspaces').mockResolvedValue(SAMPLE_WORKSPACES);
    vi.spyOn(api, 'getWorkspaceChatLogs').mockResolvedValue({
      count: SAMPLE_LOGS.length,
      results: SAMPLE_LOGS,
    });
    vi.spyOn(api, 'getWorkspaceChatLogsExportUrl').mockImplementation(
      (format) => `/api/chats/logs/export/?export_format=${format}`,
    );
    vi.spyOn(api, 'exportWorkspaceChatLogs').mockResolvedValue();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders rows and channel badges for web, telegram, and widget in DOM', async () => {
    const { container } = render(<WorkspaceChatsPage />);

    await waitFor(() => {
      expect(screen.getByText('Що таке бюджет?')).toBeInTheDocument();
    });

    expect(screen.getByText('olena')).toBeInTheDocument();
    expect(screen.getByText('tg:@ivan')).toBeInTheDocument();
    expect(screen.getByText('widget:edx-1')).toBeInTheDocument();

    expect(container.querySelector('.badge--web')).toHaveTextContent('Web');
    expect(container.querySelector('.badge--telegram')).toHaveTextContent('Telegram');
    expect(container.querySelector('.badge--widget')).toHaveTextContent('Widget');
    expect(screen.getByText('Показано 3 з 3')).toBeInTheDocument();
  });

  it('re-fetches logs with channel="telegram" when #filter_channel changes', async () => {
    render(<WorkspaceChatsPage />);

    await waitFor(() => {
      expect(api.getWorkspaceChatLogs).toHaveBeenCalledTimes(1);
    });

    const channelSelect = screen.getByLabelText('Джерело');
    expect(channelSelect.id).toBe('filter_channel');

    fireEvent.change(channelSelect, { target: { value: 'telegram' } });

    await waitFor(() => {
      expect(api.getWorkspaceChatLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({
          channel: 'telegram',
          offset: 0,
        }),
      );
    });
  });

  it('opens export menu with formats and invokes exportWorkspaceChatLogs on click', async () => {
    render(<WorkspaceChatsPage />);

    await waitFor(() => {
      expect(screen.getByText('Що таке бюджет?')).toBeInTheDocument();
    });

    const exportButton = screen.getByRole('button', { name: /Експорт/ });
    expect(exportButton).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(exportButton);

    expect(exportButton).toHaveAttribute('aria-expanded', 'true');
    const menuItems = screen.getAllByRole('menuitem');
    expect(menuItems.map((el) => el.textContent)).toEqual([
      'CSV',
      'JSON',
      'JSONL',
      'JSON (Alpaca)',
    ]);

    fireEvent.click(screen.getByRole('menuitem', { name: 'CSV' }));

    await waitFor(() => {
      expect(api.exportWorkspaceChatLogs).toHaveBeenCalledWith(
        'csv',
        expect.any(Object),
      );
    });
  });

  it('hides clear and row delete controls when user is a curator (isAdmin=false)', async () => {
    vi.spyOn(authContext, 'useOptionalAuth').mockReturnValue({ isAdmin: false });

    render(<WorkspaceChatsPage />);

    await waitFor(() => {
      expect(screen.getByText('Що таке бюджет?')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: 'Очистити чати' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Видалити/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Вирішити' })).toBeInTheDocument();
  });

  it('re-fetches logs with needsHandoff=true and isResolved=false when #filter_handoff selects unresolved', async () => {
    render(<WorkspaceChatsPage />);

    await waitFor(() => {
      expect(api.getWorkspaceChatLogs).toHaveBeenCalledTimes(1);
    });

    const handoffSelect = screen.getByLabelText('Handoff');
    expect(handoffSelect.id).toBe('filter_handoff');
    expect(screen.getByRole('option', { name: 'Нерозглянуті handoff' })).toHaveValue('unresolved');

    fireEvent.change(handoffSelect, { target: { value: 'unresolved' } });

    await waitFor(() => {
      expect(api.getWorkspaceChatLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({
          needsHandoff: true,
          isResolved: false,
          offset: 0,
        }),
      );
    });
  });

  it('resolves a handoff row, updates status to Вирішено ✓ / Повернути, and refreshes handoff count', async () => {
    const refreshHandoffCount = vi.fn().mockResolvedValue(0);
    vi.spyOn(handoffContext, 'useOptionalHandoff').mockReturnValue({
      unresolvedCount: 1,
      refreshHandoffCount,
    });
    vi.spyOn(api, 'updateWorkspaceChatLog').mockResolvedValue({
      ...SAMPLE_LOGS[1],
      is_resolved: true,
      resolved_at: '2026-12-01T10:00:00Z',
    });

    render(<WorkspaceChatsPage />);

    await waitFor(() => {
      expect(screen.getByText('Очікує')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Вирішити' }));

    await waitFor(() => {
      expect(api.updateWorkspaceChatLog).toHaveBeenCalledWith(102, { is_resolved: true });
    });

    await waitFor(() => {
      expect(screen.getByText('Вирішено ✓')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Повернути' })).toBeInTheDocument();
    });
    expect(refreshHandoffCount).toHaveBeenCalledTimes(1);
  });

  it('removes newly resolved row and decrements total when unresolved filter is active', async () => {
    const refreshHandoffCount = vi.fn().mockResolvedValue(0);
    vi.spyOn(handoffContext, 'useOptionalHandoff').mockReturnValue({
      unresolvedCount: 1,
      refreshHandoffCount,
    });
    vi.spyOn(api, 'getWorkspaceChatLogs')
      .mockResolvedValueOnce({ count: SAMPLE_LOGS.length, results: SAMPLE_LOGS })
      .mockResolvedValueOnce({ count: 1, results: [SAMPLE_LOGS[1]] });
    vi.spyOn(api, 'updateWorkspaceChatLog').mockResolvedValue({
      ...SAMPLE_LOGS[1],
      is_resolved: true,
      resolved_at: '2026-12-01T10:00:00Z',
    });

    render(<WorkspaceChatsPage />);

    await waitFor(() => {
      expect(screen.getByText('Як отримати сертифікат?')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Handoff'), { target: { value: 'unresolved' } });

    await waitFor(() => {
      expect(screen.getByText('Показано 1 з 1')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Вирішити' }));

    await waitFor(() => {
      expect(api.updateWorkspaceChatLog).toHaveBeenCalledWith(102, { is_resolved: true });
    });

    await waitFor(() => {
      expect(screen.queryByText('Як отримати сертифікат?')).not.toBeInTheDocument();
      expect(screen.getByText('Показано 0 з 0')).toBeInTheDocument();
    });
    expect(refreshHandoffCount).toHaveBeenCalledTimes(1);
  });

  it('opens chat detail modal and adds question to Golden QA Set', async () => {
    vi.spyOn(api, 'getWorkspaceChatLogs').mockResolvedValue({
      count: 1,
      results: [SAMPLE_LOGS[0]],
    });
    vi.spyOn(api, 'createWorkspaceGoldenCase').mockResolvedValue({ id: 99 });

    render(<WorkspaceChatsPage initialWorkspaces={SAMPLE_WORKSPACES} />);

    await waitFor(() => {
      expect(screen.getByText('Що таке бюджет?')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Деталі запису 101' }));

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Деталі діалогу #101')).toBeInTheDocument();

    fireEvent.change(
      screen.getByLabelText("Очікуване ключове слово для Golden QA (необов'язково)"),
      { target: { value: 'бюджет' } },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Додати в Golden QA' }));

    await waitFor(() => {
      expect(api.createWorkspaceGoldenCase).toHaveBeenCalledWith(1, {
        question: 'Що таке бюджет?',
        expected_keyword: 'бюджет',
      });
    });

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Додано до Golden QA Set ✓');
    });
  });

  it('logs error and shows alert when Golden QA creation fails, then closes modal', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(api, 'getWorkspaceChatLogs').mockResolvedValue({
      count: 1,
      results: [SAMPLE_LOGS[0]],
    });
    vi.spyOn(api, 'createWorkspaceGoldenCase').mockRejectedValue(
      new Error('Ліміт еталонів перевищено'),
    );

    render(<WorkspaceChatsPage initialWorkspaces={SAMPLE_WORKSPACES} />);

    await waitFor(() => {
      expect(screen.getByText('Що таке бюджет?')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Деталі запису 101' }));
    fireEvent.click(screen.getByRole('button', { name: 'Додати в Golden QA' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Ліміт еталонів перевищено');
      expect(errSpy).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Закрити' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    errSpy.mockRestore();
  });

  it('prevents double-submit on Golden QA button and hides action when prompt is blank', async () => {
    let resolveReq;
    const pendingPromise = new Promise((resolve) => {
      resolveReq = resolve;
    });
    vi.spyOn(api, 'getWorkspaceChatLogs').mockResolvedValue({
      count: 2,
      results: [
        SAMPLE_LOGS[0],
        { ...SAMPLE_LOGS[1], id: 202, prompt: '   ' },
      ],
    });
    const goldenSpy = vi.spyOn(api, 'createWorkspaceGoldenCase').mockReturnValue(pendingPromise);

    render(<WorkspaceChatsPage initialWorkspaces={SAMPLE_WORKSPACES} />);

    await waitFor(() => {
      expect(screen.getByText('Що таке бюджет?')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Деталі запису 101' }));
    const addBtn = screen.getByRole('button', { name: 'Додати в Golden QA' });
    fireEvent.click(addBtn);
    fireEvent.click(addBtn);

    expect(goldenSpy).toHaveBeenCalledTimes(1);
    resolveReq({ id: 500 });
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Додано до Golden QA Set ✓');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Закрити' }));
    fireEvent.click(screen.getByRole('button', { name: 'Деталі запису 202' }));
    expect(screen.queryByRole('button', { name: 'Додати в Golden QA' })).not.toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('cancels pending analysis polling when analysis modal is closed', async () => {
    vi.spyOn(api, 'analyzeWorkspaceChatLogs').mockResolvedValue({
      task_id: '44444444-4444-4444-8444-444444444444',
      status: 'pending',
    });
    const statusSpy = vi.spyOn(api, 'getChatTableAnalysisStatus').mockResolvedValue({
      task_id: '44444444-4444-4444-8444-444444444444',
      status: 'completed',
      result: { total: 3, summary: 'Готово', topics: [], problems: [], recommendations: [] },
    });

    render(<WorkspaceChatsPage initialWorkspaces={SAMPLE_WORKSPACES} />);
    await waitFor(() => {
      expect(screen.getByText('Що таке бюджет?')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Аналітика курсів' }));
    await waitFor(() => {
      expect(api.analyzeWorkspaceChatLogs).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Аналітика курсів' }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(statusSpy).not.toHaveBeenCalled();
  });
});
