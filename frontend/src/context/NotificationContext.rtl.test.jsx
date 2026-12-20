// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotificationProvider, useNotifications } from './NotificationContext';

function NotificationHarness() {
  const { confirm, notify } = useNotifications();
  const [result, setResult] = useState('pending');

  return (
    <div>
      <button
        type="button"
        onClick={async () => {
          const accepted = await confirm({
            title: 'Видалити запис',
            message: 'Ви впевнені?',
            confirmLabel: 'Так, видалити',
            cancelLabel: 'Ні',
          });
          setResult(accepted ? 'accepted' : 'cancelled');
        }}
      >
        Запитати
      </button>
      <button type="button" onClick={() => notify.error('Сталася помилка')}>
        Помилка
      </button>
      <span data-testid="confirm-result">{result}</span>
    </div>
  );
}

describe('NotificationProvider (Toast + ConfirmDialog)', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('confirm opens alertdialog, resolves true/false on buttons and Escape, and restores focus', async () => {
    render(
      <NotificationProvider>
        <NotificationHarness />
      </NotificationProvider>,
    );

    const trigger = screen.getByRole('button', { name: 'Запитати' });
    trigger.focus();

    await act(async () => {
      fireEvent.click(trigger);
    });
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByText('Ви впевнені?')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Так, видалити' }));
    });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('confirm-result')).toHaveTextContent('accepted');
    expect(document.activeElement).toBe(trigger);

    await act(async () => {
      fireEvent.click(trigger);
    });
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();

    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('confirm-result')).toHaveTextContent('cancelled');
  });

  it('notify.error renders alert toast, supports manual dismiss and auto-dismiss', () => {
    vi.useFakeTimers();
    render(
      <NotificationProvider>
        <NotificationHarness />
      </NotificationProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Помилка' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Сталася помилка');

    fireEvent.click(screen.getByRole('button', { name: 'Закрити сповіщення' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Помилка' }));
    expect(screen.getByRole('alert')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
