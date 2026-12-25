import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { compiler } from 'markdown-to-jsx';
import { safeCopyToClipboard } from '../../utils/clipboard.js';
import '../../styles/markdown.css';

/**
 * Recursively extracts plain text from React nodes / children.
 */
function extractText(node) {
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (!node) return '';
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (node.props && node.props.children) return extractText(node.props.children);
  return '';
}

/**
 * Custom link component ensuring safe opening in new tab.
 */
function SafeLink({ href = '', children, ...props }) {
  const isSafe = typeof href === 'string' && /^https?:\/\/|^\/(?!\/)|^mailto:|^tel:|^#/i.test(href);
  const safeHref = isSafe ? href : '#';

  return (
    <a
      href={safeHref}
      {...props}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  );
}

function SafeImage({ src = '', alt = '' }) {
  const value = String(src || '').trim();
  const isLocal = /^\/(?!\/)|^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(value);
  if (isLocal) {
    return <img src={value} alt={alt} referrerPolicy="no-referrer" loading="lazy" />;
  }
  return <SafeLink href={value}>{alt || value}</SafeLink>;
}

/**
 * Safely copy text to clipboard with error logging.
 */
export async function copyToClipboard(text) {
  return safeCopyToClipboard(text, 'Failed to copy code to clipboard:');
}

/**
 * Custom pre / code block component with language badge and copy-to-clipboard button.
 */
function CodeBlock({ children, ...props }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef(null);

  let language = '';
  const child = React.isValidElement(children) ? children : null;
  if (child && child.props && typeof child.props.className === 'string') {
    const match = child.props.className.match(/lang(?:uage)?-([\w-]+)/);
    if (match) {
      language = match[1];
    }
  }

  const codeText = extractText(children);

  const handleCopy = useCallback(async () => {
    const ok = await copyToClipboard(codeText);
    if (ok) {
      setCopied(true);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        setCopied(false);
      }, 2000);
    }
  }, [codeText]);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  return (
    <div className="code-block-wrapper">
      <div className="code-block-header">
        <span className="code-block-lang">{language || 'code'}</span>
        <button
          type="button"
          className={`code-copy-btn${copied ? ' is-copied' : ''}`}
          onClick={handleCopy}
          aria-label={copied ? 'Скопійовано' : 'Копіювати код'}
        >
          {copied ? 'Скопійовано' : 'Копіювати'}
        </button>
      </div>
      <pre {...props}>{children}</pre>
    </div>
  );
}

const STREAM_COMPILE_INTERVAL_MS = 80;

const markdownOptions = {
  wrapper: React.Fragment,
  disableParsingRawHTML: true,
  overrides: {
    a: {
      component: SafeLink,
    },
    img: {
      component: SafeImage,
    },
    pre: {
      component: CodeBlock,
    },
  },
};

/**
 * MarkdownMessage renders markdown formatted text with safe links, tables,
 * lists, and code blocks with copy-to-clipboard functionality.
 */
const MarkdownMessage = React.memo(function MarkdownMessage({ content, isStreaming = false }) {
  const isEmpty = content === null || content === undefined || content === '';
  const text = isEmpty ? '' : (typeof content === 'string' ? content : String(content));
  const [throttledText, setThrottledText] = useState(text);
  const lastCompileAtRef = useRef(0);

  useEffect(() => {
    if (!isStreaming) {
      setThrottledText(text);
      lastCompileAtRef.current = 0;
      return undefined;
    }

    const now = Date.now();
    const elapsed = now - lastCompileAtRef.current;
    if (lastCompileAtRef.current === 0 || elapsed >= STREAM_COMPILE_INTERVAL_MS) {
      lastCompileAtRef.current = now;
      setThrottledText(text);
      return undefined;
    }

    const timer = setTimeout(() => {
      lastCompileAtRef.current = Date.now();
      setThrottledText(text);
    }, STREAM_COMPILE_INTERVAL_MS - elapsed);

    return () => clearTimeout(timer);
  }, [text, isStreaming]);

  const activeText = isStreaming ? throttledText : text;

  const compiled = useMemo(() => {
    if (isEmpty) {
      return null;
    }
    try {
      return { ok: true, node: compiler(activeText, markdownOptions) };
    } catch (_error) {
      console.error('Failed to parse markdown message:', _error);
      return { ok: false };
    }
  }, [isEmpty, activeText]);

  if (isEmpty) {
    return null;
  }

  if (!compiled.ok) {
    return <span className="markdown-fallback">{activeText}</span>;
  }

  return (
    <div className={`markdown-body${isStreaming ? ' markdown-body--streaming' : ''}`}>
      {compiled.node}
    </div>
  );
});

export default MarkdownMessage;
export { MarkdownMessage, CodeBlock };
