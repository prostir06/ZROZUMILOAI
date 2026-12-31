import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { useDialogFocusTrap } from '../../hooks/useDialogFocusTrap';

/**
 * Quick modal to answer a Knowledge Gap by uploading a markdown FAQ snippet to RAG,
 * optionally adding a Golden QA case, and marking the gap as resolved.
 */
export default function QuickGapAnswerModal({
  gap,
  workspaceId,
  onClose,
  onSaved,
}) {
  const modalRef = useRef(null);
  const mountedRef = useRef(true);
  const [answer, setAnswer] = useState('');
  const [addGolden, setAddGolden] = useState(true);
  const [keyword, setKeyword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setAnswer('');
    setAddGolden(true);
    setKeyword('');
    setError('');
  }, [gap?.id]);

  useDialogFocusTrap({
    isOpen: Boolean(gap),
    containerRef: modalRef,
    onClose: saving ? undefined : onClose,
  });

  if (!gap) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmed = answer.trim();
    if (!trimmed || !workspaceId || saving) return;

    setSaving(true);
    setError('');
    try {
      const filename = `faq-gap-${gap.id}.md`;
      const markdown = `# ${gap.prompt}\n\n${trimmed}\n`;
      const file = new File([markdown], filename, { type: 'text/markdown' });
      await api.uploadWorkspaceDocument(workspaceId, file);

      if (addGolden) {
        const expectedKeyword = keyword.trim() || trimmed.split(/\s+/).slice(0, 4).join(' ').slice(0, 80);
        await api.createWorkspaceGoldenCase(workspaceId, {
          question: gap.prompt,
          expected_document: filename,
          expected_keyword: expectedKeyword,
        });
      }

      await api.resolveKnowledgeGap(workspaceId, gap.id, true);
      if (!mountedRef.current) return;
      onSaved?.(gap);
      onClose?.();
    } catch (err) {
      console.error('Failed to save quick gap answer:', err);
      if (mountedRef.current) {
        setError(err?.message || 'Не вдалося зберегти відповідь у RAG');
      }
    } finally {
      if (mountedRef.current) {
        setSaving(false);
      }
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={saving ? undefined : onClose}>
      <div
        ref={modalRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-gap-modal-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal__header">
          <h3 id="quick-gap-modal-title" className="modal__title">
            Додати відповідь у RAG + Golden QA
          </h3>
          <button
            type="button"
            className="modal__close"
            aria-label="Закрити"
            onClick={onClose}
            disabled={saving}
          >
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal__body form">
          <div className="form__group">
            <span className="form__group-label">Питання студента</span>
            <p className="chat-detail__text">{gap.prompt}</p>
          </div>

          <div className="form__group">
            <label htmlFor="quick_gap_answer">Еталонна відповідь (буде проіндексована у RAG)</label>
            <textarea
              id="quick_gap_answer"
              rows={5}
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              placeholder="Напишіть чітку та повну відповідь для бази знань..."
              required
              disabled={saving}
            />
          </div>

          <label className="checkbox">
            <input
              type="checkbox"
              checked={addGolden}
              onChange={(e) => setAddGolden(e.target.checked)}
              disabled={saving}
            />
            Додати також у Golden QA для регресійної перевірки
          </label>

          {addGolden && (
            <div className="form__group">
              <label htmlFor="quick_gap_keyword">Ключове слово для Golden QA (опційно)</label>
              <input
                id="quick_gap_keyword"
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="Автоматично з перших слів відповіді"
                maxLength={255}
                disabled={saving}
              />
            </div>
          )}

          {error && <div className="alert alert--error" role="alert">{error}</div>}

          <div className="form__actions">
            <button type="submit" className="btn btn--primary" disabled={saving || !answer.trim()}>
              {saving ? 'Збереження…' : 'Зберегти та вирішити'}
            </button>
            <button type="button" className="btn btn--ghost" onClick={onClose} disabled={saving}>
              Скасувати
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
