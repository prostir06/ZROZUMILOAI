import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusableElements(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true',
  );
}

/**
 * Traps Tab/Shift+Tab focus inside a dialog/drawer container while open,
 * closes on Escape, moves initial focus into the container, and restores
 * focus to the previously focused element on close.
 *
 * @param {object} params
 * @param {boolean} params.isOpen
 * @param {React.RefObject<HTMLElement>} params.containerRef
 * @param {() => void} [params.onClose]
 */
export function useDialogFocusTrap({ isOpen, containerRef, onClose }) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const previousFocusRef = useRef(null);

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') {
      return undefined;
    }

    const container = containerRef?.current;
    if (!container) {
      return undefined;
    }

    previousFocusRef.current = document.activeElement;

    const focusable = getFocusableElements(container);
    if (!container.contains(document.activeElement)) {
      if (focusable.length > 0) {
        focusable[0].focus();
      } else if (typeof container.focus === 'function') {
        container.focus();
      }
    }

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }

      if (event.key !== 'Tab') {
        return;
      }

      const currentContainer = containerRef?.current;
      if (!currentContainer) {
        return;
      }

      const elements = getFocusableElements(currentContainer);
      if (elements.length === 0) {
        event.preventDefault();
        return;
      }

      const first = elements[0];
      const last = elements[elements.length - 1];

      if (event.shiftKey) {
        if (document.activeElement === first || !currentContainer.contains(document.activeElement)) {
          event.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !currentContainer.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && typeof prev.focus === 'function') {
        prev.focus();
      }
    };
  }, [isOpen, containerRef]);
}

export default useDialogFocusTrap;
