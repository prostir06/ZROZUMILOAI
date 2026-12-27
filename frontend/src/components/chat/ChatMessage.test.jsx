// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import ChatMessage from './ChatMessage';
import { copyTextToClipboard } from '../../utils/chatExport';

vi.mock('../../utils/chatExport', () => ({
  copyTextToClipboard: vi.fn(),
}));

describe('ChatMessage', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });
  it('renders user message with avatar U, role label and content', () => {
    const message = {
      role: 'user',
      content: 'Привіт, як справи?',
    };
    const html = renderToString(<ChatMessage message={message} />);
    expect(html).toContain('chat-message--user');
    expect(html).toContain('Ви');
    expect(html).toContain('Привіт, як справи?');
    expect(html).toContain('U');
  });

  it('renders assistant message with robot avatar and role label', () => {
    const message = {
      role: 'assistant',
      content: 'Привіт! Чим можу допомогти?',
    };
    const html = renderToString(<ChatMessage message={message} />);
    expect(html).toContain('chat-message--assistant');
    expect(html).toContain('chat-message-row--assistant');
    expect(html).toContain('Помічник');
    expect(html).toContain('zrozumilo-assistant.png');
    expect(html).toContain('Привіт! Чим можу допомогти?');
  });

  it('renders typing indicator when assistant message is empty and streaming', () => {
    const message = {
      role: 'assistant',
      content: '',
    };
    const html = renderToString(<ChatMessage message={message} isStreaming={true} />);
    expect(html).toContain('chat-typing');
    expect(html).toContain('Помічник друкує');
  });

  it('renders source citations when message.sources is present', () => {
    const message = {
      role: 'assistant',
      content: 'Відповідь на основі документів',
      sources: [
        { document_name: 'policy.pdf', score: 0.9, content: 'Rules text' },
      ],
    };
    const html = renderToString(<ChatMessage message={message} />);
    expect(html).toContain('policy.pdf');
    expect(html).toContain('90%');
  });

  it('renders feedback buttons for assistant message with logId when not streaming', () => {
    const message = {
      role: 'assistant',
      content: 'Тестова відповідь',
      logId: 'log-123',
    };
    const html = renderToString(<ChatMessage message={message} isStreaming={false} />);
    expect(html).toContain('chat-feedback');
    expect(html).toContain('👍');
    expect(html).toContain('👎');
  });

  it('does not render feedback buttons when streaming is true', () => {
    const message = {
      role: 'assistant',
      content: 'Генерація відповіді...',
      logId: 'log-123',
    };
    const html = renderToString(<ChatMessage message={message} isStreaming={true} />);
    expect(html).not.toContain('chat-feedback');
  });

  it('renders handoff hint and button when needsHandoff is present', () => {
    const message = {
      role: 'assistant',
      content: 'Я не впевнений у відповіді',
      logId: 'log-456',
      needsHandoff: true,
    };
    const html = renderToString(<ChatMessage message={message} />);
    expect(html).toContain('Низька впевненість — можна звернутися до підтримки');
  });

  it('renders nothing when message is null or undefined', () => {
    expect(renderToString(<ChatMessage message={null} />)).toBe('');
    expect(renderToString(<ChatMessage message={undefined} />)).toBe('');
    expect(renderToString(<ChatMessage />)).toBe('');
  });

  it('catches rejected async onFeedback and onRequestHandoff callbacks without unhandled rejection', async () => {
    const feedbackErr = new Error('Async feedback failed');
    const handoffErr = new Error('Async handoff failed');
    const onFeedback = vi.fn().mockRejectedValue(feedbackErr);
    const onRequestHandoff = vi.fn().mockRejectedValue(handoffErr);
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ChatMessage
        message={{ role: 'assistant', content: 'Відповідь', logId: 'log-789' }}
        onFeedback={onFeedback}
        onRequestHandoff={onRequestHandoff}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Корисна відповідь' }));
    fireEvent.click(screen.getByRole('button', { name: 'Некорисна відповідь' }));
    fireEvent.click(screen.getByRole('button', { name: 'Запросити допомогу людини' }));

    await waitFor(() => {
      expect(consoleSpy).toHaveBeenCalledWith('Error in onFeedback handler:', feedbackErr);
      expect(consoleSpy).toHaveBeenCalledWith('Error in onRequestHandoff handler:', handoffErr);
    });
  });

  it('copies assistant response via copyTextToClipboard and switches label to Скопійовано ✓', async () => {
    copyTextToClipboard.mockResolvedValueOnce(undefined);
    const content = '**Важлива** відповідь асистента';

    render(
      <ChatMessage
        message={{ role: 'assistant', content }}
        isStreaming={false}
      />,
    );

    const copyBtn = screen.getByRole('button', { name: 'Скопіювати відповідь' });
    expect(copyBtn.textContent).toBe('Копіювати');

    fireEvent.click(copyBtn);

    expect(copyTextToClipboard).toHaveBeenCalledWith(content);
    await waitFor(() => {
      expect(copyBtn.textContent).toBe('Скопійовано ✓');
    });
  });

  it('shows error status when copying assistant response fails', async () => {
    const copyErr = new Error('Clipboard denied');
    copyTextToClipboard.mockRejectedValueOnce(copyErr);
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ChatMessage
        message={{ role: 'assistant', content: 'Текст відповіді' }}
        isStreaming={false}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Скопіювати відповідь' }));

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toBe('Не вдалося скопіювати');
      expect(consoleSpy).toHaveBeenCalled();
    });
  });

  it('renders regenerate button only when canRegenerate is true and not streaming, respects actionsDisabled, and invokes onRegenerate', async () => {
    const onRegenerate = vi.fn().mockResolvedValue(undefined);
    const message = { role: 'assistant', content: 'Остання відповідь' };

    const { rerender } = render(
      <ChatMessage
        message={message}
        canRegenerate={false}
        onRegenerate={onRegenerate}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Перегенерувати відповідь' })).toBeNull();

    rerender(
      <ChatMessage
        message={message}
        canRegenerate={true}
        isStreaming={true}
        onRegenerate={onRegenerate}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Перегенерувати відповідь' })).toBeNull();

    rerender(
      <ChatMessage
        message={message}
        canRegenerate={true}
        isStreaming={false}
        actionsDisabled={true}
        onRegenerate={onRegenerate}
      />,
    );
    const disabledBtn = screen.getByRole('button', { name: 'Перегенерувати відповідь' });
    expect(disabledBtn.disabled).toBe(true);

    rerender(
      <ChatMessage
        message={message}
        canRegenerate={true}
        isStreaming={false}
        actionsDisabled={false}
        onRegenerate={onRegenerate}
      />,
    );
    const activeBtn = screen.getByRole('button', { name: 'Перегенерувати відповідь' });
    expect(activeBtn.disabled).toBe(false);
    fireEvent.click(activeBtn);

    await waitFor(() => {
      expect(onRegenerate).toHaveBeenCalledTimes(1);
    });
  });

  it('supports inline editing on user message when canEdit is true', async () => {
    const onEditMessage = vi.fn().mockResolvedValue(undefined);
    const message = { role: 'user', content: 'Початковий запит' };

    const { rerender } = render(
      <ChatMessage
        message={message}
        canEdit={false}
        onEditMessage={onEditMessage}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Редагувати повідомлення' })).toBeNull();

    rerender(
      <ChatMessage
        message={message}
        canEdit={true}
        onEditMessage={onEditMessage}
      />,
    );

    const editBtn = screen.getByRole('button', { name: 'Редагувати повідомлення' });
    fireEvent.click(editBtn);

    const textarea = screen.getByRole('textbox', { name: 'Редагувати текст повідомлення' });
    expect(textarea.value).toBe('Початковий запит');

    // Escape cancels and restores focus to edit button
    fireEvent.keyDown(textarea, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Редагувати текст повідомлення' })).toBeNull();
    const restoredEditBtn = screen.getByRole('button', { name: 'Редагувати повідомлення' });
    await waitFor(() => {
      expect(document.activeElement).toBe(restoredEditBtn);
    });

    // Re-open, test blank validation and Enter submit
    fireEvent.click(restoredEditBtn);
    const reopenedTextarea = screen.getByRole('textbox', { name: 'Редагувати текст повідомлення' });
    const submitBtn = screen.getByRole('button', { name: 'Надіслати' });

    fireEvent.change(reopenedTextarea, { target: { value: '   ' } });
    expect(submitBtn.disabled).toBe(true);

    // Shift+Enter does not submit
    fireEvent.change(reopenedTextarea, { target: { value: '  Оновлений запит  ' } });
    expect(submitBtn.disabled).toBe(false);
    fireEvent.keyDown(reopenedTextarea, { key: 'Enter', shiftKey: true });
    expect(onEditMessage).not.toHaveBeenCalled();

    // Enter (without Shift) submits trimmed text
    fireEvent.keyDown(reopenedTextarea, { key: 'Enter', shiftKey: false });
    await waitFor(() => {
      expect(onEditMessage).toHaveBeenCalledWith('Оновлений запит');
    });
    expect(screen.queryByRole('textbox', { name: 'Редагувати текст повідомлення' })).toBeNull();

    // Also test submit button click
    fireEvent.click(screen.getByRole('button', { name: 'Редагувати повідомлення' }));
    const thirdTextarea = screen.getByRole('textbox', { name: 'Редагувати текст повідомлення' });
    fireEvent.change(thirdTextarea, { target: { value: '  Через кнопку  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати' }));

    await waitFor(() => {
      expect(onEditMessage).toHaveBeenCalledWith('Через кнопку');
    });
  });

  it('keeps regenerate button on empty aborted assistant reply, guards IME composition, and closes edit when actionsDisabled turns true', async () => {
    const onRegenerate = vi.fn();
    const { rerender } = render(
      <ChatMessage
        message={{ role: 'assistant', content: '' }}
        canRegenerate={true}
        isStreaming={false}
        onRegenerate={onRegenerate}
      />,
    );
    expect(screen.getByRole('button', { name: 'Перегенерувати відповідь' })).toBeTruthy();

    const onEditMessage = vi.fn();
    rerender(
      <ChatMessage
        message={{ role: 'user', content: 'Тест IME' }}
        canEdit={true}
        actionsDisabled={false}
        onEditMessage={onEditMessage}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Редагувати повідомлення' }));
    const textarea = screen.getByRole('textbox', { name: 'Редагувати текст повідомлення' });
    fireEvent.change(textarea, { target: { value: 'Чернетка' } });
    fireEvent.keyDown(textarea, { key: 'Enter', isComposing: true });
    expect(onEditMessage).not.toHaveBeenCalled();

    // Turning actionsDisabled true disables the edit textarea and cancel button without wiping draft/error; canEdit=false closes it
    rerender(
      <ChatMessage
        message={{ role: 'user', content: 'Тест IME' }}
        canEdit={true}
        actionsDisabled={true}
        onEditMessage={onEditMessage}
      />,
    );
    const disabledTextarea = screen.getByRole('textbox', { name: 'Редагувати текст повідомлення' });
    expect(disabledTextarea.disabled).toBe(true);
    expect(disabledTextarea.value).toBe('Чернетка');
    expect(screen.getByRole('button', { name: 'Скасувати' }).disabled).toBe(true);

    rerender(
      <ChatMessage
        message={{ role: 'user', content: 'Тест IME' }}
        canEdit={false}
        actionsDisabled={false}
        onEditMessage={onEditMessage}
      />,
    );
    expect(screen.queryByRole('textbox', { name: 'Редагувати текст повідомлення' })).toBeNull();
  });
});
