import { useEffect, useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { formatChatDate } from '../utils/chat';

function SidebarChatItem({
  chat,
  nested = false,
  onSelect,
  onRename,
  onTogglePin,
  onDelete,
  asListItem = true,
}) {
  const [mode, setMode] = useState('idle');
  const [draftTitle, setDraftTitle] = useState(chat.title || '');
  const [submitting, setSubmitting] = useState(false);
  const [pinning, setPinning] = useState(false);
  const [actionError, setActionError] = useState('');

  const prevModeRef = useRef('idle');
  const inputRef = useRef(null);
  const cancelBtnRef = useRef(null);
  const renameBtnRef = useRef(null);
  const deleteBtnRef = useRef(null);

  useEffect(() => {
    const prevMode = prevModeRef.current;
    prevModeRef.current = mode;

    if (mode === 'rename' && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    } else if (mode === 'confirm-delete' && cancelBtnRef.current) {
      cancelBtnRef.current.focus();
    } else if (mode === 'idle' && prevMode === 'rename' && renameBtnRef.current) {
      renameBtnRef.current.focus();
    } else if (mode === 'idle' && prevMode === 'confirm-delete' && deleteBtnRef.current) {
      deleteBtnRef.current.focus();
    }
  }, [mode]);

  const openRename = (event) => {
    event.preventDefault();
    event.stopPropagation();
    setDraftTitle(chat.title || '');
    setActionError('');
    setMode('rename');
  };

  const openDeleteConfirm = (event) => {
    event.preventDefault();
    event.stopPropagation();
    setActionError('');
    setMode('confirm-delete');
  };

  const cancelMode = () => {
    if (submitting) return;
    setActionError('');
    setMode('idle');
  };

  const handleRenameSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;

    const trimmed = draftTitle.trim().slice(0, 200);
    if (!trimmed || trimmed === (chat.title || '').trim()) {
      setActionError('');
      setMode('idle');
      return;
    }

    setSubmitting(true);
    setActionError('');
    try {
      await onRename(chat.id, trimmed);
      setMode('idle');
    } catch (err) {
      setActionError(err?.message || 'Не вдалося перейменувати чат');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (submitting) return;
    setSubmitting(true);
    setActionError('');
    try {
      await onDelete(chat);
    } catch (err) {
      setActionError(err?.message || 'Не вдалося видалити чат');
    } finally {
      setSubmitting(false);
    }
  };

  const Wrapper = asListItem ? 'li' : 'div';
  const rowClass = `sidebar__chat-row${nested ? ' sidebar__chat-row--nested' : ''}${chat.is_pinned ? ' sidebar__chat-row--pinned' : ''}`;

  const content = (
    <>
      {mode === 'rename' && (
        <form
          className={`sidebar__chat-rename${nested ? ' sidebar__chat-rename--nested' : ''}`}
          onSubmit={handleRenameSubmit}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              cancelMode();
            }
          }}
        >
          <input
            ref={inputRef}
            type="text"
            className="sidebar__chat-rename-input"
            value={draftTitle}
            maxLength={200}
            aria-label="Нова назва чату"
            disabled={submitting}
            onChange={(e) => setDraftTitle(e.target.value)}
          />
          <button
            type="submit"
            className="sidebar__chat-action-btn"
            aria-label="Зберегти назву"
            title="Зберегти"
            disabled={submitting}
          >
            ✓
          </button>
          <button
            type="button"
            className="sidebar__chat-action-btn"
            aria-label="Скасувати перейменування"
            title="Скасувати"
            disabled={submitting}
            onClick={cancelMode}
          >
            ×
          </button>
        </form>
      )}

      {mode === 'confirm-delete' && (
        <div
          className={`sidebar__chat-confirm${nested ? ' sidebar__chat-confirm--nested' : ''}`}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              cancelMode();
            }
          }}
        >
          <span className="sidebar__chat-confirm-label">Видалити?</span>
          <div className="sidebar__chat-confirm-buttons">
            <button
              type="button"
              className="sidebar__chat-confirm-btn sidebar__chat-confirm-btn--danger"
              aria-label="Підтвердити видалення"
              disabled={submitting}
              onClick={handleDeleteConfirm}
            >
              Так
            </button>
            <button
              ref={cancelBtnRef}
              type="button"
              className="sidebar__chat-confirm-btn"
              aria-label="Скасувати видалення"
              disabled={submitting}
              onClick={cancelMode}
            >
              Ні
            </button>
          </div>
        </div>
      )}

      {mode === 'idle' && (
        <div className={rowClass}>
          <NavLink
            to={`/chat/${chat.id}`}
            className={`sidebar__chat-link${nested ? ' sidebar__chat-link--nested' : ''}`}
            onClick={onSelect}
            title={chat.title}
          >
            <span className="sidebar__chat-title">{chat.title}</span>
            <span className="sidebar__chat-meta">
              {formatChatDate(chat.updated_at)}
            </span>
          </NavLink>
          <div className="sidebar__chat-actions">
            {onTogglePin && (
              <button
                type="button"
                className={`sidebar__chat-action-btn${chat.is_pinned ? ' sidebar__chat-action-btn--pinned' : ''}`}
                aria-label={chat.is_pinned ? 'Відкріпити чат' : 'Закріпити чат'}
                aria-pressed={Boolean(chat.is_pinned)}
                title={chat.is_pinned ? 'Відкріпити' : 'Закріпити'}
                disabled={pinning || submitting}
                onClick={async (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (pinning || submitting) return;
                  setPinning(true);
                  setActionError('');
                  try {
                    await onTogglePin(chat);
                  } catch (err) {
                    setActionError(err?.message || 'Не вдалося оновити закріплення');
                  } finally {
                    setPinning(false);
                  }
                }}
              >
                📌
              </button>
            )}
            <button
              ref={renameBtnRef}
              type="button"
              className="sidebar__chat-action-btn"
              aria-label="Перейменувати чат"
              title="Перейменувати"
              onClick={openRename}
            >
              ✎
            </button>
            <button
              ref={deleteBtnRef}
              type="button"
              className="sidebar__chat-action-btn sidebar__chat-action-btn--danger"
              aria-label="Видалити чат"
              title="Видалити"
              onClick={openDeleteConfirm}
            >
              ×
            </button>
          </div>
        </div>
      )}

      {actionError && (
        <p
          className={`sidebar__chat-error${nested ? ' sidebar__chat-error--nested' : ''}`}
          role="alert"
        >
          {actionError}
        </p>
      )}
    </>
  );

  return <Wrapper className="sidebar__chat-item">{content}</Wrapper>;
}

export default SidebarChatItem;
