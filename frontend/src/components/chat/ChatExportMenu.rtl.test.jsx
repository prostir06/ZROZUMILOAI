// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as chatExport from '../../utils/chatExport';
import ChatExportMenu from './ChatExportMenu';

const SAMPLE_MESSAGES = [
  { role: 'user', content: 'Що таке RAG?' },
  {
    role: 'assistant',
    content: 'RAG поєднує пошук і генерацію.',
    sources: [{ document_name: 'rag-guide.pdf', score: 0.88 }],
  },
];

describe('ChatExportMenu', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is disabled when messages are empty or disabled prop is true', () => {
    const { rerender } = render(
      <ChatExportMenu title="Новий чат" messages={[]} />,
    );
    expect(screen.getByRole('button', { name: /Експорт/ })).toBeDisabled();

    rerender(
      <ChatExportMenu title="Новий чат" messages={SAMPLE_MESSAGES} disabled />,
    );
    expect(screen.getByRole('button', { name: /Експорт/ })).toBeDisabled();
  });

  it('opens menu and closes on outside click and Escape key', () => {
    render(
      <div>
        <ChatExportMenu title="Тема 1" messages={SAMPLE_MESSAGES} />
        <button type="button">Зовнішня кнопка</button>
      </div>,
    );

    const trigger = screen.getByRole('button', { name: /Експорт/ });
    expect(trigger).not.toBeDisabled();
    fireEvent.click(trigger);

    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.getAllByRole('menuitem')).toHaveLength(4);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Зовнішня кнопка' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('downloads Markdown and plain text files', () => {
    const downloadSpy = vi.spyOn(chatExport, 'downloadTextFile').mockImplementation(() => {});

    render(
      <ChatExportMenu
        title="Тема 1"
        workspaceName="Фізика"
        modelName="gemma4:latest"
        messages={SAMPLE_MESSAGES}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Експорт/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Завантажити Markdown (.md)' }));

    expect(downloadSpy).toHaveBeenCalledWith(
      expect.stringContaining('# Тема 1'),
      expect.stringMatching(/^тема-1-\d{4}-\d{2}-\d{2}\.md$/),
      'text/markdown',
    );
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Експорт/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Завантажити текст (.txt)' }));

    expect(downloadSpy).toHaveBeenCalledWith(
      expect.stringContaining('Ви:\nЩо таке RAG?'),
      expect.stringMatching(/^тема-1-\d{4}-\d{2}-\d{2}\.txt$/),
      'text/plain',
    );
  });

  it('copies Markdown to clipboard with temporary visual confirmation and handles failure', async () => {
    const copySpy = vi.spyOn(chatExport, 'copyTextToClipboard').mockResolvedValue(undefined);
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<ChatExportMenu title="Тема 1" messages={SAMPLE_MESSAGES} />);

    fireEvent.click(screen.getByRole('button', { name: /Експорт/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Скопіювати як Markdown' }));
    });

    expect(copySpy).toHaveBeenCalledWith(expect.stringContaining('## Помічник'));
    expect(screen.getByRole('button', { name: 'Скопійовано ✓' })).toBeInTheDocument();

    copySpy.mockRejectedValueOnce(new Error('denied'));
    fireEvent.click(screen.getByRole('button', { name: 'Скопійовано ✓' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Скопіювати як Markdown' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Не вдалося скопіювати')).toBeInTheDocument();
    });
    expect(consoleSpy).toHaveBeenCalled();
  });

  it('closes menu and invokes window.print on PDF/print action', async () => {
    vi.useFakeTimers();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    render(<ChatExportMenu title="Тема 1" messages={SAMPLE_MESSAGES} />);

    fireEvent.click(screen.getByRole('button', { name: /Експорт/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Друк / Зберегти як PDF' }));

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await act(async () => {
      vi.runAllTimers();
    });
    expect(printSpy).toHaveBeenCalledTimes(1);
  });

  it('clears copy error banner when download or print is triggered', async () => {
    vi.spyOn(chatExport, 'copyTextToClipboard').mockRejectedValue(new Error('denied'));
    vi.spyOn(chatExport, 'downloadTextFile').mockImplementation(() => {});
    vi.spyOn(window, 'print').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<ChatExportMenu title="Тема 1" messages={SAMPLE_MESSAGES} />);

    fireEvent.click(screen.getByRole('button', { name: /Експорт/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Скопіювати як Markdown' }));
    });
    expect(screen.getByText('Не вдалося скопіювати')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Експорт/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Завантажити Markdown (.md)' }));
    expect(screen.queryByText('Не вдалося скопіювати')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Експорт/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Скопіювати як Markdown' }));
    });
    expect(screen.getByText('Не вдалося скопіювати')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Експорт/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Друк / Зберегти як PDF' }));
    expect(screen.queryByText('Не вдалося скопіювати')).not.toBeInTheDocument();
  });

  it('shows alert error when downloadTextFile throws', () => {
    vi.spyOn(chatExport, 'downloadTextFile').mockImplementation(() => {
      throw new Error('Blob download failed');
    });
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<ChatExportMenu title="Тема 1" messages={SAMPLE_MESSAGES} />);

    fireEvent.click(screen.getByRole('button', { name: /Експорт/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Завантажити Markdown (.md)' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Не вдалося завантажити файл');
    expect(consoleSpy).toHaveBeenCalled();
  });

  it('shows alert error when window.print throws and cancels pending print on unmount', async () => {
    vi.useFakeTimers();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {
      throw new Error('Print blocked');
    });
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { unmount } = render(<ChatExportMenu title="Тема 1" messages={SAMPLE_MESSAGES} />);

    fireEvent.click(screen.getByRole('button', { name: /Експорт/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Друк / Зберегти як PDF' }));

    await act(async () => {
      vi.runAllTimers();
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Не вдалося відкрити друк');
    expect(consoleSpy).toHaveBeenCalled();

    printSpy.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Експорт/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Друк / Зберегти як PDF' }));
    unmount();

    await act(async () => {
      vi.runAllTimers();
    });
    expect(printSpy).not.toHaveBeenCalled();
  });
});
