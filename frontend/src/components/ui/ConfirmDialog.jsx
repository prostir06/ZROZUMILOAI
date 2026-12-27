import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocusTrap } from '../../hooks/useDialogFocusTrap';

/**
 * Accessible confirmation modal replacing blocking window.confirm().
 */
export default function ConfirmDialog({ state, onResolve }) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const descId = useId();
  const isOpen = Boolean(state);

  useDialogFocusTrap({
    isOpen,
    containerRef: dialogRef,
    onClose: () => onResolve(false),
  });

  if (!isOpen || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      className="confirm-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onResolve(false);
        }
      }}
    >
      <div
        ref={dialogRef}
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={state.message ? descId : undefined}
        tabIndex={-1}
      >
        <h3 id={titleId} className="confirm-dialog__title">
          {state.title}
        </h3>
        {state.message && (
          <p id={descId} className="confirm-dialog__message">
            {state.message}
          </p>
        )}
        <div className="confirm-dialog__actions">
          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => onResolve(false)}
          >
            {state.cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${state.danger ? 'btn--danger' : 'btn--primary'}`}
            onClick={() => onResolve(true)}
          >
            {state.confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
