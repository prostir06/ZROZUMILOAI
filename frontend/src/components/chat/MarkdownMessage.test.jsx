import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import * as markdownModule from 'markdown-to-jsx';
import MarkdownMessage, { copyToClipboard } from './MarkdownMessage';

vi.mock('markdown-to-jsx', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    compiler: vi.fn((...args) => actual.compiler(...args)),
  };
});

describe('MarkdownMessage', () => {
  it('renders formatted text and links with target blank and safe rel', () => {
    const markdown = 'Hello **bold** [example](https://example.com)';
    const html = renderToString(<MarkdownMessage content={markdown} />);

    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('renders fenced code blocks and handles edge cases safely', () => {
    const codeMarkdown = '```python\nprint("hello")\n```';
    const html = renderToString(<MarkdownMessage content={codeMarkdown} />);

    expect(html).toContain('<pre');
    expect(html).toContain('<code');
    expect(html).toContain('print(&quot;hello&quot;)');
  });

  it('handles null or empty content gracefully without throwing', () => {
    const html = renderToString(<MarkdownMessage content={null} />);
    expect(html).toBe('');

    const emptyHtml = renderToString(<MarkdownMessage content="" />);
    expect(emptyHtml).toBe('');

    const undefinedHtml = renderToString(<MarkdownMessage content={undefined} />);
    expect(undefinedHtml).toBe('');
  });

  it('renders code block with language indicator and copy button', () => {
    const codeMarkdown = '```javascript\nconst x = 42;\n```';
    const html = renderToString(<MarkdownMessage content={codeMarkdown} />);

    expect(html).toContain('code-block-wrapper');
    expect(html).toContain('code-block-header');
    expect(html).toContain('javascript');
    expect(html).toContain('code-copy-btn');
    expect(html).toContain('Копіювати');
  });

  it('renders tables with proper structure', () => {
    const tableMarkdown = '| Header 1 | Header 2 |\n|---|---|\n| Cell 1 | Cell 2 |';
    const html = renderToString(<MarkdownMessage content={tableMarkdown} />);

    expect(html).toContain('<table>');
    expect(html).toContain('<th>Header 1</th>');
    expect(html).toContain('<td>Cell 1</td>');
  });

  it('supports isStreaming prop and adds appropriate wrapper class', () => {
    const text = 'Streaming response';
    const html = renderToString(<MarkdownMessage content={text} isStreaming={true} />);

    expect(html).toContain('markdown-body');
    expect(html).toContain('markdown-body--streaming');
  });

  it('falls back to raw text with markdown-fallback class on parse failure and logs error', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    markdownModule.compiler.mockImplementationOnce(() => {
      throw new Error('Parse error');
    });

    const html = renderToString(<MarkdownMessage content="Corrupted markdown" />);
    expect(html).toContain('markdown-fallback');
    expect(html).toContain('Corrupted markdown');
    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to parse markdown message:',
      expect.any(Error),
    );
    errorSpy.mockRestore();
  });

  it('handles clipboard writeText rejection in copyToClipboard and logs error', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    if (typeof globalThis.navigator === 'undefined') {
      globalThis.navigator = {};
    }
    const origClipboard = globalThis.navigator.clipboard;
    globalThis.navigator.clipboard = {
      writeText: vi.fn().mockRejectedValue(new Error('Permission denied')),
    };

    try {
      const result = await copyToClipboard('const a = 1;');
      expect(result).toBe(false);
      expect(errorSpy).toHaveBeenCalledWith(
        'Failed to copy code to clipboard:',
        expect.any(Error),
      );
    } finally {
      globalThis.navigator.clipboard = origClipboard;
      errorSpy.mockRestore();
    }
  });

  it('copies text successfully via copyToClipboard', async () => {
    if (typeof globalThis.navigator === 'undefined') {
      globalThis.navigator = {};
    }
    const origClipboard = globalThis.navigator.clipboard;
    const writeMock = vi.fn().mockResolvedValue(undefined);
    globalThis.navigator.clipboard = {
      writeText: writeMock,
    };

    try {
      const result = await copyToClipboard('test copy');
      expect(result).toBe(true);
      expect(writeMock).toHaveBeenCalledWith('test copy');
    } finally {
      globalThis.navigator.clipboard = origClipboard;
    }
  });

  it('escapes raw HTML tags instead of rendering dangerous DOM elements', () => {
    const xssPayload = [
      '<img src="x" onerror="alert(1)">',
      '<script>alert(1)</script>',
      '<form action="https://evil.test"><input /></form>',
      '<style>body{display:none}</style>',
    ].join('\n');

    const html = renderToString(<MarkdownMessage content={xssPayload} />);

    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('<style');
    expect(html).toContain('&lt;script&gt;');
  });

  it('blocks protocol-relative URLs in SafeLink while keeping relative paths', () => {
    const html = renderToString(
      <MarkdownMessage content="[bad](//evil.com/phish) and [ok](/docs/help)" />,
    );

    expect(html).toContain('href="#"');
    expect(html).not.toContain('href="//evil.com/phish"');
    expect(html).toContain('href="/docs/help"');
  });

  it('renders streaming markdown and finalizes full content when isStreaming becomes false', () => {
    const streamingHtml = renderToString(
      <MarkdownMessage content="Streaming **chunk**" isStreaming />,
    );
    expect(streamingHtml).toContain('markdown-body--streaming');
    expect(streamingHtml).toContain('<strong>chunk</strong>');

    const finalHtml = renderToString(
      <MarkdownMessage content="Streaming **chunk** done" isStreaming={false} />,
    );
    expect(finalHtml).not.toContain('markdown-body--streaming');
    expect(finalHtml).toContain('done');
  });

  it('renders external markdown images as SafeLink instead of <img> to prevent tracking fetches', () => {
    const html = renderToString(
      <MarkdownMessage content="![tracker](https://evil.example/pixel.png)" />,
    );

    expect(html).not.toContain('<img');
    expect(html).toContain('href="https://evil.example/pixel.png"');
    expect(html).toContain('tracker');
  });
});
