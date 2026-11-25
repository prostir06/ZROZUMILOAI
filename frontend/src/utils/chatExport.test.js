// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildExportFilename,
  copyTextToClipboard,
  downloadTextFile,
  formatChatAsMarkdown,
  formatChatAsText,
  formatSourceLabel,
  hasExportableMessages,
} from './chatExport';

describe('chatExport utilities', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('formatSourceLabel', () => {
    it('formats document_name with normalized percentage score', () => {
      expect(formatSourceLabel({ document_name: 'syllabus.pdf', score: 0.864 })).toBe(
        'syllabus.pdf (86%)',
      );
      expect(formatSourceLabel({ documentName: 'lab1.docx', score: 92 })).toBe(
        'lab1.docx (92%)',
      );
      expect(formatSourceLabel({ source: 'notes.md' })).toBe('notes.md');
      expect(formatSourceLabel({})).toBe('Джерело');
    });
  });

  describe('hasExportableMessages', () => {
    it('returns true only when at least one message has non-empty content', () => {
      expect(hasExportableMessages([])).toBe(false);
      expect(hasExportableMessages([{ role: 'assistant', content: '   ' }])).toBe(false);
      expect(hasExportableMessages([{ role: 'user', content: 'Привіт' }])).toBe(true);
    });
  });

  describe('buildExportFilename', () => {
    it('sanitizes Cyrillic and unsafe path characters with YYYY-MM-DD suffix', () => {
      const date = new Date(2026, 10, 25, 10, 30);
      expect(buildExportFilename('Що таке: "квант" / фізика?', 'md', date)).toBe(
        'що-таке-квант-фізика-2026-11-25.md',
      );
      expect(buildExportFilename('***///???', 'txt', date)).toBe(
        'chat-2026-11-25.txt',
      );
    });

    it('truncates long titles to at most 60 slug characters', () => {
      const date = new Date(2026, 10, 25, 10, 30);
      const filename = buildExportFilename('a'.repeat(100), 'md', date);
      const slugPart = filename.replace(/-2026-11-25\.md$/, '');
      expect(slugPart.length).toBeLessThanOrEqual(60);
    });
  });

  describe('formatChatAsMarkdown and formatChatAsText', () => {
    const sampleDate = new Date(2026, 10, 25, 14, 5);
    const messages = [
      { role: 'user', content: 'Поясни рекурсію' },
      {
        role: 'assistant',
        content: '```js\nfunction f(n) { return n <= 1 ? 1 : n * f(n - 1); }\n```',
        sources: [{ document_name: 'algorithms.pdf', score: 0.91 }],
      },
      { role: 'assistant', content: '   ' },
    ];

    it('formats full Markdown transcript with metadata, code, and sources', () => {
      const md = formatChatAsMarkdown({
        title: 'Алгоритми: рекурсія',
        workspaceName: 'CS-101',
        modelName: 'gemma4:latest',
        messages,
        exportedAt: sampleDate,
      });

      expect(md).toContain('# Алгоритми: рекурсія');
      expect(md).toContain('- **Workspace:** CS-101');
      expect(md).toContain('- **Модель:** gemma4:latest');
      expect(md).toContain('- **Експортовано:**');
      expect(md).toContain('## Ви\n\nПоясни рекурсію');
      expect(md).toContain('## Помічник\n\n```js');
      expect(md).toContain('**Джерела:**\n- algorithms.pdf (91%)');
      expect(md).not.toMatch(/## Помічник\s*$/);
    });

    it('formats plain text transcript and omits empty optional metadata', () => {
      const txt = formatChatAsText({
        title: '',
        workspaceName: '',
        modelName: '',
        messages,
        exportedAt: sampleDate,
      });

      expect(txt).toContain('Новий чат\n===');
      expect(txt).not.toContain('Workspace:');
      expect(txt).not.toContain('Модель:');
      expect(txt).toContain('Експортовано:');
      expect(txt).toContain('Ви:\nПоясни рекурсію');
      expect(txt).toContain('Джерела:\n- algorithms.pdf (91%)');
    });
  });

  describe('downloadTextFile', () => {
    it('creates Blob URL, triggers anchor download, and always revokes URL', () => {
      const createObjectURL = vi.fn(() => 'blob:mock-url');
      const revokeObjectURL = vi.fn();
      globalThis.URL.createObjectURL = createObjectURL;
      globalThis.URL.revokeObjectURL = revokeObjectURL;

      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      downloadTextFile('# Конспект', 'notes-2026-11-25.md', 'text/markdown');

      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
      expect(document.body.querySelectorAll('a')).toHaveLength(0);
    });

    it('cleans up anchor and revokes URL even when click throws', () => {
      const createObjectURL = vi.fn(() => 'blob:mock-url');
      const revokeObjectURL = vi.fn();
      globalThis.URL.createObjectURL = createObjectURL;
      globalThis.URL.revokeObjectURL = revokeObjectURL;

      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
        throw new Error('click failed');
      });

      expect(() => downloadTextFile('# Конспект', 'notes.md', 'text/markdown')).toThrow('click failed');
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
      expect(document.body.querySelectorAll('a')).toHaveLength(0);
    });
  });

  describe('copyTextToClipboard', () => {
    let originalClipboard;
    let originalExecCommand;

    beforeEach(() => {
      originalClipboard = navigator.clipboard;
      originalExecCommand = document.execCommand;
    });

    afterEach(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: originalClipboard,
      });
      document.execCommand = originalExecCommand;
    });

    it('uses navigator.clipboard.writeText when available', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });

      await copyTextToClipboard('# Конспект');
      expect(writeText).toHaveBeenCalledWith('# Конспект');
    });

    it('falls back to execCommand copy when navigator.clipboard is unavailable', async () => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: undefined,
      });
      const execMock = vi.fn().mockReturnValue(true);
      document.execCommand = execMock;

      await copyTextToClipboard('# Fallback');
      expect(execMock).toHaveBeenCalledWith('copy');
      expect(document.body.querySelectorAll('textarea')).toHaveLength(0);
    });

    it('throws when fallback execCommand returns false', async () => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: undefined,
      });
      document.execCommand = vi.fn().mockReturnValue(false);

      await expect(copyTextToClipboard('# Fallback')).rejects.toThrow('Не вдалося скопіювати діалог');
      expect(document.body.querySelectorAll('textarea')).toHaveLength(0);
    });
  });
});
