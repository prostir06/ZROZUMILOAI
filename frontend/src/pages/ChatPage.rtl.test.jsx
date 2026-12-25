// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import * as AuthContextModule from '../context/AuthContext';
import * as ChatContextModule from '../context/ChatContext';
import * as WorkspaceContextModule from '../context/WorkspaceContext';
import ChatPage from './ChatPage';

const SAMPLE_WORKSPACE = {
  id: 10,
  name: 'Курс лідерства',
  model_names: ['llama3.2:latest'],
  llm_provider: 'ollama',
  temperature: 0.7,
  system_prompt: 'Ти навчальний помічник.',
};

describe('ChatPage RTL interactions', () => {
  const originalScrollIntoView = Element.prototype.scrollIntoView;
  let refreshChatsMock;

  beforeEach(() => {
    vi.restoreAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    refreshChatsMock = vi.fn();
    vi.spyOn(ChatContextModule, 'useChats').mockReturnValue({
      refreshChats: refreshChatsMock,
    });
    vi.spyOn(api, 'getModels').mockResolvedValue({
      models: [{ name: 'llama3.2:latest', provider: 'ollama' }],
    });
    vi.spyOn(api, 'updateChat').mockResolvedValue({});
  });

  afterEach(() => {
    cleanup();
    Element.prototype.scrollIntoView = originalScrollIntoView;
    vi.restoreAllMocks();
  });

  function renderChatAt(initialEntry = '/') {
    return render(
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/" element={<ChatPage />} />
          <Route path="/workspace/:workspaceId" element={<ChatPage />} />
          <Route path="/chat/:chatId" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('creates chat, streams assistant response and sources on submit', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [SAMPLE_WORKSPACE],
    });
    const createChatSpy = vi.spyOn(api, 'createChat').mockResolvedValue({ id: 77 });
    const streamSpy = vi.spyOn(api, 'chatStream').mockImplementation(
      async (_model, _messages, onChunk) => {
        onChunk({ message: { content: 'Привіт! ' } });
        onChunk({ message: { content: 'Ось відповідь.' } });
        onChunk({
          sources: [
            { document_name: 'lecture1.pdf', score: 0.92, content: 'Уривок лекції' },
          ],
        });
        onChunk({ log_id: 501, needs_handoff: false });
      },
    );

    renderChatAt('/');

    const textarea = await screen.findByLabelText('Текст повідомлення');
    await waitFor(() => expect(textarea).not.toBeDisabled());

    fireEvent.change(textarea, { target: { value: 'Що таке лідерство?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати' }));

    await waitFor(() => {
      expect(createChatSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'llama3.2:latest',
          workspace: 10,
        }),
      );
      expect(streamSpy).toHaveBeenCalledWith(
        'llama3.2:latest',
        [{ role: 'user', content: 'Що таке лідерство?' }],
        expect.any(Function),
        10,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    expect(await screen.findByText(/Привіт! Ось відповідь\./)).toBeInTheDocument();
    expect(screen.getByText('lecture1.pdf')).toBeInTheDocument();
    expect(screen.getByText('92%')).toBeInTheDocument();
    expect(refreshChatsMock).toHaveBeenCalled();
  });

  it('renders formatted ollama_busy message in assistant bubble when stream fails', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [SAMPLE_WORKSPACE],
    });
    vi.spyOn(api, 'createChat').mockResolvedValue({ id: 88 });
    vi.spyOn(api, 'chatStream').mockRejectedValue(
      Object.assign(new Error('Модель зараз зайнята, спробуйте пізніше.'), {
        code: 'ollama_busy',
      }),
    );
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    renderChatAt('/');

    const textarea = await screen.findByLabelText('Текст повідомлення');
    await waitFor(() => expect(textarea).not.toBeDisabled());

    fireEvent.change(textarea, { target: { value: 'Тест busy' } });
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати' }));

    expect(
      await screen.findByText('Модель зараз зайнята, спробуйте пізніше.'),
    ).toBeInTheDocument();
    expect(consoleSpy).toHaveBeenCalled();
  });

  it('shows workspace selection prompt for non-admin without workspace on root route', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: false });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [],
    });

    renderChatAt('/');

    expect(await screen.findByText('Оберіть workspace')).toBeInTheDocument();
    expect(
      screen.getByText('Виберіть workspace у боковій панелі, щоб почати чат.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Текст повідомлення')).not.toBeInTheDocument();
  });

  it('renders workspace greeting and sends FAQ chip question in one click without losing input draft', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: false });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [{
        ...SAMPLE_WORKSPACE,
        embed_greeting: 'Вітаю на курсі лідерства!',
        embed_faq_questions: ['Яка програма курсу?', 'Як отримати сертифікат?'],
      }],
    });
    const createChatSpy = vi.spyOn(api, 'createChat').mockResolvedValue({ id: 91 });
    const streamSpy = vi.spyOn(api, 'chatStream').mockImplementation(
      async (_model, _messages, onChunk) => {
        onChunk({ message: { content: 'Програма складається з 5 модулів.' } });
      },
    );

    renderChatAt('/workspace/10');

    expect(await screen.findByText('Вітаю на курсі лідерства!')).toBeInTheDocument();
    const chip = screen.getByRole('button', { name: 'Яка програма курсу?' });
    await waitFor(() => expect(chip).not.toBeDisabled());

    const textarea = screen.getByLabelText('Текст повідомлення');
    fireEvent.change(textarea, { target: { value: 'Моя чернетка' } });

    fireEvent.click(chip);

    await waitFor(() => {
      expect(createChatSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'llama3.2:latest',
          workspace: 10,
          messages: [{ role: 'user', content: 'Яка програма курсу?' }],
        }),
      );
      expect(streamSpy).toHaveBeenCalledWith(
        'llama3.2:latest',
        [{ role: 'user', content: 'Яка програма курсу?' }],
        expect.any(Function),
        10,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    expect(await screen.findByText('Програма складається з 5 модулів.')).toBeInTheDocument();
    expect(screen.queryByText('Вітаю на курсі лідерства!')).not.toBeInTheDocument();
    expect(textarea).toHaveValue('Моя чернетка');
  });

  it('disables FAQ chips when no chat models are available', async () => {
    vi.spyOn(api, 'getModels').mockResolvedValue({ models: [] });
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: false });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [{
        ...SAMPLE_WORKSPACE,
        model_names: [],
        embed_faq_questions: ['Питання без моделі'],
      }],
    });
    const createChatSpy = vi.spyOn(api, 'createChat');

    renderChatAt('/workspace/10');

    const chip = await screen.findByRole('button', { name: 'Питання без моделі' });
    expect(chip).toBeDisabled();
    fireEvent.click(chip);
    expect(createChatSpy).not.toHaveBeenCalled();
  });

  it('disables Export button on empty chat and enables export menu after messages exist', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [SAMPLE_WORKSPACE],
    });
    vi.spyOn(api, 'createChat').mockResolvedValue({ id: 99 });
    vi.spyOn(api, 'chatStream').mockImplementation(async (_model, _messages, onChunk) => {
      onChunk({ message: { content: 'Відповідь для експорту.' } });
    });

    renderChatAt('/');

    const exportBtn = await screen.findByRole('button', { name: /Експорт/ });
    expect(exportBtn).toBeDisabled();

    const textarea = screen.getByLabelText('Текст повідомлення');
    await waitFor(() => expect(textarea).not.toBeDisabled());
    fireEvent.change(textarea, { target: { value: 'Питання для експорту' } });
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати' }));

    expect(await screen.findByText('Відповідь для експорту.')).toBeInTheDocument();
    await waitFor(() => expect(exportBtn).not.toBeDisabled());

    fireEvent.click(exportBtn);
    expect(screen.getByRole('menuitem', { name: 'Завантажити Markdown (.md)' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Друк / Зберегти як PDF' })).toBeInTheDocument();
  });

  it('syncs header title when active chat is renamed via ChatContext without triggering extra autosave', async () => {
    let currentChats = [
      { id: 55, title: 'Початкова назва', workspace: 10, updated_at: '2026-11-26T10:00:00Z' },
    ];
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [SAMPLE_WORKSPACE],
    });
    vi.spyOn(ChatContextModule, 'useChats').mockImplementation(() => ({
      chats: currentChats,
      refreshChats: refreshChatsMock,
    }));
    vi.spyOn(api, 'getChat').mockResolvedValue({
      id: 55,
      title: 'Початкова назва',
      model: 'llama3.2:latest',
      workspace: 10,
      messages: [{ role: 'user', content: 'Привіт' }],
    });
    const updateSpy = vi.spyOn(api, 'updateChat').mockResolvedValue({});

    const { rerender } = render(
      <MemoryRouter initialEntries={['/chat/55']}>
        <Routes>
          <Route path="/chat/:chatId" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Початкова назва' })).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 20));
    updateSpy.mockClear();

    currentChats = [
      { id: 55, title: 'Перейменований чат', workspace: 10, updated_at: '2026-11-26T10:05:00Z' },
    ];
    rerender(
      <MemoryRouter initialEntries={['/chat/55']}>
        <Routes>
          <Route path="/chat/:chatId" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Перейменований чат' })).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('preserves pending autosave when external sidebar rename arrives and allows autosave after no-op sync', async () => {
    let currentChats = [
      { id: 56, title: 'Стара назва', workspace: 10, updated_at: '2026-11-26T10:00:00Z' },
    ];
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [{
        ...SAMPLE_WORKSPACE,
        model_names: ['llama3.2:latest', 'gemma3:latest'],
      }],
    });
    vi.spyOn(api, 'getModels').mockResolvedValue({
      models: [
        { name: 'llama3.2:latest', provider: 'ollama' },
        { name: 'gemma3:latest', provider: 'ollama' },
      ],
    });
    vi.spyOn(ChatContextModule, 'useChats').mockImplementation(() => ({
      chats: currentChats,
      refreshChats: refreshChatsMock,
    }));
    vi.spyOn(api, 'getChat').mockResolvedValue({
      id: 56,
      title: 'Початкова назва',
      model: 'llama3.2:latest',
      workspace: 10,
      messages: [{ role: 'user', content: 'Привіт' }],
    });
    const updateSpy = vi.spyOn(api, 'updateChat').mockResolvedValue({});

    const { rerender } = render(
      <MemoryRouter initialEntries={['/chat/56']}>
        <Routes>
          <Route path="/chat/:chatId" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Початкова назва' })).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 20));
    updateSpy.mockClear();

    // No-op sidebar sync (sidebar catches up to ChatPage's loaded title)
    currentChats = [
      { id: 56, title: 'Початкова назва', workspace: 10, updated_at: '2026-11-26T10:02:00Z' },
    ];
    rerender(
      <MemoryRouter initialEntries={['/chat/56']}>
        <Routes>
          <Route path="/chat/:chatId" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>,
    );

    // Trigger pending autosave via model change, then rename externally during 500ms window
    const modelSelect = screen.getByLabelText('Оберіть модель');
    fireEvent.change(modelSelect, { target: { value: 'gemma3:latest' } });

    currentChats = [
      { id: 56, title: 'Перейменовано під час автозбереження', workspace: 10, updated_at: '2026-11-26T10:05:00Z' },
    ];
    rerender(
      <MemoryRouter initialEntries={['/chat/56']}>
        <Routes>
          <Route path="/chat/:chatId" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith('56', expect.objectContaining({
        title: 'Перейменовано під час автозбереження',
        model: 'gemma3:latest',
      }));
    });
  });

  it('alerts user when deleting saved chat fails in handleClear', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [SAMPLE_WORKSPACE],
    });
    vi.spyOn(api, 'getChat').mockResolvedValue({
      id: 71,
      title: 'Чат для видалення',
      model: 'llama3.2:latest',
      workspace: 10,
      messages: [{ role: 'user', content: 'Привіт' }],
    });
    vi.spyOn(api, 'deleteChat').mockRejectedValue(new Error('Сервер недоступний'));
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    renderChatAt('/chat/71');

    expect(await screen.findByRole('heading', { name: 'Чат для видалення' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Видалити' }));

    await waitFor(() => {
      expect(alertSpy).toHaveBeenCalledWith('Сервер недоступний');
    });
    expect(consoleSpy).toHaveBeenCalled();
  });

  it('handles null response from api.getModels without crashing', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [SAMPLE_WORKSPACE],
    });
    vi.spyOn(api, 'getModels').mockResolvedValue(null);

    renderChatAt('/');

    expect(await screen.findByLabelText('Текст повідомлення')).toBeInTheDocument();
  });

  it('ignores stale getChat rejection after switching chatId', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [SAMPLE_WORKSPACE],
    });
    let rejectFirstChat;
    const getChatSpy = vi.spyOn(api, 'getChat').mockImplementation((id) => {
      if (String(id) === '101') {
        return new Promise((_, reject) => {
          rejectFirstChat = reject;
        });
      }
      return Promise.resolve({
        id: 102,
        title: 'Актуальний чат',
        model: 'llama3.2:latest',
        workspace: 10,
        messages: [{ role: 'user', content: 'Нове повідомлення' }],
      });
    });
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    function SwitchChatButton() {
      const nav = useNavigate();
      return (
        <button type="button" onClick={() => nav('/chat/102')}>
          Switch to 102
        </button>
      );
    }

    render(
      <MemoryRouter initialEntries={['/chat/101']}>
        <SwitchChatButton />
        <Routes>
          <Route path="/" element={<div>Home Route</div>} />
          <Route path="/chat/:chatId" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(getChatSpy).toHaveBeenCalledWith('101'));

    fireEvent.click(screen.getByRole('button', { name: 'Switch to 102' }));

    expect(await screen.findByRole('heading', { name: 'Актуальний чат' })).toBeInTheDocument();

    rejectFirstChat(new Error('Stale 404'));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.getByRole('heading', { name: 'Актуальний чат' })).toBeInTheDocument();
    expect(screen.queryByText('Home Route')).not.toBeInTheDocument();
    expect(consoleSpy).not.toHaveBeenCalled();
  });

  it('regenerates the last assistant reply on /chat/:chatId with clean history and without creating a new chat', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [SAMPLE_WORKSPACE],
    });
    vi.spyOn(api, 'getChat').mockResolvedValue({
      id: 120,
      title: 'Діалог про лідерство',
      model: 'llama3.2:latest',
      workspace: 10,
      messages: [
        { role: 'user', content: 'Перше питання' },
        {
          role: 'assistant',
          content: 'Перша відповідь',
          logId: 301,
          feedback: 'up',
          needsHandoff: false,
          sources: [{ document_name: 'doc1.pdf', score: 0.9, content: 'Уривок' }],
        },
        { role: 'user', content: 'Друге питання' },
        {
          role: 'assistant',
          content: 'Стара остання відповідь',
          logId: 302,
          feedback: 'down',
          needsHandoff: true,
        },
      ],
    });
    const createChatSpy = vi.spyOn(api, 'createChat').mockResolvedValue({ id: 999 });
    const streamSpy = vi.spyOn(api, 'chatStream').mockImplementation(
      async (_model, _messages, onChunk) => {
        onChunk({ message: { content: 'Нова перегенерована відповідь.' } });
        onChunk({ log_id: 303, needs_handoff: false });
      },
    );

    renderChatAt('/chat/120');

    expect(await screen.findByText('Стара остання відповідь')).toBeInTheDocument();

    const regenerateButtons = screen.getAllByRole('button', { name: 'Перегенерувати відповідь' });
    expect(regenerateButtons).toHaveLength(1);

    fireEvent.click(regenerateButtons[0]);

    await waitFor(() => {
      expect(streamSpy).toHaveBeenCalledWith(
        'llama3.2:latest',
        [
          { role: 'user', content: 'Перше питання' },
          { role: 'assistant', content: 'Перша відповідь' },
          { role: 'user', content: 'Друге питання' },
        ],
        expect.any(Function),
        10,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    expect(createChatSpy).not.toHaveBeenCalled();
    expect(await screen.findByText('Нова перегенерована відповідь.')).toBeInTheDocument();
    expect(screen.queryByText('Стара остання відповідь')).not.toBeInTheDocument();
  });

  it('edits the last user message on /chat/:chatId, drops previous reply and streams a new response without creating a new chat', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [SAMPLE_WORKSPACE],
    });
    vi.spyOn(api, 'getChat').mockResolvedValue({
      id: 121,
      title: 'Чат для редагування',
      model: 'llama3.2:latest',
      workspace: 10,
      messages: [
        { role: 'user', content: 'Початкове питання' },
        {
          role: 'assistant',
          content: 'Початкова відповідь',
          logId: 401,
          sources: [{ document_name: 'intro.pdf', score: 0.88, content: 'Вступ' }],
        },
        { role: 'user', content: 'Старий запит користувача' },
        { role: 'assistant', content: 'Попередня відповідь асистента', logId: 402 },
      ],
    });
    const createChatSpy = vi.spyOn(api, 'createChat').mockResolvedValue({ id: 999 });
    const streamSpy = vi.spyOn(api, 'chatStream').mockImplementation(
      async (_model, _messages, onChunk) => {
        onChunk({ message: { content: 'Оновлена відповідь на відредагований запит.' } });
      },
    );

    renderChatAt('/chat/121');

    expect(await screen.findByText('Старий запит користувача')).toBeInTheDocument();

    const editButtons = screen.getAllByRole('button', { name: 'Редагувати повідомлення' });
    expect(editButtons).toHaveLength(1);

    fireEvent.click(editButtons[0]);

    const editTextarea = screen.getByLabelText('Редагувати текст повідомлення');
    expect(editTextarea).toHaveValue('Старий запит користувача');
    fireEvent.change(editTextarea, { target: { value: 'Оновлений запит користувача' } });

    const editForm = editTextarea.closest('form');
    fireEvent.click(within(editForm).getByRole('button', { name: 'Надіслати' }));

    await waitFor(() => {
      expect(streamSpy).toHaveBeenCalledWith(
        'llama3.2:latest',
        [
          { role: 'user', content: 'Початкове питання' },
          { role: 'assistant', content: 'Початкова відповідь' },
          { role: 'user', content: 'Оновлений запит користувача' },
        ],
        expect.any(Function),
        10,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    expect(createChatSpy).not.toHaveBeenCalled();
    expect(await screen.findByText('Оновлена відповідь на відредагований запит.')).toBeInTheDocument();
    expect(screen.getByText('Оновлений запит користувача')).toBeInTheDocument();
    expect(screen.queryByText('Старий запит користувача')).not.toBeInTheDocument();
    expect(screen.queryByText('Попередня відповідь асистента')).not.toBeInTheDocument();
  });

  it('keeps "Без workspace" selected when admin explicitly clears workspace despite unique model match', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [SAMPLE_WORKSPACE],
    });
    const createChatSpy = vi.spyOn(api, 'createChat').mockResolvedValue({ id: 201 });
    const streamSpy = vi.spyOn(api, 'chatStream').mockImplementation(
      async (_model, _messages, onChunk) => {
        onChunk({ message: { content: 'Відповідь без workspace.' } });
      },
    );

    renderChatAt('/');

    const workspaceSelect = await screen.findByLabelText('Оберіть workspace');
    // Initially auto-selected because llama3.2:latest uniquely belongs to SAMPLE_WORKSPACE
    await waitFor(() => expect(workspaceSelect).toHaveValue('10'));

    // Admin explicitly chooses "Без workspace"
    fireEvent.change(workspaceSelect, { target: { value: '' } });

    await waitFor(() => expect(workspaceSelect).toHaveValue(''));
    // Give effects a tick to ensure auto-select does not override the choice
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(workspaceSelect).toHaveValue('');

    const textarea = screen.getByLabelText('Текст повідомлення');
    fireEvent.change(textarea, { target: { value: 'Запит без воркспейсу' } });
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати' }));

    await waitFor(() => {
      expect(createChatSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'llama3.2:latest',
          workspace: null,
        }),
      );
      expect(streamSpy).toHaveBeenCalledWith(
        'llama3.2:latest',
        [{ role: 'user', content: 'Запит без воркспейсу' }],
        expect.any(Function),
        null,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
  });

  it('keeps "Без workspace" when admin loads a saved chat with workspace: null despite unique model match', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [SAMPLE_WORKSPACE],
    });
    vi.spyOn(api, 'getChat').mockResolvedValue({
      id: 202,
      title: 'Чат без workspace',
      model: 'llama3.2:latest',
      workspace: null,
      messages: [
        { role: 'user', content: 'Привіт' },
        { role: 'assistant', content: 'Вітаю!' },
      ],
    });

    renderChatAt('/chat/202');

    expect(await screen.findByRole('heading', { name: 'Чат без workspace' })).toBeInTheDocument();
    const workspaceSelect = screen.getByLabelText('Оберіть workspace');
    expect(workspaceSelect).toHaveValue('');

    // Give effects a tick to ensure auto-select does not override workspace: null
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(workspaceSelect).toHaveValue('');
  });

  it('aborts in-flight stream and prevents cross-chat bleed or autosave corruption when switching chats', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [SAMPLE_WORKSPACE],
    });
    const getChatSpy = vi.spyOn(api, 'getChat').mockImplementation(async (id) => {
      if (String(id) === '301') {
        return {
          id: 301,
          title: 'Чат A',
          model: 'llama3.2:latest',
          workspace: 10,
          messages: [
            { role: 'user', content: 'Перше питання A' },
            { role: 'assistant', content: 'Перша відповідь A' },
          ],
        };
      }
      return {
        id: 302,
        title: 'Чат B',
        model: 'llama3.2:latest',
        workspace: 10,
        messages: [
          { role: 'user', content: 'Питання B' },
          { role: 'assistant', content: 'Чиста відповідь B' },
        ],
      };
    });

    const updateChatSpy = vi.spyOn(api, 'updateChat').mockResolvedValue({});
    let capturedOnChunk = null;
    let capturedSignal = null;
    let resolveStream = null;
    vi.spyOn(api, 'chatStream').mockImplementation((_model, _messages, onChunk, _ws, opts) => {
      capturedOnChunk = onChunk;
      capturedSignal = opts?.signal;
      return new Promise((resolve) => {
        resolveStream = resolve;
      });
    });

    function SwitchToChatBButton() {
      const nav = useNavigate();
      return (
        <button type="button" onClick={() => nav('/chat/302')}>
          Перейти в Чат B
        </button>
      );
    }

    render(
      <MemoryRouter initialEntries={['/chat/301']}>
        <SwitchToChatBButton />
        <Routes>
          <Route path="/chat/:chatId" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Перша відповідь A')).toBeInTheDocument();

    const textarea = screen.getByLabelText('Текст повідомлення');
    fireEvent.change(textarea, { target: { value: 'Довге питання A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати' }));

    await waitFor(() => expect(capturedOnChunk).toBeTypeOf('function'));
    capturedOnChunk({ message: { content: 'Шматок із Чату A' } });
    expect(await screen.findByText('Шматок із Чату A')).toBeInTheDocument();

    // Switch to Chat B while Chat A stream is still open
    fireEvent.click(screen.getByRole('button', { name: 'Перейти в Чат B' }));

    await waitFor(() => expect(getChatSpy).toHaveBeenCalledWith('302'));
    expect(capturedSignal?.aborted).toBe(true);
    expect(await screen.findByText('Чиста відповідь B')).toBeInTheDocument();

    // Late chunks or completion from Chat A must not bleed into Chat B
    capturedOnChunk({ message: { content: 'Зайвий шматок A' } });
    resolveStream?.();

    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(screen.queryByText(/Зайвий шматок A/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Шматок із Чату A/)).not.toBeInTheDocument();
    expect(updateChatSpy).not.toHaveBeenCalled();
  });

  it('strips empty assistant placeholder on stop before first token and flushes autosave on unmount', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [SAMPLE_WORKSPACE],
    });
    vi.spyOn(api, 'getChat').mockResolvedValue({
      id: 401,
      title: 'Тест зупинки',
      model: 'llama3.2:latest',
      workspace: 10,
      messages: [{ role: 'user', content: 'Перше питання' }],
    });
    const updateChatSpy = vi.spyOn(api, 'updateChat').mockResolvedValue({ id: 401 });
    let capturedSignal;
    let rejectStream;
    vi.spyOn(api, 'chatStream').mockImplementation((_model, _msgs, _onChunk, _ws, opts) => {
      capturedSignal = opts?.signal;
      return new Promise((_, reject) => {
        rejectStream = reject;
      });
    });

    const { unmount } = renderChatAt('/chat/401');
    expect(await screen.findByText('Перше питання')).toBeInTheDocument();

    const textarea = screen.getByLabelText('Текст повідомлення');
    fireEvent.change(textarea, { target: { value: 'Друге питання' } });
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати' }));

    const stopButton = await screen.findByRole('button', { name: 'Зупинити генерацію відповіді' });
    fireEvent.click(stopButton);
    expect(capturedSignal?.aborted).toBe(true);

    const abortErr = new DOMException('Aborted', 'AbortError');
    rejectStream(abortErr);

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Зупинити генерацію відповіді' })).not.toBeInTheDocument());

    // Unmount immediately before the 500ms debounce fires — pending autosave must flush without empty assistant msg
    unmount();

    await waitFor(() => expect(updateChatSpy).toHaveBeenCalledTimes(1));
    const [, savedPayload] = updateChatSpy.mock.calls[0];
    expect(savedPayload.messages).toEqual([
      { role: 'user', content: 'Перше питання' },
      { role: 'user', content: 'Друге питання' },
    ]);
  });
});
