import { memo, useCallback, useEffect, useRef, useState } from 'react';
import MarkdownMessage from './MarkdownMessage';
import SourceCitations from './SourceCitations';
import { copyTextToClipboard } from '../../utils/chatExport';

/**
 * ChatMessage renders a single chat message (user or assistant)
 * including role indicators, avatars, markdown formatting,
 * document source citations, quick actions, and feedback / human handoff controls.
 *
 * @param {object} props
 * @param {object} props.message - Message entity
 * @param {string} props.message.role - 'user' | 'assistant'
 * @param {string} props.message.content - Message markdown content
 * @param {Array} [props.message.sources] - Retrieval sources
 * @param {string|number} [props.message.logId] - Feedback log ID
 * @param {string} [props.message.feedback] - Current feedback ('up'|'down')
 * @param {boolean} [props.message.needsHandoff] - Low confidence flag
 * @param {(message: object, feedback: 'up'|'down') => void} [props.onFeedback]
 * @param {(message: object) => void} [props.onRequestHandoff]
 * @param {boolean} [props.isStreaming=false]
 * @param {boolean} [props.canRegenerate=false]
 * @param {boolean} [props.canEdit=false]
 * @param {boolean} [props.actionsDisabled=false]
 * @param {() => void|Promise<void>} [props.onRegenerate]
 * @param {(nextText: string) => void|Promise<void>} [props.onEditMessage]
 */
const ChatMessage = memo(function ChatMessage({
  message,
  onFeedback,
  onRequestHandoff,
  isStreaming = false,
  canRegenerate = false,
  canEdit = false,
  actionsDisabled = false,
  onRegenerate,
  onEditMessage,
}) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const copyTimerRef = useRef(null);

  const [isEditing, setIsEditing] = useState(false);
  const [draftText, setDraftText] = useState('');
  const editTextareaRef = useRef(null);
  const editBtnRef = useRef(null);
  const shouldRestoreFocusRef = useRef(false);
  const isMountedRef = useRef(true);
  const [editError, setEditError] = useState('');

  const content = message?.content ?? '';

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopied(false);
    setCopyError('');
  }, [content, isStreaming]);

  useEffect(() => {
    if (!canEdit && isEditing) {
      setIsEditing(false);
      setEditError('');
    }
  }, [canEdit, isEditing]);

  useEffect(() => {
    if (isEditing && editTextareaRef.current) {
      editTextareaRef.current.focus();
    } else if (!isEditing && shouldRestoreFocusRef.current) {
      shouldRestoreFocusRef.current = false;
      editBtnRef.current?.focus();
    }
  }, [isEditing]);

  const handleFeedbackUp = useCallback(() => {
    try {
      Promise.resolve(onFeedback?.(message, 'up')).catch((err) => {
        console.error('Error in onFeedback handler:', err);
      });
    } catch (err) {
      console.error('Error in onFeedback handler:', err);
    }
  }, [message, onFeedback]);

  const handleFeedbackDown = useCallback(() => {
    try {
      Promise.resolve(onFeedback?.(message, 'down')).catch((err) => {
        console.error('Error in onFeedback handler:', err);
      });
    } catch (err) {
      console.error('Error in onFeedback handler:', err);
    }
  }, [message, onFeedback]);

  const handleHandoff = useCallback(() => {
    try {
      Promise.resolve(onRequestHandoff?.(message)).catch((err) => {
        console.error('Error in onRequestHandoff handler:', err);
      });
    } catch (err) {
      console.error('Error in onRequestHandoff handler:', err);
    }
  }, [message, onRequestHandoff]);

  const handleCopy = useCallback(async () => {
    if (!content.trim()) {
      return;
    }
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopyError('');
    try {
      await copyTextToClipboard(content);
      if (!isMountedRef.current) {
        return;
      }
      setCopied(true);
      copyTimerRef.current = setTimeout(() => {
        if (isMountedRef.current) {
          setCopied(false);
        }
        copyTimerRef.current = null;
      }, 2000);
    } catch (err) {
      console.error('Error copying message:', err);
      if (!isMountedRef.current) {
        return;
      }
      setCopied(false);
      setCopyError('Не вдалося скопіювати');
    }
  }, [content]);

  const handleRegenerate = useCallback(() => {
    try {
      Promise.resolve(onRegenerate?.()).catch((err) => {
        console.error('Error in onRegenerate handler:', err);
      });
    } catch (err) {
      console.error('Error in onRegenerate handler:', err);
    }
  }, [onRegenerate]);

  const startEdit = useCallback(() => {
    setDraftText(content);
    setEditError('');
    setIsEditing(true);
  }, [content]);

  const cancelEdit = useCallback(() => {
    shouldRestoreFocusRef.current = true;
    setEditError('');
    setIsEditing(false);
  }, []);

  const submitEdit = useCallback(async () => {
    const trimmed = draftText.trim();
    if (!trimmed || actionsDisabled) {
      return;
    }
    setEditError('');
    try {
      await Promise.resolve(onEditMessage?.(trimmed));
      if (isMountedRef.current) {
        setIsEditing(false);
      }
    } catch (err) {
      console.error('Error in onEditMessage handler:', err);
      if (isMountedRef.current) {
        setEditError(err?.message || 'Не вдалося надіслати відредаговане повідомлення');
      }
    }
  }, [actionsDisabled, draftText, onEditMessage]);

  const handleEditSubmit = useCallback((e) => {
    e.preventDefault();
    submitEdit();
  }, [submitEdit]);

  const handleEditKeyDown = useCallback((e) => {
    if (e.nativeEvent?.isComposing || e.isComposing || e.keyCode === 229) {
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      cancelEdit();
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitEdit();
    }
  }, [cancelEdit, submitEdit]);

  if (!message) {
    return null;
  }

  const role = message.role || 'user';
  const isAssistant = role === 'assistant';
  const hasContent = content.trim().length > 0;
  const isPendingAssistant = isAssistant && isStreaming && !hasContent;

  if (isAssistant) {
    const showAssistantActions = !isStreaming
      && (hasContent || canRegenerate || message.needsHandoff || message.logId);

    return (
      <div className="chat-message-row chat-message-row--assistant">
        <img
          src="/zrozumilo-assistant.png"
          alt="Помічник"
          className="chat-message__avatar"
          width={28}
          height={28}
        />
        {isPendingAssistant ? (
          <div className="chat-typing" role="status" aria-label="Помічник друкує">
            <span aria-hidden="true" />
            <span aria-hidden="true" />
            <span aria-hidden="true" />
          </div>
        ) : (
          <div className="chat-message chat-message--assistant">
            <div className="chat-message__role">Помічник</div>
            <div className="chat-message__content">
              <MarkdownMessage content={content} isStreaming={isStreaming} />
            </div>

            {Array.isArray(message.sources) && message.sources.length > 0 && (
              <SourceCitations sources={message.sources} />
            )}

            {showAssistantActions && (
              <div className="chat-feedback">
                {message.needsHandoff && (
                  <span className="chat-feedback__hint">
                    Низька впевненість — можна звернутися до підтримки
                  </span>
                )}
                {hasContent && (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={handleCopy}
                    aria-label="Скопіювати відповідь"
                  >
                    {copied ? 'Скопійовано ✓' : 'Копіювати'}
                  </button>
                )}
                {canRegenerate && (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={handleRegenerate}
                    disabled={actionsDisabled}
                    aria-label="Перегенерувати відповідь"
                  >
                    Перегенерувати
                  </button>
                )}
                {message.logId && (
                  <>
                    <button
                      type="button"
                      className={`btn btn--ghost btn--sm${message.feedback === 'up' ? ' is-active' : ''}`}
                      onClick={handleFeedbackUp}
                      aria-label="Корисна відповідь"
                      aria-pressed={message.feedback === 'up'}
                    >
                      👍
                    </button>
                    <button
                      type="button"
                      className={`btn btn--ghost btn--sm${message.feedback === 'down' ? ' is-active' : ''}`}
                      onClick={handleFeedbackDown}
                      aria-label="Некорисна відповідь"
                      aria-pressed={message.feedback === 'down'}
                    >
                      👎
                    </button>
                    {!message.needsHandoff && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={handleHandoff}
                        aria-label="Запросити допомогу людини"
                      >
                        До людини
                      </button>
                    )}
                  </>
                )}
                <span
                  className="chat-feedback__status"
                  role="status"
                  aria-live="polite"
                >
                  {copyError}
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="chat-message-row chat-message-row--user">
      <div className="chat-message chat-message--user">
        <div className="chat-message__role">Ви</div>
        {isEditing ? (
          <form className="chat-message__edit-form" onSubmit={handleEditSubmit}>
            <textarea
              ref={editTextareaRef}
              className="chat-message__edit-textarea"
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              onKeyDown={handleEditKeyDown}
              maxLength={16000}
              rows={3}
              aria-label="Редагувати текст повідомлення"
              disabled={actionsDisabled}
            />
            {editError && (
              <span className="chat-message__edit-error" role="alert">
                {editError}
              </span>
            )}
            <div className="chat-message__edit-actions">
              <button
                type="submit"
                className="btn btn--primary btn--sm"
                disabled={actionsDisabled || !draftText.trim()}
              >
                Надіслати
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={cancelEdit}
                disabled={actionsDisabled}
              >
                Скасувати
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="chat-message__content">
              <MarkdownMessage content={content} isStreaming={false} />
            </div>
            {canEdit && (
              <div className="chat-message__actions">
                <button
                  ref={editBtnRef}
                  type="button"
                  className="chat-message__edit-btn"
                  onClick={startEdit}
                  disabled={actionsDisabled}
                  aria-label="Редагувати повідомлення"
                >
                  Редагувати
                </button>
              </div>
            )}
          </>
        )}
      </div>
      <div
        className="chat-message__avatar chat-message__avatar--user"
        aria-label="Користувач"
      >
        U
      </div>
    </div>
  );
});

export default ChatMessage;
