// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SidebarChatItem from './SidebarChatItem';

const SAMPLE_CHAT = {
  id: 42,
  title: 'Конспект з фізики',
  workspace: 3,
  updated_at: '2026-11-26T10:00:00Z',
};

function renderItem(props = {}) {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <ul>
        <SidebarChatItem
          chat={SAMPLE_CHAT}
          onSelect={vi.fn()}
          onRename={vi.fn().mockResolvedValue({})}
          onDelete={vi.fn().mockResolvedValue(true)}
          {...props}
        />
      </ul>
    </MemoryRouter>,
  );
}

describe('SidebarChatItem', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders chat link and calls onSelect when clicked', () => {
    const onSelect = vi.fn();
    renderItem({ onSelect, nested: true });

    const link = screen.getByRole('link', { name: /Конспект з фізики/i });
    expect(link).toHaveAttribute('href', '/chat/42');
    fireEvent.click(link);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('supports inline rename save and Escape cancel', async () => {
    const onRename = vi.fn().mockResolvedValue({});
    renderItem({ onRename });

    fireEvent.click(screen.getByRole('button', { name: 'Перейменувати чат' }));
    const input = screen.getByRole('textbox', { name: 'Нова назва чату' });
    expect(input).toHaveValue('Конспект з фізики');

    fireEvent.change(input, { target: { value: 'Тимчасова назва' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Нова назва чату' })).not.toBeInTheDocument();
    expect(onRename).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Перейменувати чат' }));
    const renameInput = screen.getByRole('textbox', { name: 'Нова назва чату' });
    fireEvent.change(renameInput, { target: { value: '  Нова назва фізики  ' } });
    fireEvent.submit(renameInput.closest('form'));

    await waitFor(() => {
      expect(onRename).toHaveBeenCalledWith(42, 'Нова назва фізики');
    });
    expect(screen.queryByRole('textbox', { name: 'Нова назва чату' })).not.toBeInTheDocument();
  });

  it('skips API call when rename draft is unchanged or blank', () => {
    const onRename = vi.fn();
    renderItem({ onRename });

    fireEvent.click(screen.getByRole('button', { name: 'Перейменувати чат' }));
    const input = screen.getByRole('textbox', { name: 'Нова назва чату' });
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.submit(input.closest('form'));

    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox', { name: 'Нова назва чату' })).not.toBeInTheDocument();
  });

  it('shows inline error if rename fails', async () => {
    const onRename = vi.fn().mockRejectedValue(new Error('Помилка сервера'));
    renderItem({ onRename });

    fireEvent.click(screen.getByRole('button', { name: 'Перейменувати чат' }));
    const input = screen.getByRole('textbox', { name: 'Нова назва чату' });
    fireEvent.change(input, { target: { value: 'Інша назва' } });
    fireEvent.submit(input.closest('form'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Помилка сервера');
    expect(screen.getByRole('textbox', { name: 'Нова назва чату' })).toBeInTheDocument();
  });

  it('supports inline delete confirmation, cancel and confirm', async () => {
    const onDelete = vi.fn().mockResolvedValue(true);
    renderItem({ onDelete });

    fireEvent.click(screen.getByRole('button', { name: 'Видалити чат' }));
    expect(screen.getByText('Видалити?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Скасувати видалення' }));
    expect(screen.queryByText('Видалити?')).not.toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Видалити чат' }));
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити видалення' }));

    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledWith(SAMPLE_CHAT);
    });
  });

  it('cancels delete confirmation on Escape and renders API delete error', async () => {
    const onDelete = vi.fn().mockRejectedValue(new Error('Не вдалося видалити чат'));
    renderItem({ onDelete });

    fireEvent.click(screen.getByRole('button', { name: 'Видалити чат' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Скасувати видалення' }), {
      key: 'Escape',
    });
    expect(screen.queryByText('Видалити?')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Видалити чат' }));
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити видалення' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не вдалося видалити чат');
  });
});
