import { useEffect, useRef, useState } from 'react';
import {
  buildExportFilename,
  copyTextToClipboard,
  downloadTextFile,
  formatChatAsMarkdown,
  formatChatAsText,
  hasExportableMessages,
} from '../../utils/chatExport';

const COPY_FEEDBACK_MS = 2000;

/**
 * Меню експорту поточного веб-діалогу: .md, .txt, буфер обміну та друк/PDF.
 */
export default function ChatExportMenu({
  title = 'Новий чат',
  workspaceName = '',
  modelName = '',
  messages = [],
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [srStatus, setSrStatus] = useState('');
  const containerRef = useRef(null);
  const copyTimerRef = useRef(null);
  const printRafRef = useRef(null);
  const printTimerRef = useRef(null);
  const isMountedRef = useRef(true);

  const isDisabled = disabled || !hasExportableMessages(messages);

  useEffect(() => {
    if (isDisabled && open) {
      setOpen(false);
    }
  }, [isDisabled, open]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      if (printRafRef.current && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(printRafRef.current);
      }
      if (printTimerRef.current) {
        clearTimeout(printTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const handleMouseDown = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const buildPayload = () => ({
    title,
    workspaceName,
    modelName,
    messages,
    exportedAt: new Date(),
  });

  const handleDownload = (formatFn, extension, mimeType) => {
    try {
      const payload = buildPayload();
      const content = formatFn(payload);
      const filename = buildExportFilename(title, extension, payload.exportedAt);
      downloadTextFile(content, filename, mimeType);
      setCopyError('');
      setOpen(false);
    } catch (err) {
      console.error('Failed to download conversation:', err);
      setCopyError('Не вдалося завантажити файл');
      setOpen(false);
    }
  };

  const handleCopyMarkdown = async () => {
    const content = formatChatAsMarkdown(buildPayload());
    setCopyError('');
    setOpen(false);
    try {
      await copyTextToClipboard(content);
      if (!isMountedRef.current) return;
      setCopied(true);
      setSrStatus('Діалог скопійовано як Markdown');
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        if (!isMountedRef.current) return;
        setCopied(false);
        setSrStatus('');
      }, COPY_FEEDBACK_MS);
    } catch (err) {
      console.error('Failed to copy conversation:', err);
      setCopied(false);
      setCopyError('Не вдалося скопіювати');
      setSrStatus('');
    }
  };

  const handlePrint = () => {
    setCopyError('');
    setOpen(false);
    if (printRafRef.current && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(printRafRef.current);
      printRafRef.current = null;
    }
    if (printTimerRef.current) {
      clearTimeout(printTimerRef.current);
      printTimerRef.current = null;
    }
    const runPrint = () => {
      printTimerRef.current = null;
      if (typeof window !== 'undefined' && typeof window.print === 'function') {
        try {
          window.print();
        } catch (err) {
          console.error('Failed to print conversation:', err);
          setCopyError('Не вдалося відкрити друк');
        }
      }
    };
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      printRafRef.current = window.requestAnimationFrame(() => {
        printRafRef.current = null;
        printTimerRef.current = setTimeout(runPrint, 0);
      });
    } else {
      printTimerRef.current = setTimeout(runPrint, 0);
    }
  };

  return (
    <div className="dropdown chat-export" ref={containerRef}>
      <button
        type="button"
        className="btn btn--ghost"
        disabled={isDisabled}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((prev) => !prev)}
      >
        {copied ? 'Скопійовано ✓' : 'Експорт ▾'}
      </button>

      {open && (
        <div className="dropdown__menu chat-export__menu" role="menu">
          <button
            type="button"
            className="dropdown__item"
            role="menuitem"
            onClick={() => handleDownload(formatChatAsMarkdown, 'md', 'text/markdown')}
          >
            Завантажити Markdown (.md)
          </button>
          <button
            type="button"
            className="dropdown__item"
            role="menuitem"
            onClick={() => handleDownload(formatChatAsText, 'txt', 'text/plain')}
          >
            Завантажити текст (.txt)
          </button>
          <button
            type="button"
            className="dropdown__item"
            role="menuitem"
            onClick={handleCopyMarkdown}
          >
            Скопіювати як Markdown
          </button>
          <button
            type="button"
            className="dropdown__item"
            role="menuitem"
            onClick={handlePrint}
          >
            Друк / Зберегти як PDF
          </button>
        </div>
      )}

      {copyError && (
        <span className="chat-export__error" role="alert">
          {copyError}
        </span>
      )}

      <span className="chat-export__sr-status" role="status" aria-live="polite">
        {srStatus}
      </span>
    </div>
  );
}
