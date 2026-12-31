import { useEffect, useRef } from 'react';

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export function getFocusableElements(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true',
  );
}

/**
 * Wraps Tab/Shift+Tab focus within `container`, focusing `container` if empty.
 *
 * @param {KeyboardEvent} event
 * @param {HTMLElement | null} container
 * @param {{ preventScroll?: boolean }} [options]
 */
export function trapFocusWithin(event, container, { preventScroll = false } = {}) {
  if (!container) {
    return;
  }

  const elements = getFocusableElements(container);
  const focusTarget = (el) => {
    if (preventScroll) {
      el.focus({ preventScroll: true });
    } else {
      el.focus();
    }
  };

  if (elements.length === 0) {
    event.preventDefault();
    focusTarget(container);
    return;
  }

  const first = elements[0];
  const last = elements[elements.length - 1];
  const active = document.activeElement;
  const isFocusableInside = active !== container
    && container.contains(active)
    && elements.includes(active);

  if (event.shiftKey) {
    if (!isFocusableInside || active === first) {
      event.preventDefault();
      focusTarget(last);
    }
    return;
  }

  if (!isFocusableInside || active === last) {
    event.preventDefault();
    focusTarget(first);
  }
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

    let rafId = null;
    if (!container.contains(document.activeElement) && typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const targetContainer = containerRef?.current;
        if (!targetContainer || targetContainer.contains(document.activeElement)) {
          return;
        }
        const nextFocusable = getFocusableElements(targetContainer);
        if (nextFocusable.length > 0) {
          nextFocusable[0].focus();
        } else if (typeof targetContainer.focus === 'function') {
          targetContainer.focus();
        }
      });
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

      trapFocusWithin(event, containerRef?.current);
    };

    const handleFocusIn = (event) => {
      const targetContainer = containerRef?.current;
      if (!targetContainer || targetContainer.contains(event.target)) {
        return;
      }
      const nextFocusable = getFocusableElements(targetContainer);
      if (nextFocusable.length > 0) {
        nextFocusable[0].focus();
      } else if (typeof targetContainer.focus === 'function') {
        targetContainer.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('focusin', handleFocusIn);

    return () => {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('focusin', handleFocusIn);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && typeof prev.focus === 'function') {
        prev.focus();
      }
    };
  }, [isOpen, containerRef]);
}

export default useDialogFocusTrap;
