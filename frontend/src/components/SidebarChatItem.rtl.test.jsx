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
    let input = screen.getByRole('textbox', { name: 'Нова назва чату' });
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute('maxLength', '200');
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.submit(input.closest('form'));

    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox', { name: 'Нова назва чату' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Перейменувати чат' }));
    input = screen.getByRole('textbox', { name: 'Нова назва чату' });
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

  it('supports asListItem={false}, Escape from rename actions, and disables controls while submitting', async () => {
    let resolveDelete;
    const onDelete = vi.fn(() => new Promise((resolve) => { resolveDelete = resolve; }));

    render(
      <MemoryRouter initialEntries={['/']}>
        <SidebarChatItem
          chat={SAMPLE_CHAT}
          nested
          asListItem={false}
          onSelect={vi.fn()}
          onRename={vi.fn().mockResolvedValue({})}
          onDelete={onDelete}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Перейменувати чат' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Зберегти назву' }), { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Нова назва чату' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Перейменувати чат' })).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Видалити чат' }));
    const cancelBtn = screen.getByRole('button', { name: 'Скасувати видалення' });
    expect(cancelBtn).toHaveFocus();

    fireEvent.click(cancelBtn);
    expect(screen.getByRole('button', { name: 'Видалити чат' })).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Видалити чат' }));
    const pendingConfirmBtn = screen.getByRole('button', { name: 'Підтвердити видалення' });
    const pendingCancelBtn = screen.getByRole('button', { name: 'Скасувати видалення' });
    fireEvent.click(pendingConfirmBtn);
    expect(pendingConfirmBtn).toBeDisabled();
    expect(pendingCancelBtn).toBeDisabled();

    resolveDelete(true);
    await waitFor(() => expect(pendingConfirmBtn).not.toBeDisabled());
  });

  it('renders pin toggle button with aria-pressed and calls onTogglePin(chat)', () => {
    const onTogglePin = vi.fn();
    const onSelect = vi.fn();
    const { rerender } = render(
      <MemoryRouter initialEntries={['/']}>
        <ul>
          <SidebarChatItem
            chat={{ ...SAMPLE_CHAT, is_pinned: false }}
            onSelect={onSelect}
            onRename={vi.fn().mockResolvedValue({})}
            onTogglePin={onTogglePin}
            onDelete={vi.fn().mockResolvedValue(true)}
          />
        </ul>
      </MemoryRouter>,
    );

    const pinBtn = screen.getByRole('button', { name: 'Закріпити чат' });
    expect(pinBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(pinBtn);
    expect(onTogglePin).toHaveBeenCalledWith({ ...SAMPLE_CHAT, is_pinned: false });
    expect(onSelect).not.toHaveBeenCalled();

    rerender(
      <MemoryRouter initialEntries={['/']}>
        <ul>
          <SidebarChatItem
            chat={{ ...SAMPLE_CHAT, is_pinned: true }}
            onSelect={onSelect}
            onRename={vi.fn().mockResolvedValue({})}
            onTogglePin={onTogglePin}
            onDelete={vi.fn().mockResolvedValue(true)}
          />
        </ul>
      </MemoryRouter>,
    );

    const unpinBtn = screen.getByRole('button', { name: 'Відкріпити чат' });
    expect(unpinBtn).toHaveAttribute('aria-pressed', 'true');
    expect(unpinBtn.closest('.sidebar__chat-row')).toHaveClass('sidebar__chat-row--pinned');
  });

  it('disables pin button while pending and shows error alert when onTogglePin rejects', async () => {
    let rejectPin;
    const onTogglePin = vi.fn().mockImplementation(
      () => new Promise((_resolve, reject) => {
        rejectPin = reject;
      }),
    );

    render(
      <MemoryRouter initialEntries={['/']}>
        <ul>
          <SidebarChatItem
            chat={{ ...SAMPLE_CHAT, is_pinned: false }}
            onSelect={vi.fn()}
            onRename={vi.fn().mockResolvedValue({})}
            onTogglePin={onTogglePin}
            onDelete={vi.fn().mockResolvedValue(true)}
          />
        </ul>
      </MemoryRouter>,
    );

    const pinBtn = screen.getByRole('button', { name: 'Закріпити чат' });
    fireEvent.click(pinBtn);
    expect(pinBtn).toBeDisabled();

    fireEvent.click(pinBtn);
    expect(onTogglePin).toHaveBeenCalledTimes(1);

    rejectPin(new Error('Pin failed'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Pin failed');
    expect(pinBtn).toBeEnabled();
  });
});
