// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { useRef, useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useDialogFocusTrap } from './useDialogFocusTrap';

function DialogHarness({ onEscapeClose }) {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef(null);

  useDialogFocusTrap({
    isOpen: open,
    containerRef: dialogRef,
    onClose: () => {
      onEscapeClose?.();
      setOpen(false);
    },
  });

  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Відкрити
      </button>
      {open && (
        <div ref={dialogRef} role="dialog" tabIndex={-1}>
          <button type="button">Перша кнопка</button>
          <button type="button" onClick={() => setOpen(false)}>
            Закрити
          </button>
        </div>
      )}
    </div>
  );
}

describe('useDialogFocusTrap', () => {
  afterEach(() => {
    cleanup();
  });

  it('moves initial focus into dialog, wraps Tab/Shift+Tab, closes on Escape, and restores focus', () => {
    const onEscapeClose = vi.fn();
    render(<DialogHarness onEscapeClose={onEscapeClose} />);

    const trigger = screen.getByRole('button', { name: 'Відкрити' });
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);

    const firstBtn = screen.getByRole('button', { name: 'Перша кнопка' });
    const closeBtn = screen.getByRole('button', { name: 'Закрити' });
    expect(document.activeElement).toBe(firstBtn);

    closeBtn.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(firstBtn);

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(closeBtn);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onEscapeClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });
});
