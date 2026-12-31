// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import ChatInput from './ChatInput';

describe('ChatInput', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  it('renders textarea and submit button with arrow', () => {
    const html = renderToString(
      <ChatInput
        input="Привіт"
        setInput={() => {}}
        onSubmit={() => {}}
        onStop={() => {}}
        streaming={false}
        loading={false}
        disabled={false}
      />
    );
    expect(html).toContain('<textarea');
    expect(html).toContain('Привіт');
    expect(html).toContain('Надіслати');
    expect(html).toContain('<svg');
  });

  it('renders Stop button instead of submit button when streaming is true', () => {
    const html = renderToString(
      <ChatInput
        input="Генерується..."
        setInput={() => {}}
        onSubmit={() => {}}
        onStop={() => {}}
        streaming={true}
        loading={false}
        disabled={false}
      />
    );
    expect(html).toContain('Зупинити');
    expect(html).not.toContain('Надіслати');
  });

  it('disables submit button when input is empty or whitespace', () => {
    const html = renderToString(
      <ChatInput
        input="   "
        setInput={() => {}}
        onSubmit={() => {}}
        onStop={() => {}}
        streaming={false}
        loading={false}
        disabled={false}
      />
    );
    expect(html).toContain('disabled');
  });

  it('disables textarea and button when disabled prop is true', () => {
    const html = renderToString(
      <ChatInput
        input="Текст"
        setInput={() => {}}
        onSubmit={() => {}}
        onStop={() => {}}
        streaming={false}
        loading={false}
        disabled={true}
      />
    );
    expect(html).toContain('disabled');
  });

  it('catches rejected async onSubmit and onStop callbacks without unhandled rejection', async () => {
    const submitErr = new Error('Async submit failed');
    const stopErr = new Error('Async stop failed');
    const onSubmit = vi.fn().mockRejectedValue(submitErr);
    const onStop = vi.fn().mockRejectedValue(stopErr);
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { rerender } = render(
      <ChatInput
        input="Привіт"
        setInput={() => {}}
        onSubmit={onSubmit}
        onStop={onStop}
        streaming={false}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Надіслати' }));
    await waitFor(() => {
      expect(consoleSpy).toHaveBeenCalledWith('Error submitting chat input:', submitErr);
    });

    rerender(
      <ChatInput
        input="Привіт"
        setInput={() => {}}
        onSubmit={onSubmit}
        onStop={onStop}
        streaming
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Зупинити генерацію відповіді' }));
    await waitFor(() => {
      expect(consoleSpy).toHaveBeenCalledWith('Error in onStop handler:', stopErr);
    });
  });

  it('does not submit on Enter while IME composition is active', () => {
    const onSubmit = vi.fn();
    render(
      <ChatInput
        input="Привіт"
        setInput={() => {}}
        onSubmit={onSubmit}
        onStop={() => {}}
      />,
    );

    const textarea = screen.getByPlaceholderText('Введіть повідомлення...');
    fireEvent.keyDown(textarea, { key: 'Enter', isComposing: true });
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.keyDown(textarea, { key: 'Enter', keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('supports uncontrolled mode, passes trimmed text to onSubmit, and clears input', () => {
    const onSubmit = vi.fn();
    render(<ChatInput onSubmit={onSubmit} />);

    const textarea = screen.getByPlaceholderText('Введіть повідомлення...');
    fireEvent.change(textarea, { target: { value: '  Тестове повідомлення  ' } });
    expect(textarea.value).toBe('  Тестове повідомлення  ');

    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false });

    expect(onSubmit).toHaveBeenCalledWith('Тестове повідомлення');
    expect(textarea.value).toBe('');
  });
});
