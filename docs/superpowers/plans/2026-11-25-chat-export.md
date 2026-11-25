# Web Chat Conversation Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Додати у веб-чат експорт активного або збереженого діалогу у форматах Markdown (`.md`), тексту (`.txt`), копіювання як Markdown та друку / PDF (`@media print`) повністю на клієнті.

**Architecture:** Чистий утилітний модуль `frontend/src/utils/chatExport.js` інкапсулює форматування конспекту (заголовок, workspace, модель, дата, повідомлення, джерела RAG), генерацію безпечної назви файлу, `Blob`-завантаження та копіювання з fallback. Ізольований компонент `ChatExportMenu.jsx` вбудовується у панель `.chat-controls` на `ChatPage.jsx`, а `frontend/src/styles/chat.css` додає мобільну адаптивність меню та повносторінкові `@media print` правила.

**Tech Stack:** React 18, Web Clipboard / Blob APIs, CSS `@media print`, Vitest + React Testing Library.

## Global Constraints

- **0 змін на backend**, **0 міграцій БД**, **0 нових npm-залежностей** (`frontend/package.json` не змінюється).
- Точні українські підписи з [дизайн-спеки](file:///d:/Antigravity/ZROZUMILOAI/docs/superpowers/specs/2026-11-25-chat-export-design.md):
  - тригер: `Експорт ▾` (тимчасово `Скопійовано ✓`, помилка `Не вдалося скопіювати`)
  - пункти меню: `Завантажити Markdown (.md)`, `Завантажити текст (.txt)`, `Скопіювати як Markdown`, `Друк / Зберегти як PDF`
  - ролі в конспекті: `Ви`, `Помічник`, блок джерел `Джерела:`
- ESLint (`eslint src --max-warnings=0`) з 0 помилок та 0 попереджень.
- Команди перевірки для Windows / PowerShell (виконувати з каталогу `frontend`):
  - `Set-Location frontend; npx vitest run ...`
  - `Set-Location frontend; npm run lint`
  - `Set-Location frontend; npm test`
  - `Set-Location frontend; npm run build`

---

### Task 1: Client-Side Chat Export Utilities

**Files:**
- Create: `frontend/src/utils/chatExport.js`
- Create: `frontend/src/utils/chatExport.test.js`

**Interfaces:**
- Consumes: структура повідомлень `ChatPage.jsx` (`{ role: 'user' | 'assistant', content: string, sources?: Array<{ document_name?: string, documentName?: string, source?: string, score?: number }> }`).
- Produces (`frontend/src/utils/chatExport.js`):
  - `formatSourceLabel(source) -> string`
  - `hasExportableMessages(messages) -> boolean`
  - `buildExportFilename(title, extension, exportedAt = new Date()) -> string`
  - `formatChatAsMarkdown({ title, workspaceName, modelName, messages, exportedAt }) -> string`
  - `formatChatAsText({ title, workspaceName, modelName, messages, exportedAt }) -> string`
  - `downloadTextFile(content, filename, mimeType = 'text/plain') -> void`
  - `copyTextToClipboard(text) -> Promise<void>`

- [ ] **Step 1: Write the failing test**

Створити `frontend/src/utils/chatExport.test.js`:

```javascript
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
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `Set-Location frontend; npx vitest run src/utils/chatExport.test.js`
Expected: FAIL (`Failed to resolve import "./chatExport"`).

- [ ] **Step 3: Write minimal implementation**

Створити `frontend/src/utils/chatExport.js`:

```javascript
/**
 * Утиліти клієнтського експорту веб-діалогу в Markdown, текст, буфер обміну та файли.
 */

const MAX_FILENAME_SLUG_LENGTH = 60;

/**
 * Форматує назву джерела RAG та відсоток релевантності (узгоджено з SourceCitations.jsx).
 *
 * @param {object} source
 * @returns {string}
 */
export function formatSourceLabel(source) {
  const name = source?.document_name
    || source?.documentName
    || source?.source
    || 'Джерело';
  const rawScore = source?.score;
  if (typeof rawScore !== 'number' || Number.isNaN(rawScore)) {
    return name;
  }
  const pct = rawScore <= 1 ? Math.round(rawScore * 100) : Math.round(rawScore);
  return `${name} (${pct}%)`;
}

/**
 * Перевіряє, чи містить діалог хоча б одне непорожнє повідомлення для експорту.
 *
 * @param {Array} messages
 * @returns {boolean}
 */
export function hasExportableMessages(messages) {
  return Array.isArray(messages)
    && messages.some((msg) => Boolean(String(msg?.content ?? '').trim()));
}

function formatIsoDate(exportedAt) {
  const date = exportedAt instanceof Date ? exportedAt : new Date(exportedAt);
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const year = safeDate.getFullYear();
  const month = String(safeDate.getMonth() + 1).padStart(2, '0');
  const day = String(safeDate.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatDisplayDate(exportedAt) {
  const date = exportedAt instanceof Date ? exportedAt : new Date(exportedAt);
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  return safeDate.toLocaleString('uk-UA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Будує безпечну назву файлу зі збереженням кирилиці й датою YYYY-MM-DD.
 *
 * @param {string} title
 * @param {string} extension
 * @param {Date|string} [exportedAt=new Date()]
 * @returns {string}
 */
export function buildExportFilename(title, extension, exportedAt = new Date()) {
  const rawSlug = String(title || '')
    .trim()
    .toLowerCase()
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-zа-яіїєґ0-9_-]+/gi, '')
    .replace(/-+/g, '-')
    .replace(/^[-_.]+|[-_.]+$/g, '')
    .slice(0, MAX_FILENAME_SLUG_LENGTH)
    .replace(/-+$/g, '');

  const slug = rawSlug || 'chat';
  const ext = String(extension || 'txt').replace(/^\.+/, '');
  return `${slug}-${formatIsoDate(exportedAt)}.${ext}`;
}

function extractNonEmptyMessages(messages) {
  if (!Array.isArray(messages)) {
    return [];
  }
  return messages
    .map((msg) => ({
      role: msg?.role === 'user' ? 'user' : 'assistant',
      content: String(msg?.content ?? '').trim(),
      sources: Array.isArray(msg?.sources) ? msg.sources : [],
    }))
    .filter((msg) => Boolean(msg.content));
}

function buildMetadataEntries({ workspaceName, modelName, exportedAt }) {
  const entries = [];
  const trimmedWorkspace = String(workspaceName || '').trim();
  const trimmedModel = String(modelName || '').trim();
  if (trimmedWorkspace) {
    entries.push({ label: 'Workspace', value: trimmedWorkspace });
  }
  if (trimmedModel) {
    entries.push({ label: 'Модель', value: trimmedModel });
  }
  entries.push({ label: 'Експортовано', value: formatDisplayDate(exportedAt) });
  return entries;
}

/**
 * Форматує конспект діалогу у Markdown (.md).
 *
 * @returns {string}
 */
export function formatChatAsMarkdown({
  title = 'Новий чат',
  workspaceName = '',
  modelName = '',
  messages = [],
  exportedAt = new Date(),
} = {}) {
  const safeTitle = String(title || '').trim() || 'Новий чат';
  const metaLines = buildMetadataEntries({ workspaceName, modelName, exportedAt })
    .map((item) => `- **${item.label}:** ${item.value}`);

  const blocks = extractNonEmptyMessages(messages).map((msg) => {
    const speaker = msg.role === 'user' ? 'Ви' : 'Помічник';
    const lines = [`## ${speaker}`, '', msg.content];
    if (msg.role === 'assistant' && msg.sources.length > 0) {
      lines.push('', '**Джерела:**');
      msg.sources.forEach((src) => lines.push(`- ${formatSourceLabel(src)}`));
    }
    return lines.join('\n');
  });

  return [`# ${safeTitle}`, '', ...metaLines, '', '---', '', ...blocks].join('\n');
}

/**
 * Форматує конспект діалогу у звичайний текст (.txt).
 *
 * @returns {string}
 */
export function formatChatAsText({
  title = 'Новий чат',
  workspaceName = '',
  modelName = '',
  messages = [],
  exportedAt = new Date(),
} = {}) {
  const safeTitle = String(title || '').trim() || 'Новий чат';
  const separator = '='.repeat(Math.min(Math.max(safeTitle.length, 24), 72));
  const metaLines = buildMetadataEntries({ workspaceName, modelName, exportedAt })
    .map((item) => `${item.label}: ${item.value}`);

  const blocks = extractNonEmptyMessages(messages).map((msg) => {
    const speaker = msg.role === 'user' ? 'Ви' : 'Помічник';
    const lines = [`${speaker}:`, msg.content];
    if (msg.role === 'assistant' && msg.sources.length > 0) {
      lines.push('', 'Джерела:');
      msg.sources.forEach((src) => lines.push(`- ${formatSourceLabel(src)}`));
    }
    return lines.join('\n');
  });

  return [safeTitle, separator, ...metaLines, '', ...blocks].join('\n\n');
}

/**
 * Завантажує текстовий вміст як UTF-8 файл у браузері.
 *
 * @param {string} content
 * @param {string} filename
 * @param {string} [mimeType='text/plain']
 */
export function downloadTextFile(content, filename, mimeType = 'text/plain') {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(url);
  }
}

/**
 * Копіює текст у буфер обміну з fallback на execCommand для HTTP-середовищ.
 *
 * @param {string} text
 * @returns {Promise<void>}
 */
export async function copyTextToClipboard(text) {
  if (typeof navigator !== 'undefined' && navigator?.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') {
    throw new Error('Не вдалося скопіювати діалог');
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  try {
    textarea.select();
    const ok = document.execCommand('copy');
    if (!ok) {
      throw new Error('Не вдалося скопіювати діалог');
    }
  } finally {
    textarea.remove();
  }
}
```

- [ ] **Step 4: Run test & lint to verify they pass**

Run: `Set-Location frontend; npx vitest run src/utils/chatExport.test.js; npm run lint`
Expected: PASS (всі тести `chatExport.test.js` пройдені, ESLint 0 помилок і 0 попереджень).

- [ ] **Step 5: Commit**

```bash
git add frontend/src/utils/chatExport.js frontend/src/utils/chatExport.test.js
git commit -m "feat(chat): add client-side chat export formatters and clipboard/download utils"
```

---

### Task 2: `ChatExportMenu` Component, `ChatPage` Integration & Print PDF CSS

**Files:**
- Create: `frontend/src/components/chat/ChatExportMenu.jsx`
- Create: `frontend/src/components/chat/ChatExportMenu.rtl.test.jsx`
- Modify: `frontend/src/pages/ChatPage.jsx:1-16,391-425`
- Modify: `frontend/src/pages/ChatPage.rtl.test.jsx`
- Modify: `frontend/src/styles/chat.css:439-457`

**Interfaces:**
- Consumes (`frontend/src/utils/chatExport.js`): `buildExportFilename`, `copyTextToClipboard`, `downloadTextFile`, `formatChatAsMarkdown`, `formatChatAsText`, `hasExportableMessages`.
- Produces (`frontend/src/components/chat/ChatExportMenu.jsx`):
  - `<ChatExportMenu title={string} workspaceName={string} modelName={string} messages={Array} disabled={boolean} />`

- [ ] **Step 1: Write the failing tests**

1. Створити `frontend/src/components/chat/ChatExportMenu.rtl.test.jsx`:

```jsx
// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as chatExport from '../../utils/chatExport';
import ChatExportMenu from './ChatExportMenu';

const SAMPLE_MESSAGES = [
  { role: 'user', content: 'Що таке RAG?' },
  {
    role: 'assistant',
    content: 'RAG поєднує пошук і генерацію.',
    sources: [{ document_name: 'rag-guide.pdf', score: 0.88 }],
  },
];

describe('ChatExportMenu', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is disabled when messages are empty or disabled prop is true', () => {
    const { rerender } = render(
      <ChatExportMenu title="Новий чат" messages={[]} />,
    );
    expect(screen.getByRole('button', { name: /Експорт/ })).toBeDisabled();

    rerender(
      <ChatExportMenu title="Новий чат" messages={SAMPLE_MESSAGES} disabled />,
    );
    expect(screen.getByRole('button', { name: /Експорт/ })).toBeDisabled();
  });

  it('opens menu and closes on outside click and Escape key', () => {
    render(
      <div>
        <ChatExportMenu title="Тема 1" messages={SAMPLE_MESSAGES} />
        <button type="button">Зовнішня кнопка</button>
      </div>,
    );

    const trigger = screen.getByRole('button', { name: /Експорт/ });
    expect(trigger).not.toBeDisabled();
    fireEvent.click(trigger);

    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.getAllByRole('menuitem')).toHaveLength(4);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Зовнішня кнопка' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('downloads Markdown and plain text files', () => {
    const downloadSpy = vi.spyOn(chatExport, 'downloadTextFile').mockImplementation(() => {});

    render(
      <ChatExportMenu
        title="Тема 1"
        workspaceName="Фізика"
        modelName="gemma4:latest"
        messages={SAMPLE_MESSAGES}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Експорт/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Завантажити Markdown (.md)' }));

    expect(downloadSpy).toHaveBeenCalledWith(
      expect.stringContaining('# Тема 1'),
      expect.stringMatching(/^тема-1-\d{4}-\d{2}-\d{2}\.md$/),
      'text/markdown',
    );
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Експорт/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Завантажити текст (.txt)' }));

    expect(downloadSpy).toHaveBeenCalledWith(
      expect.stringContaining('Ви:\nЩо таке RAG?'),
      expect.stringMatching(/^тема-1-\d{4}-\d{2}-\d{2}\.txt$/),
      'text/plain',
    );
  });

  it('copies Markdown to clipboard with temporary visual confirmation and handles failure', async () => {
    const copySpy = vi.spyOn(chatExport, 'copyTextToClipboard').mockResolvedValue(undefined);

    render(<ChatExportMenu title="Тема 1" messages={SAMPLE_MESSAGES} />);

    fireEvent.click(screen.getByRole('button', { name: /Експорт/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Скопіювати як Markdown' }));
    });

    expect(copySpy).toHaveBeenCalledWith(expect.stringContaining('## Помічник'));
    expect(screen.getByRole('button', { name: 'Скопійовано ✓' })).toBeInTheDocument();

    copySpy.mockRejectedValueOnce(new Error('denied'));
    fireEvent.click(screen.getByRole('button', { name: 'Скопійовано ✓' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Скопіювати як Markdown' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Не вдалося скопіювати')).toBeInTheDocument();
    });
  });

  it('closes menu and invokes window.print on PDF/print action', async () => {
    vi.useFakeTimers();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    render(<ChatExportMenu title="Тема 1" messages={SAMPLE_MESSAGES} />);

    fireEvent.click(screen.getByRole('button', { name: /Експорт/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Друк / Зберегти як PDF' }));

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await act(async () => {
      vi.runAllTimers();
    });
    expect(printSpy).toHaveBeenCalledTimes(1);
  });
});
```

2. У `frontend/src/pages/ChatPage.rtl.test.jsx` додати тест інтеграції:

```jsx
  it('disables Export button on empty chat and enables export menu after messages exist', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [SAMPLE_WORKSPACE],
    });
    vi.spyOn(api, 'createChat').mockResolvedValue({ id: 99 });
    vi.spyOn(api, 'chatStream').mockImplementation(async (_model, _messages, onChunk) => {
      onChunk({ message: { content: 'Відповідь для експорту.' } });
    });

    renderChatAt('/');

    const exportBtn = await screen.findByRole('button', { name: /Експорт/ });
    expect(exportBtn).toBeDisabled();

    const textarea = screen.getByLabelText('Текст повідомлення');
    await waitFor(() => expect(textarea).not.toBeDisabled());
    fireEvent.change(textarea, { target: { value: 'Питання для експорту' } });
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати' }));

    expect(await screen.findByText('Відповідь для експорту.')).toBeInTheDocument();
    await waitFor(() => expect(exportBtn).not.toBeDisabled());

    fireEvent.click(exportBtn);
    expect(screen.getByRole('menuitem', { name: 'Завантажити Markdown (.md)' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Друк / Зберегти як PDF' })).toBeInTheDocument();
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `Set-Location frontend; npx vitest run src/components/chat/ChatExportMenu.rtl.test.jsx src/pages/ChatPage.rtl.test.jsx`
Expected: FAIL (`ChatExportMenu.jsx` не існує, а в `ChatPage` немає кнопки `Експорт`).

- [ ] **Step 3: Write minimal implementation**

1. Створити `frontend/src/components/chat/ChatExportMenu.jsx`:

```jsx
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

  const isDisabled = disabled || !hasExportableMessages(messages);

  useEffect(() => {
    if (isDisabled && open) {
      setOpen(false);
    }
  }, [isDisabled, open]);

  useEffect(() => () => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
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

  const handleDownloadMarkdown = () => {
    const payload = buildPayload();
    const content = formatChatAsMarkdown(payload);
    const filename = buildExportFilename(title, 'md', payload.exportedAt);
    downloadTextFile(content, filename, 'text/markdown');
    setOpen(false);
  };

  const handleDownloadText = () => {
    const payload = buildPayload();
    const content = formatChatAsText(payload);
    const filename = buildExportFilename(title, 'txt', payload.exportedAt);
    downloadTextFile(content, filename, 'text/plain');
    setOpen(false);
  };

  const handleCopyMarkdown = async () => {
    const content = formatChatAsMarkdown(buildPayload());
    setCopyError('');
    setOpen(false);
    try {
      await copyTextToClipboard(content);
      setCopied(true);
      setSrStatus('Діалог скопійовано як Markdown');
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopied(false);
        setSrStatus('');
      }, COPY_FEEDBACK_MS);
    } catch (err) {
      console.error('Failed to copy conversation:', err);
      setCopied(false);
      setCopyError('Не вдалося скопіювати');
      setSrStatus('Не вдалося скопіювати');
    }
  };

  const handlePrint = () => {
    setOpen(false);
    const schedule = typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
      ? (cb) => window.requestAnimationFrame(() => setTimeout(cb, 0))
      : (cb) => setTimeout(cb, 0);
    schedule(() => {
      if (typeof window !== 'undefined' && typeof window.print === 'function') {
        window.print();
      }
    });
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
            onClick={handleDownloadMarkdown}
          >
            Завантажити Markdown (.md)
          </button>
          <button
            type="button"
            className="dropdown__item"
            role="menuitem"
            onClick={handleDownloadText}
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
```

2. Оновити `frontend/src/pages/ChatPage.jsx`:
   - Імпортувати `import ChatExportMenu from '../components/chat/ChatExportMenu';`
   - У `.chat-controls` (перед кнопкою `handleClear`) додати:

```jsx
          <ChatExportMenu
            title={title}
            workspaceName={activeWorkspace?.name || ''}
            modelName={selectedModel}
            messages={messages}
            disabled={loading || streaming}
          />
```

   - Одразу після `</header>` додати блок для друку:

```jsx
      <div className="chat-print-meta" aria-hidden="true">
        {activeWorkspace?.name && <span>Workspace: {activeWorkspace.name}</span>}
        {selectedModel && <span>Модель: {selectedModel}</span>}
        <span>Дата: {new Date().toLocaleDateString('uk-UA')}</span>
      </div>
```

3. Оновити `frontend/src/styles/chat.css` (додати перед `@media (max-width: 768px)` або в кінці файлу):

```css
.chat-export__menu {
  min-width: 15.5rem;
  max-width: calc(100vw - 2rem);
}

.chat-export__error {
  margin-left: 0.5rem;
  font-size: 0.75rem;
  color: var(--color-danger, #dc2626);
}

.chat-export__sr-status {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

.chat-print-meta {
  display: none;
}

@media print {
  body {
    background: #ffffff;
    color: #111827;
  }

  .header,
  .sidebar,
  .sidebar-overlay,
  .chat-controls,
  .chat-input,
  .chat-scroll-bottom,
  .chat-feedback,
  .chat-workspace-meta,
  .tour-layer,
  .chat-export__sr-status,
  .chat-export__error {
    display: none !important;
  }

  .chat-print-meta {
    display: flex;
    gap: 1.5rem;
    flex-wrap: wrap;
    font-size: 0.875rem;
    margin-bottom: 1rem;
    color: #374151;
    break-inside: avoid;
  }

  .layout,
  .layout__body,
  .main-content,
  .page--chat,
  .chat-container,
  .chat-messages {
    display: block;
    width: auto;
    height: auto;
    max-height: none;
    overflow: visible;
    padding: 0;
    margin: 0;
    border: none;
    box-shadow: none;
    background: transparent;
    backdrop-filter: none;
  }

  .chat-message {
    max-width: 100%;
    background: #ffffff;
    color: #111827;
    border: 1px solid #d1d5db;
    box-shadow: none;
  }

  .chat-message pre,
  .chat-message code {
    background: #f3f4f6;
    color: #111827;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .chat-message__role,
  .chat-citations {
    break-inside: avoid;
  }
}
```

- [ ] **Step 4: Run full frontend verification to verify everything passes**

Run:
- `Set-Location frontend; npm run lint`
- `Set-Location frontend; npm test`
- `Set-Location frontend; npm run build`
Expected: PASS (`0` ESLint errors/warnings, усі Vitest-тести пройдені, `vite build` успішний).

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/chat/ChatExportMenu.jsx frontend/src/components/chat/ChatExportMenu.rtl.test.jsx frontend/src/pages/ChatPage.jsx frontend/src/pages/ChatPage.rtl.test.jsx frontend/src/styles/chat.css
git commit -m "feat(chat): add ChatExportMenu dropdown, ChatPage integration, and print PDF styles"
```
