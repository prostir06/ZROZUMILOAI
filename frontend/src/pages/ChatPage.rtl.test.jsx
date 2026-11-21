// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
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
});
