import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import useDialogFocusTrap from '../../hooks/useDialogFocusTrap';
import { ChannelBadge } from './WorkspaceChatsTable';

/**
 * Модальне вікно перегляду повного діалогу з можливістю 1-кліком
 * додати запитання до Golden QA Set відповідного workspace.
 */
export default function WorkspaceChatDetailModal({ log, workspaces = [], onClose }) {
  const modalRef = useRef(null);
  const activeLogIdRef = useRef(log?.id);
  const inFlightRef = useRef(false);
  const [addingGolden, setAddingGolden] = useState(false);
  const [goldenStatus, setGoldenStatus] = useState('');
  const [goldenError, setGoldenError] = useState('');
  const [expectedKeyword, setExpectedKeyword] = useState('');

  useDialogFocusTrap({ isOpen: Boolean(log), containerRef: modalRef, onClose });

  useEffect(() => {
    activeLogIdRef.current = log?.id;
    inFlightRef.current = false;
    setAddingGolden(false);
    setGoldenStatus('');
    setGoldenError('');
    setExpectedKeyword('');
  }, [log?.id]);

  if (!log) {
    return null;
  }

  const resolvedWorkspaceId =
    log.workspace_id
    ?? (log.workspace ? workspaces.find((ws) => ws.name === log.workspace)?.id : null)
    ?? null;

  const handleAddGolden = async () => {
    if (!resolvedWorkspaceId || !log.prompt?.trim() || inFlightRef.current || addingGolden || goldenStatus) {
      return;
    }
    const submittedLogId = log.id;
    inFlightRef.current = true;
    setAddingGolden(true);
    setGoldenError('');
    setGoldenStatus('');
    try {
      await api.createWorkspaceGoldenCase(resolvedWorkspaceId, {
        question: log.prompt.trim().slice(0, 1000),
        expected_keyword: expectedKeyword.trim().slice(0, 255),
      });
      if (activeLogIdRef.current === submittedLogId) {
        setGoldenStatus('Додано до Golden QA Set ✓');
      }
    } catch (err) {
      console.error('Failed to add question to Golden QA:', err);
      if (activeLogIdRef.current === submittedLogId) {
        setGoldenError(err.message || 'Не вдалося додати до Golden QA');
      }
    } finally {
      inFlightRef.current = false;
      if (activeLogIdRef.current === submittedLogId) {
        setAddingGolden(false);
      }
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={modalRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="chat-detail-modal-title"
        tabIndex={-1}
      >
        <div className="modal__header">
          <div>
            <h3 id="chat-detail-modal-title" className="modal__title">
              Деталі діалогу #{log.id}
            </h3>
            <p className="text-muted chat-detail__meta">
              {log.sent_by} · <ChannelBadge channel={log.channel} /> · {log.workspace} · {log.sent_at}
            </p>
          </div>
          <button
            type="button"
            className="modal__close"
            aria-label="Закрити деталі діалогу"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="modal__body">
          <div className="form__group">
            <span className="form__group-label">Запитання користувача (Prompt)</span>
            <pre className="chat-detail__text">
              {log.prompt || '—'}
            </pre>
          </div>

          <div className="form__group">
            <span className="form__group-label">Відповідь асистента (Response)</span>
            <pre className="chat-detail__text">
              {log.response || '—'}
            </pre>
          </div>

          {resolvedWorkspaceId && log.prompt?.trim() && (
            <div className="form__group">
              <label htmlFor="golden-expected-keyword" className="form__group-label">
                Очікуване ключове слово для Golden QA (необов&apos;язково)
              </label>
              <input
                id="golden-expected-keyword"
                type="text"
                className="input"
                maxLength={255}
                value={expectedKeyword}
                onChange={(e) => setExpectedKeyword(e.target.value)}
                placeholder="Наприклад: сертифікат"
              />
            </div>
          )}

          {goldenError && (
            <div className="alert alert--error" role="alert">
              {goldenError}
            </div>
          )}
          {goldenStatus && (
            <div className="alert alert--success" role="status">
              {goldenStatus}
            </div>
          )}
        </div>

        <div className="modal__footer">
          {resolvedWorkspaceId && log.prompt?.trim() && (
            <button
              type="button"
              className="btn btn--primary"
              disabled={addingGolden || Boolean(goldenStatus)}
              onClick={handleAddGolden}
            >
              {addingGolden
                ? 'Додавання...'
                : goldenStatus
                  ? 'У Golden QA ✓'
                  : 'Додати в Golden QA'}
            </button>
          )}
          <button type="button" className="btn btn--secondary" onClick={onClose}>
            Закрити
          </button>
        </div>
      </div>
    </div>
  );
}
