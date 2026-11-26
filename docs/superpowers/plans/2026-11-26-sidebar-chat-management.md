# Sidebar Chat Search & Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Додати миттєвий клієнтський пошук діалогів, інлайн-перейменування та інлайн-підтвердження видалення чатів у боковій панелі з редіректом при видаленні активного діалогу та синхронізацією заголовка в `ChatPage`.

**Architecture:** `ChatContext` розширюється діями `renameChat` і `deleteChat` поверх існуючих API (`PATCH/DELETE /api/chats/<id>/`). Чистий хелпер `frontend/src/utils/sidebarChats.js` фільтрує діалоги та workspace за пошуковим запитом. Новий компонент `SidebarChatItem.jsx` замінює всі 4 дубльовані блоки чатів у `Layout.jsx`, а `ChatPage.jsx` синхронізує свій `title` із `ChatContext` без зайвого autosave-запиту.

**Tech Stack:** React 18, React Router v7, CSS custom properties (`layout.css`), Vitest + React Testing Library.

## Global Constraints

- **0 змін на backend**, **0 міграцій БД**, **0 нових npm-залежностей** (`frontend/package.json` не змінюється).
- Усі UI-рядки українською строго за [специфікацією](file:///d:/Antigravity/ZROZUMILOAI/docs/superpowers/specs/2026-11-26-sidebar-chat-management-design.md):
  - Пошук: placeholder `Пошук чатів…`, `aria-label="Пошук чатів"`, кнопка очищення `aria-label="Очистити пошук"`, порожній результат `Нічого не знайдено`
  - Перейменування: `aria-label="Перейменувати чат"`, поле `aria-label="Нова назва чату"` (`maxLength={200}`), `aria-label="Зберегти назву"`, `aria-label="Скасувати перейменування"`
  - Видалення: `aria-label="Видалити чат"`, підказка `Видалити?`, кнопки `Так` (`aria-label="Підтвердити видалення"`) і `Ні` (`aria-label="Скасувати видалення"`)
- ESLint (`eslint src --max-warnings=0`) без жодних помилок чи попереджень.
- RTL-тести повинні мати директиву `// @vitest-environment jsdom` у першому рядку (оскільки `vite.config.js` задає `environment: 'node'`) і розширення `.rtl.test.jsx`.
- PowerShell-команди на Windows (виконувати з каталогу `frontend`, оскільки `vitest` з кореня репозиторію через `--prefix` не знаходить файли за шляхом):
  - `Set-Location frontend; npx vitest run ...`
  - `Set-Location frontend; npm run lint`
  - `Set-Location frontend; npm test`
  - `Set-Location frontend; npm run build`

---

### Task 1: ChatContext Actions & Pure Sidebar Filter Helper

**Files:**
- Modify: `frontend/src/context/ChatContext.jsx`
- Create: `frontend/src/utils/sidebarChats.js`
- Create: `frontend/src/utils/sidebarChats.test.js`
- Create: `frontend/src/context/ChatContext.rtl.test.jsx`

**Interfaces:**
- Produces (`frontend/src/utils/sidebarChats.js`):
  - `filterSidebarChats(chats, workspaces, rawQuery) -> { filteredChats, matchingWorkspaceIds, isFiltering }`
- Produces (`frontend/src/context/ChatContext.jsx`):
  - `useChats() -> { chats, loading, error, refreshChats, renameChat, deleteChat }`
  - `renameChat(chatId, newTitle) -> Promise<object>` (calls `api.updateChat(chatId, { title })`)
  - `deleteChat(chatId) -> Promise<boolean>` (calls `api.deleteChat(chatId)`)

- [ ] **Step 1: Write failing tests for `sidebarChats.js` and `ChatContext.jsx`**

Створити `frontend/src/utils/sidebarChats.test.js`:

```javascript
import { describe, expect, it } from 'vitest';
import { filterSidebarChats } from './sidebarChats';

const WORKSPACES = [
  { id: 1, name: 'Фізика 101' },
  { id: 2, name: 'Алгебра' },
];

const CHATS = [
  { id: 10, title: 'Закони Ньютона', workspace: 1 },
  { id: 11, title: 'Термодинаміка', workspace: 1 },
  { id: 12, title: 'Інтеграли та похідні', workspace: 2 },
  { id: 13, title: 'Вільний діалог', workspace: null },
];

describe('filterSidebarChats', () => {
  it('returns all chats and workspaces when query is empty or whitespace', () => {
    const result = filterSidebarChats(CHATS, WORKSPACES, '   ');
    expect(result.isFiltering).toBe(false);
    expect(result.filteredChats).toEqual(CHATS);
    expect(Array.from(result.matchingWorkspaceIds)).toEqual(['1', '2']);
  });

  it('filters case-insensitively by chat title and includes its workspace', () => {
    const result = filterSidebarChats(CHATS, WORKSPACES, 'ньют');
    expect(result.isFiltering).toBe(true);
    expect(result.filteredChats.map((chat) => chat.id)).toEqual([10]);
    expect(Array.from(result.matchingWorkspaceIds)).toEqual(['1']);
  });

  it('includes all workspace chats when query matches the workspace name', () => {
    const result = filterSidebarChats(CHATS, WORKSPACES, 'фізик');
    expect(result.isFiltering).toBe(true);
    expect(result.filteredChats.map((chat) => chat.id)).toEqual([10, 11]);
    expect(Array.from(result.matchingWorkspaceIds)).toEqual(['1']);
  });

  it('matches orphan chats by title', () => {
    const result = filterSidebarChats(CHATS, WORKSPACES, 'вільний');
    expect(result.isFiltering).toBe(true);
    expect(result.filteredChats.map((chat) => chat.id)).toEqual([13]);
    expect(result.matchingWorkspaceIds.size).toBe(0);
  });

  it('returns empty results when nothing matches', () => {
    const result = filterSidebarChats(CHATS, WORKSPACES, 'хімія');
    expect(result.isFiltering).toBe(true);
    expect(result.filteredChats).toEqual([]);
    expect(result.matchingWorkspaceIds.size).toBe(0);
  });
});
```

Створити `frontend/src/context/ChatContext.rtl.test.jsx`:

```jsx
// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import * as AuthContextModule from './AuthContext';
import { ChatProvider, useChats } from './ChatContext';

function TestConsumer({ onReady }) {
  const ctx = useChats();
  onReady(ctx);
  return (
    <ul>
      {ctx.chats.map((chat) => (
        <li key={chat.id}>{chat.title}</li>
      ))}
    </ul>
  );
}

describe('ChatContext renameChat and deleteChat', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAuthenticated: true });
    vi.spyOn(api, 'getChats').mockResolvedValue([
      { id: 1, title: 'Перший чат', workspace: 10, updated_at: '2026-11-26T10:00:00Z' },
      { id: 2, title: 'Другий чат', workspace: null, updated_at: '2026-11-26T09:00:00Z' },
    ]);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renames chat via api.updateChat and updates local state', async () => {
    const updateSpy = vi.spyOn(api, 'updateChat').mockResolvedValue({
      id: 1,
      title: 'Оновлена назва',
      updated_at: '2026-11-26T10:05:00Z',
    });

    let latestCtx;
    render(
      <ChatProvider>
        <TestConsumer onReady={(ctx) => { latestCtx = ctx; }} />
      </ChatProvider>,
    );

    expect(await screen.findByText('Перший чат')).toBeInTheDocument();

    await act(async () => {
      await latestCtx.renameChat(1, '  Оновлена назва  ');
    });

    expect(updateSpy).toHaveBeenCalledWith(1, { title: 'Оновлена назва' });
    await waitFor(() => {
      expect(screen.getByText('Оновлена назва')).toBeInTheDocument();
      expect(screen.queryByText('Перший чат')).not.toBeInTheDocument();
    });
  });

  it('rejects empty title on rename without calling API', async () => {
    const updateSpy = vi.spyOn(api, 'updateChat');
    let latestCtx;
    render(
      <ChatProvider>
        <TestConsumer onReady={(ctx) => { latestCtx = ctx; }} />
      </ChatProvider>,
    );

    expect(await screen.findByText('Перший чат')).toBeInTheDocument();

    await expect(latestCtx.renameChat(1, '   ')).rejects.toThrow(
      'Назва чату не може бути порожньою',
    );
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('deletes chat via api.deleteChat and removes it from local state', async () => {
    const deleteSpy = vi.spyOn(api, 'deleteChat').mockResolvedValue(true);
    let latestCtx;
    render(
      <ChatProvider>
        <TestConsumer onReady={(ctx) => { latestCtx = ctx; }} />
      </ChatProvider>,
    );

    expect(await screen.findByText('Другий чат')).toBeInTheDocument();

    await act(async () => {
      await latestCtx.deleteChat(2);
    });

    expect(deleteSpy).toHaveBeenCalledWith(2);
    await waitFor(() => {
      expect(screen.queryByText('Другий чат')).not.toBeInTheDocument();
      expect(screen.getByText('Перший чат')).toBeInTheDocument();
    });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

```powershell
Set-Location frontend; npx vitest run src/utils/sidebarChats.test.js src/context/ChatContext.rtl.test.jsx
```
Expected: FAIL (`Cannot find module './sidebarChats'` і `renameChat is not a function`).

- [ ] **Step 3: Implement `sidebarChats.js` and extend `ChatContext.jsx`**

Створити `frontend/src/utils/sidebarChats.js`:

```javascript
/**
 * Client-side case-insensitive search across saved chats and their workspaces.
 * If a query matches a workspace name, all chats inside that workspace stay visible.
 */
export function filterSidebarChats(chats = [], workspaces = [], rawQuery = '') {
  const normalizedQuery = String(rawQuery || '').trim().toLowerCase();
  if (!normalizedQuery) {
    return {
      filteredChats: chats,
      matchingWorkspaceIds: new Set(workspaces.map((ws) => String(ws.id))),
      isFiltering: false,
    };
  }

  const workspaceNameById = new Map();
  const matchingWorkspaceIds = new Set();

  workspaces.forEach((workspace) => {
    const id = String(workspace.id);
    const name = String(workspace.name || '').toLowerCase();
    workspaceNameById.set(id, name);
    if (name.includes(normalizedQuery)) {
      matchingWorkspaceIds.add(id);
    }
  });

  const filteredChats = chats.filter((chat) => {
    const titleMatches = String(chat.title || '').toLowerCase().includes(normalizedQuery);
    const workspaceId = chat.workspace ? String(chat.workspace) : '';
    const workspaceMatches = workspaceId
      ? (workspaceNameById.get(workspaceId) || '').includes(normalizedQuery)
      : false;

    if ((titleMatches || workspaceMatches) && workspaceId) {
      matchingWorkspaceIds.add(workspaceId);
    }

    return titleMatches || workspaceMatches;
  });

  return {
    filteredChats,
    matchingWorkspaceIds,
    isFiltering: true,
  };
}
```

Оновити `frontend/src/context/ChatContext.jsx`:

```jsx
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from './AuthContext';

const ChatContext = createContext(null);

export function ChatProvider({ children }) {
  const { isAuthenticated } = useAuth();
  const [chats, setChats] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const refreshChats = useCallback(async () => {
    if (!isAuthenticated) {
      setChats([]);
      setError('');
      return;
    }

    setLoading(true);
    setError('');
    try {
      const data = await api.getChats();
      setChats(data);
    } catch (err) {
      console.error('Failed to load user chats:', err);
      setError(err.message || 'Не вдалося завантажити чати');
      setChats([]);
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  const renameChat = useCallback(async (chatId, newTitle) => {
    const trimmed = String(newTitle || '').trim().slice(0, 200);
    if (!trimmed) {
      throw new Error('Назва чату не може бути порожньою');
    }

    const updated = await api.updateChat(chatId, { title: trimmed });
    const nextTitle = updated?.title ?? trimmed;
    setChats((prev) => prev.map((chat) => (
      String(chat.id) === String(chatId)
        ? {
            ...chat,
            title: nextTitle,
            updated_at: updated?.updated_at ?? chat.updated_at,
          }
        : chat
    )));
    return updated || { id: chatId, title: nextTitle };
  }, []);

  const deleteChat = useCallback(async (chatId) => {
    await api.deleteChat(chatId);
    setChats((prev) => prev.filter((chat) => String(chat.id) !== String(chatId)));
    return true;
  }, []);

  useEffect(() => {
    refreshChats();
  }, [refreshChats]);

  const value = useMemo(
    () => ({ chats, loading, error, refreshChats, renameChat, deleteChat }),
    [chats, loading, error, refreshChats, renameChat, deleteChat],
  );

  return (
    <ChatContext.Provider value={value}>
      {children}
    </ChatContext.Provider>
  );
}

export function useChats() {
  const context = useContext(ChatContext);
  if (!context) {
    throw new Error('useChats must be used within ChatProvider');
  }
  return context;
}
```

- [ ] **Step 4: Run tests to verify Task 1 passes**

```powershell
Set-Location frontend; npx vitest run src/utils/sidebarChats.test.js src/context/ChatContext.rtl.test.jsx
```
Expected: PASS (всі тести обох файлів зелені).

- [ ] **Step 5: Commit Task 1**

```powershell
git add frontend/src/utils/sidebarChats.js frontend/src/utils/sidebarChats.test.js frontend/src/context/ChatContext.jsx frontend/src/context/ChatContext.rtl.test.jsx
git commit -m "feat(chat): add sidebar chat filtering helper and context rename/delete actions"
```

---

### Task 2: SidebarChatItem Component & Styles

**Files:**
- Create: `frontend/src/components/SidebarChatItem.jsx`
- Create: `frontend/src/components/SidebarChatItem.rtl.test.jsx`
- Modify: `frontend/src/styles/layout.css`

**Interfaces:**
- Produces (`frontend/src/components/SidebarChatItem.jsx`):
  - `SidebarChatItem({ chat, nested = false, onSelect, onRename, onDelete })`
- CSS classes in `frontend/src/styles/layout.css`:
  - `.sidebar__search`, `.sidebar__search-input`, `.sidebar__search-clear`
  - `.sidebar__chat-row`, `.sidebar__chat-row--nested`, `.sidebar__chat-actions`, `.sidebar__chat-action-btn`, `.sidebar__chat-action-btn--danger`
  - `.sidebar__chat-rename`, `.sidebar__chat-rename-input`, `.sidebar__chat-confirm`, `.sidebar__chat-confirm-btn`, `.sidebar__chat-error`

- [ ] **Step 1: Write failing RTL tests for `SidebarChatItem.jsx`**

Створити `frontend/src/components/SidebarChatItem.rtl.test.jsx`:

```jsx
// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SidebarChatItem from './SidebarChatItem';

const SAMPLE_CHAT = {
  id: 42,
  title: 'Конспект з фізики',
  workspace: 3,
  updated_at: '2026-11-26T10:00:00Z',
};

function renderItem(props = {}) {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <ul>
        <SidebarChatItem
          chat={SAMPLE_CHAT}
          onSelect={vi.fn()}
          onRename={vi.fn().mockResolvedValue({})}
          onDelete={vi.fn().mockResolvedValue(true)}
          {...props}
        />
      </ul>
    </MemoryRouter>,
  );
}

describe('SidebarChatItem', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders chat link and calls onSelect when clicked', () => {
    const onSelect = vi.fn();
    renderItem({ onSelect, nested: true });

    const link = screen.getByRole('link', { name: /Конспект з фізики/i });
    expect(link).toHaveAttribute('href', '/chat/42');
    fireEvent.click(link);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('supports inline rename save and Escape cancel', async () => {
    const onRename = vi.fn().mockResolvedValue({});
    renderItem({ onRename });

    fireEvent.click(screen.getByRole('button', { name: 'Перейменувати чат' }));
    const input = screen.getByRole('textbox', { name: 'Нова назва чату' });
    expect(input).toHaveValue('Конспект з фізики');

    fireEvent.change(input, { target: { value: 'Тимчасова назва' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Нова назва чату' })).not.toBeInTheDocument();
    expect(onRename).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Перейменувати чат' }));
    const renameInput = screen.getByRole('textbox', { name: 'Нова назва чату' });
    fireEvent.change(renameInput, { target: { value: '  Нова назва фізики  ' } });
    fireEvent.submit(renameInput.closest('form'));

    await waitFor(() => {
      expect(onRename).toHaveBeenCalledWith(42, 'Нова назва фізики');
    });
    expect(screen.queryByRole('textbox', { name: 'Нова назва чату' })).not.toBeInTheDocument();
  });

  it('skips API call when rename draft is unchanged or blank', () => {
    const onRename = vi.fn();
    renderItem({ onRename });

    fireEvent.click(screen.getByRole('button', { name: 'Перейменувати чат' }));
    const input = screen.getByRole('textbox', { name: 'Нова назва чату' });
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.submit(input.closest('form'));

    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox', { name: 'Нова назва чату' })).not.toBeInTheDocument();
  });

  it('shows inline error if rename fails', async () => {
    const onRename = vi.fn().mockRejectedValue(new Error('Помилка сервера'));
    renderItem({ onRename });

    fireEvent.click(screen.getByRole('button', { name: 'Перейменувати чат' }));
    const input = screen.getByRole('textbox', { name: 'Нова назва чату' });
    fireEvent.change(input, { target: { value: 'Інша назва' } });
    fireEvent.submit(input.closest('form'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Помилка сервера');
    expect(screen.getByRole('textbox', { name: 'Нова назва чату' })).toBeInTheDocument();
  });

  it('supports inline delete confirmation, cancel and confirm', async () => {
    const onDelete = vi.fn().mockResolvedValue(true);
    renderItem({ onDelete });

    fireEvent.click(screen.getByRole('button', { name: 'Видалити чат' }));
    expect(screen.getByText('Видалити?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Скасувати видалення' }));
    expect(screen.queryByText('Видалити?')).not.toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Видалити чат' }));
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити видалення' }));

    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledWith(SAMPLE_CHAT);
    });
  });

  it('cancels delete confirmation on Escape and renders API delete error', async () => {
    const onDelete = vi.fn().mockRejectedValue(new Error('Не вдалося видалити чат'));
    renderItem({ onDelete });

    fireEvent.click(screen.getByRole('button', { name: 'Видалити чат' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Скасувати видалення' }), {
      key: 'Escape',
    });
    expect(screen.queryByText('Видалити?')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Видалити чат' }));
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити видалення' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не вдалося видалити чат');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```powershell
Set-Location frontend; npx vitest run src/components/SidebarChatItem.rtl.test.jsx
```
Expected: FAIL (`Failed to resolve import "./SidebarChatItem"`).

- [ ] **Step 3: Create `SidebarChatItem.jsx` and add sidebar search/row styles to `layout.css`**

Створити `frontend/src/components/SidebarChatItem.jsx`:

```jsx
import { useEffect, useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { formatChatDate } from '../utils/chat';

function SidebarChatItem({
  chat,
  nested = false,
  onSelect,
  onRename,
  onDelete,
  asListItem = true,
}) {
  const [mode, setMode] = useState('idle');
  const [draftTitle, setDraftTitle] = useState(chat.title || '');
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState('');

  const inputRef = useRef(null);
  const cancelBtnRef = useRef(null);

  useEffect(() => {
    if (mode === 'rename' && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    } else if (mode === 'confirm-delete' && cancelBtnRef.current) {
      cancelBtnRef.current.focus();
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
  const rowClass = `sidebar__chat-row${nested ? ' sidebar__chat-row--nested' : ''}`;

  const content = (
    <>
      {mode === 'rename' && (
        <form
          className={`sidebar__chat-rename${nested ? ' sidebar__chat-rename--nested' : ''}`}
          onSubmit={handleRenameSubmit}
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
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                cancelMode();
              }
            }}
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
            <button
              type="button"
              className="sidebar__chat-action-btn"
              aria-label="Перейменувати чат"
              title="Перейменувати"
              onClick={openRename}
            >
              ✎
            </button>
            <button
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
        <p className="sidebar__chat-error" role="alert">
          {actionError}
        </p>
      )}
    </>
  );

  return asListItem
    ? <Wrapper className="sidebar__chat-item">{content}</Wrapper>
    : <div className="sidebar__chat-item">{content}</div>;
}

export default SidebarChatItem;
```

Оновити `frontend/src/styles/layout.css` (додати стилі для пошуку та `.sidebar__chat-*` після `.sidebar__chat-link--nested` / у відповідному місці):

```css
.sidebar__search {
  position: relative;
  padding: 0.75rem 1rem 0.25rem;
  flex-shrink: 0;
}

.sidebar__search-input {
  width: 100%;
  padding: 0.5rem 2rem 0.5rem 0.75rem;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius);
  background: var(--input-bg);
  color: var(--color-text);
  font-family: inherit;
  font-size: 0.8125rem;
  transition: border-color var(--transition), background var(--transition);
}

.sidebar__search-input::placeholder {
  color: var(--color-text-muted);
}

.sidebar__search-input:focus {
  outline: none;
  background: var(--input-bg-focus);
  border-color: var(--color-primary);
}

.sidebar__search-clear {
  position: absolute;
  right: 1.35rem;
  top: 50%;
  transform: translateY(-35%);
  border: none;
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
  font-size: 1rem;
  line-height: 1;
  padding: 0.125rem 0.25rem;
  border-radius: 4px;
}

.sidebar__search-clear:hover {
  color: var(--color-text);
  background: var(--color-surface-hover);
}

.sidebar__chat-item {
  list-style: none;
}

.sidebar__chat-row {
  display: flex;
  align-items: center;
  min-width: 0;
  transition: background var(--transition);
}

.sidebar__chat-row .sidebar__chat-link {
  flex: 1;
  min-width: 0;
  padding-right: 0.375rem;
}

.sidebar__chat-actions {
  display: flex;
  align-items: center;
  gap: 0.125rem;
  padding-right: 0.625rem;
  opacity: 0;
  transition: opacity var(--transition);
  flex-shrink: 0;
}

.sidebar__chat-row:hover .sidebar__chat-actions,
.sidebar__chat-row:focus-within .sidebar__chat-actions {
  opacity: 1;
}

@media (hover: none), (max-width: 768px) {
  .sidebar__chat-actions {
    opacity: 1;
  }
}

.sidebar__chat-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.5rem;
  height: 1.5rem;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-muted);
  font-size: 0.875rem;
  line-height: 1;
  cursor: pointer;
  transition: color var(--transition), background var(--transition);
}

.sidebar__chat-action-btn:hover:not(:disabled) {
  color: var(--color-text);
  background: var(--color-surface-hover);
}

.sidebar__chat-action-btn--danger:hover:not(:disabled) {
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 12%, transparent);
}

.sidebar__chat-action-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.sidebar__chat-rename,
.sidebar__chat-confirm {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.45rem 0.75rem 0.45rem 1.5rem;
}

.sidebar__chat-rename--nested,
.sidebar__chat-confirm--nested {
  padding-left: 2rem;
}

.sidebar__chat-rename-input {
  flex: 1;
  min-width: 0;
  padding: 0.25rem 0.5rem;
  border: 1px solid var(--color-primary);
  border-radius: 6px;
  background: var(--input-bg-focus);
  color: var(--color-text);
  font-family: inherit;
  font-size: 0.8125rem;
}

.sidebar__chat-rename-input:focus {
  outline: none;
}

.sidebar__chat-confirm {
  justify-content: space-between;
  background: color-mix(in srgb, var(--color-danger) 8%, transparent);
}

.sidebar__chat-confirm-label {
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--color-text);
}

.sidebar__chat-confirm-buttons {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}

.sidebar__chat-confirm-btn {
  padding: 0.2rem 0.5rem;
  border: 1px solid var(--color-border-subtle);
  border-radius: 6px;
  background: var(--btn-ghost-bg);
  color: var(--color-text);
  font-family: inherit;
  font-size: 0.75rem;
  font-weight: 500;
  cursor: pointer;
}

.sidebar__chat-confirm-btn:hover:not(:disabled) {
  background: var(--btn-ghost-hover);
}

.sidebar__chat-confirm-btn--danger {
  border-color: color-mix(in srgb, var(--color-danger) 40%, transparent);
  color: var(--color-danger);
}

.sidebar__chat-confirm-btn--danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--color-danger) 14%, transparent);
}

.sidebar__chat-error {
  padding: 0.125rem 1rem 0.375rem 1.5rem;
  font-size: 0.75rem;
  color: var(--color-danger);
}
```

- [ ] **Step 4: Run test to verify Task 2 passes**

```powershell
Set-Location frontend; npx vitest run src/components/SidebarChatItem.rtl.test.jsx
```
Expected: PASS (усі 6 кейсів зелені).

- [ ] **Step 5: Commit Task 2**

```powershell
git add frontend/src/components/SidebarChatItem.jsx frontend/src/components/SidebarChatItem.rtl.test.jsx frontend/src/styles/layout.css
git commit -m "feat(chat): add SidebarChatItem component and sidebar management styles"
```

---

### Task 3: Layout Search + Refactor, ChatPage Title Sync & Full Verification

**Files:**
- Modify: `frontend/src/components/Layout.jsx`
- Modify: `frontend/src/pages/ChatPage.jsx`
- Create: `frontend/src/components/Layout.rtl.test.jsx`
- Modify: `frontend/src/pages/ChatPage.rtl.test.jsx`

**Interfaces:**
- Consumes: `useChats() -> { chats, loading, renameChat, deleteChat }` in `Layout.jsx` and `{ chats = [], refreshChats }` in `ChatPage.jsx`.
- Consumes: `filterSidebarChats` in `Layout.jsx` and `SidebarChatItem`.
- Check compatibility: `CuratorNavigation.rtl.test.jsx` mocks `useChats: () => ({ chats: [], loading: false })`. Оскільки пошук показується при `chats.length > 0`, а `renameChat`/`deleteChat` не викликаються при порожньому списку, мок лишається повністю сумісним (варто також перевірити `CuratorNavigation.rtl.test.jsx` у прогоні).

- [ ] **Step 1: Write failing tests in `Layout.rtl.test.jsx` and `ChatPage.rtl.test.jsx`**

Створити `frontend/src/components/Layout.rtl.test.jsx`:

```jsx
// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as AuthContextModule from '../context/AuthContext';
import * as ChatContextModule from '../context/ChatContext';
import * as TourContextModule from '../context/TourContext';
import * as WorkspaceContextModule from '../context/WorkspaceContext';
import Layout from './Layout';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

const SAMPLE_WORKSPACES = [
  { id: 1, name: 'Фізика 101', model_names: ['gemma3:latest'] },
  { id: 2, name: 'Алгебра', model_names: ['llama3.2:latest'] },
];

const SAMPLE_CHATS = [
  { id: 10, title: 'Закони Ньютона', workspace: 1, updated_at: '2026-11-26T10:00:00Z' },
  { id: 11, title: 'Похідні функцій', workspace: 2, updated_at: '2026-11-26T09:00:00Z' },
  { id: 12, title: 'Загальний чат', workspace: null, updated_at: '2026-11-26T08:00:00Z' },
];

describe('Layout sidebar search and chat management', () => {
  let renameChatMock;
  let deleteChatMock;

  beforeEach(() => {
    vi.restoreAllMocks();
    renameChatMock = vi.fn().mockResolvedValue({});
    deleteChatMock = vi.fn().mockResolvedValue(true);

    vi.spyOn(TourContextModule, 'useTour').mockReturnValue({ startTour: vi.fn() });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: SAMPLE_WORKSPACES,
      loading: false,
    });
    vi.spyOn(ChatContextModule, 'useChats').mockReturnValue({
      chats: SAMPLE_CHATS,
      loading: false,
      renameChat: renameChatMock,
      deleteChat: deleteChatMock,
    });
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: { username: 'admin1', is_staff: true, is_curator: false },
      isAdmin: true,
      canManageWorkspaces: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function renderLayout(initialEntry = '/chat/10') {
    return render(
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route index element={<LocationProbe />} />
            <Route path="workspace/:workspaceId" element={<LocationProbe />} />
            <Route path="chat/:chatId" element={<LocationProbe />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
  }

  it('filters chats by search input, clears on button/Escape, and shows empty state', () => {
    renderLayout('/');

    const search = screen.getByRole('searchbox', { name: 'Пошук чатів' });
    fireEvent.change(search, { target: { value: 'Ньютона' } });

    expect(screen.getByRole('link', { name: /Закони Ньютона/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Похідні функцій/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Алгебра$/i })).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'Неіснуючий запит' } });
    expect(screen.getByText('Нічого не знайдено')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Очистити пошук' }));
    expect(search).toHaveValue('');
    expect(screen.getByRole('link', { name: /Похідні функцій/i })).toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'Загальний' } });
    expect(screen.queryByRole('link', { name: /Закони Ньютона/i })).not.toBeInTheDocument();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toHaveValue('');
    expect(screen.getByRole('link', { name: /Закони Ньютона/i })).toBeInTheDocument();
  });

  it('triggers renameChat from sidebar item', async () => {
    renderLayout('/chat/10');

    const renameButtons = screen.getAllByRole('button', { name: 'Перейменувати чат' });
    fireEvent.click(renameButtons[0]);

    const input = screen.getByRole('textbox', { name: 'Нова назва чату' });
    fireEvent.change(input, { target: { value: 'Нова тема з фізики' } });
    fireEvent.submit(input.closest('form'));

    await waitFor(() => {
      expect(renameChatMock).toHaveBeenCalledWith(10, 'Нова тема з фізики');
    });
  });

  it('redirects to workspace when active workspace chat is deleted, and stays when non-active chat is deleted', async () => {
    renderLayout('/chat/10');
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/chat/10');

    // Видаляємо НЕактивний чат (індекс 1 -> id 11)
    let deleteButtons = screen.getAllByRole('button', { name: 'Видалити чат' });
    fireEvent.click(deleteButtons[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити видалення' }));

    await waitFor(() => {
      expect(deleteChatMock).toHaveBeenCalledWith(11);
    });
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/chat/10');

    // Видаляємо АКТИВНИЙ чат (індекс 0 -> id 10, workspace 1)
    deleteButtons = screen.getAllByRole('button', { name: 'Видалити чат' });
    fireEvent.click(deleteButtons[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити видалення' }));

    await waitFor(() => {
      expect(deleteChatMock).toHaveBeenCalledWith(10);
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/workspace/1');
    });
  });

  it('redirects to "/" when active orphan chat is deleted', async () => {
    renderLayout('/chat/12');
    const deleteButtons = screen.getAllByRole('button', { name: 'Видалити чат' });
    fireEvent.click(deleteButtons[2]);
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити видалення' }));

    await waitFor(() => {
      expect(deleteChatMock).toHaveBeenCalledWith(12);
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/');
    });
  });
});
```

У кінець `describe` у `frontend/src/pages/ChatPage.rtl.test.jsx` додати тест синхронізації заголовка з `ChatContext`:

```jsx
  it('syncs header title when active chat is renamed via ChatContext without triggering extra autosave', async () => {
    let currentChats = [
      { id: 55, title: 'Початкова назва', workspace: 10, updated_at: '2026-11-26T10:00:00Z' },
    ];
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: true });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [SAMPLE_WORKSPACE],
    });
    vi.spyOn(ChatContextModule, 'useChats').mockImplementation(() => ({
      chats: currentChats,
      refreshChats: refreshChatsMock,
    }));
    vi.spyOn(api, 'getChat').mockResolvedValue({
      id: 55,
      title: 'Початкова назва',
      model: 'llama3.2:latest',
      workspace: 10,
      messages: [{ role: 'user', content: 'Привіт' }],
    });
    const updateSpy = vi.spyOn(api, 'updateChat').mockResolvedValue({});

    const { rerender } = render(
      <MemoryRouter initialEntries={['/chat/55']}>
        <Routes>
          <Route path="/chat/:chatId" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Початкова назва' })).toBeInTheDocument();
    // Дочекатись скидання skipSaveRef після завантаження
    await new Promise((resolve) => setTimeout(resolve, 20));
    updateSpy.mockClear();

    currentChats = [
      { id: 55, title: 'Перейменований чат', workspace: 10, updated_at: '2026-11-26T10:05:00Z' },
    ];
    rerender(
      <MemoryRouter initialEntries={['/chat/55']}>
        <Routes>
          <Route path="/chat/:chatId" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Перейменований чат' })).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(updateSpy).not.toHaveBeenCalled();
  });
```

- [ ] **Step 2: Run new tests to verify they fail**

```powershell
Set-Location frontend; npx vitest run src/components/Layout.rtl.test.jsx src/pages/ChatPage.rtl.test.jsx
```
Expected: FAIL (немає поля пошуку в `Layout.jsx`, заголовок у `ChatPage.jsx` не синхронізується).

- [ ] **Step 3: Refactor `Layout.jsx` and update `ChatPage.jsx`**

Оновити `frontend/src/components/Layout.jsx`:

```jsx
import { useCallback, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useChats } from '../context/ChatContext';
import { useWorkspaces } from '../context/WorkspaceContext';
import { useTour } from '../context/TourContext';
import { filterSidebarChats } from '../utils/sidebarChats';
import SettingsIcon from './icons/SettingsIcon';
import ProfileIcon from './icons/ProfileIcon';
import TourIcon from './icons/TourIcon';
import SidebarChatItem from './SidebarChatItem';

function workspaceIsActive(location, workspaceId, chats) {
  const path = location.pathname;
  if (path === `/workspace/${workspaceId}`) {
    return true;
  }
  const match = path.match(/^\/chat\/(\d+)$/);
  if (!match) {
    return false;
  }
  const chat = chats.find((item) => String(item.id) === match[1]);
  return chat && String(chat.workspace) === String(workspaceId);
}

function Layout() {
  const { user, isAdmin, canManageWorkspaces } = useAuth();
  const { startTour } = useTour();
  const {
    chats,
    loading: chatsLoading,
    renameChat,
    deleteChat,
  } = useChats();
  const { workspaces, loading: workspacesLoading } = useWorkspaces();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const isAdminSection = location.pathname.startsWith('/admin');
  const isProfileSection = location.pathname.startsWith('/profile');

  const closeMenu = useCallback(() => setMenuOpen(false), []);

  const handleDeleteChat = useCallback(async (chat) => {
    await deleteChat(chat.id);
    const activeMatch = location.pathname.match(/^\/chat\/(\d+)$/);
    if (activeMatch && String(chat.id) === activeMatch[1]) {
      const target = chat.workspace ? `/workspace/${chat.workspace}` : '/';
      navigate(target, { replace: true });
      closeMenu();
    }
  }, [closeMenu, deleteChat, location.pathname, navigate]);

  const { filteredChats, matchingWorkspaceIds, isFiltering } = useMemo(
    () => filterSidebarChats(chats, workspaces, searchQuery),
    [chats, workspaces, searchQuery],
  );

  const chatsByWorkspace = useMemo(() => {
    const map = new Map();
    workspaces.forEach((workspace) => {
      map.set(workspace.id, []);
    });
    filteredChats.forEach((chat) => {
      if (chat.workspace && map.has(chat.workspace)) {
        map.get(chat.workspace).push(chat);
      }
    });
    return map;
  }, [filteredChats, workspaces]);

  const visibleWorkspaces = useMemo(
    () => (isFiltering
      ? workspaces.filter((ws) => matchingWorkspaceIds.has(String(ws.id)))
      : workspaces),
    [isFiltering, matchingWorkspaceIds, workspaces],
  );

  const orphanChats = useMemo(
    () => (isAdmin ? filteredChats.filter((chat) => !chat.workspace) : []),
    [filteredChats, isAdmin],
  );

  const showWorkspaceNav = !isAdmin && visibleWorkspaces.length > 0;
  const showEmptySearch = isFiltering && filteredChats.length === 0 && visibleWorkspaces.length === 0;

  return (
    <div className="layout">
      <header className="header">
        <div className="header__inner">
          <button
            type="button"
            className="header__menu-btn"
            aria-label="Відкрити меню"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <span />
            <span />
            <span />
          </button>

          <h1 className="header__logo">ZROZUMILOAI</h1>

          <div className="header__user">
            <span className="header__username">{user?.username}</span>
            <button
              type="button"
              className="header__tour-btn"
              onClick={startTour}
              data-tour="header-tour-btn"
              aria-label="Інтерактивний гід"
              title="Запустити інтерактивний гід"
            >
              <TourIcon />
              <span>Гід</span>
            </button>
            <NavLink
              to="/profile"
              className={`header__profile-btn${isProfileSection ? ' header__profile-btn--active' : ''}`}
              data-tour="header-profile"
              aria-label="Налаштування профілю"
              title="Налаштування профілю"
            >
              <ProfileIcon />
            </NavLink>
          </div>
        </div>
      </header>

      <div className="layout__body">
        <nav
          className={`sidebar ${menuOpen ? 'sidebar--open' : ''}`}
          aria-label="Головна навігація"
          data-tour="sidebar-nav"
        >
          {chats.length > 0 && (
            <div className="sidebar__search">
              <input
                type="search"
                className="sidebar__search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && searchQuery) {
                    e.preventDefault();
                    setSearchQuery('');
                  }
                }}
                placeholder="Пошук чатів…"
                aria-label="Пошук чатів"
              />
              {searchQuery && (
                <button
                  type="button"
                  className="sidebar__search-clear"
                  aria-label="Очистити пошук"
                  title="Очистити"
                  onClick={() => setSearchQuery('')}
                >
                  ×
                </button>
              )}
            </div>
          )}

          <ul className="sidebar__nav sidebar__nav--scroll">
            {isAdmin && (
              <li>
                <NavLink to="/" end className="sidebar__link" onClick={closeMenu}>
                  Новий чат
                </NavLink>
              </li>
            )}

            {showWorkspaceNav && visibleWorkspaces.map((workspace) => {
              const workspaceChats = chatsByWorkspace.get(workspace.id) || [];
              const isActive = workspaceIsActive(location, workspace.id, chats);

              return (
                <li key={workspace.id} className="sidebar__workspace-group">
                  <NavLink
                    to={`/workspace/${workspace.id}`}
                    className={`sidebar__workspace-link${isActive ? ' active' : ''}`}
                    onClick={closeMenu}
                    title={workspace.model_names?.join(', ') || ''}
                  >
                    <span className="sidebar__workspace-name">{workspace.name}</span>
                    {workspace.model_names?.length > 0 && (
                      <span className="sidebar__workspace-model">
                        {workspace.model_names.join(', ')}
                      </span>
                    )}
                  </NavLink>
                  {workspaceChats.map((chat) => (
                    <SidebarChatItem
                      key={chat.id}
                      chat={chat}
                      nested
                      asListItem={false}
                      onSelect={closeMenu}
                      onRename={renameChat}
                      onDelete={handleDeleteChat}
                    />
                  ))}
                </li>
              );
            })}

            {!isAdmin && !workspacesLoading && workspaces.length === 0 && (
              <li className="sidebar__empty">Немає призначених workspace</li>
            )}

            {isAdmin && visibleWorkspaces.length > 0 && (
              <>
                <li className="sidebar__section" aria-hidden="true">
                  Workspaces
                </li>
                {visibleWorkspaces.map((workspace) => {
                  const workspaceChats = chatsByWorkspace.get(workspace.id) || [];
                  const isActive = workspaceIsActive(location, workspace.id, chats);

                  return (
                    <li key={workspace.id} className="sidebar__workspace-group">
                      <NavLink
                        to={`/workspace/${workspace.id}`}
                        className={`sidebar__workspace-link${isActive ? ' active' : ''}`}
                        onClick={closeMenu}
                      >
                        <span className="sidebar__workspace-name">{workspace.name}</span>
                      </NavLink>
                      {workspaceChats.map((chat) => (
                        <SidebarChatItem
                          key={chat.id}
                          chat={chat}
                          nested
                          asListItem={false}
                          onSelect={closeMenu}
                          onRename={renameChat}
                          onDelete={handleDeleteChat}
                        />
                      ))}
                    </li>
                  );
                })}
              </>
            )}

            {isAdmin && orphanChats.length > 0 && (
              <>
                <li className="sidebar__section" aria-hidden="true">
                  Без workspace
                </li>
                {orphanChats.map((chat) => (
                  <SidebarChatItem
                    key={chat.id}
                    chat={chat}
                    onSelect={closeMenu}
                    onRename={renameChat}
                    onDelete={handleDeleteChat}
                  />
                ))}
              </>
            )}

            {isAdmin && filteredChats.length > 0 && workspaces.length === 0 && orphanChats.length === 0 && (
              <>
                <li className="sidebar__section" aria-hidden="true">
                  Збережені чати
                </li>
                {filteredChats.map((chat) => (
                  <SidebarChatItem
                    key={chat.id}
                    chat={chat}
                    onSelect={closeMenu}
                    onRename={renameChat}
                    onDelete={handleDeleteChat}
                  />
                ))}
              </>
            )}

            {showEmptySearch && (
              <li className="sidebar__empty">Нічого не знайдено</li>
            )}

            {(chatsLoading || workspacesLoading) && chats.length === 0 && (
              <li className="sidebar__chat-loading">Завантаження…</li>
            )}
          </ul>

          {canManageWorkspaces && (
            <div className="sidebar__footer">
              <NavLink
                to={isAdmin ? '/admin' : '/admin/workspaces'}
                className={`sidebar__admin-btn${isAdminSection ? ' sidebar__admin-btn--active' : ''}`}
                onClick={closeMenu}
                aria-label={isAdmin ? 'Адміністрування' : 'Кабінет куратора'}
                title={isAdmin ? 'Адміністрування' : 'Кабінет куратора'}
              >
                <SettingsIcon />
                <span>{isAdmin ? 'Адміністрування' : 'Кабінет куратора'}</span>
              </NavLink>
            </div>
          )}
        </nav>

        {menuOpen && (
          <button
            type="button"
            className="sidebar-overlay"
            aria-label="Закрити меню"
            onClick={closeMenu}
          />
        )}

        <main className="main-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export default Layout;
```

Оновити `frontend/src/pages/ChatPage.jsx`:
- Замінити `const { refreshChats } = useChats();` на `const { chats = [], refreshChats } = useChats();`.
- Додати `syncedTitleRef`, `prevChatIdRef`, `prevSidebarTitleRef` та ефект синхронізації (оновлює локальний `title` лише коли реально змінюється `activeSidebarChat?.title` у `ChatContext`, і не перезаписує локальний заголовок під час `sendMessage`):

```javascript
  const activeSidebarChat = useMemo(
    () => (chatId ? chats.find((item) => String(item.id) === String(chatId)) : null),
    [chats, chatId],
  );
  const syncedTitleRef = useRef(null);
  const prevChatIdRef = useRef(chatId);
  const prevSidebarTitleRef = useRef(activeSidebarChat?.title ?? null);

  useEffect(() => {
    if (prevChatIdRef.current !== chatId) {
      prevChatIdRef.current = chatId;
      prevSidebarTitleRef.current = activeSidebarChat?.title ?? null;
      return;
    }

    const nextSidebarTitle = activeSidebarChat?.title ?? null;
    if (!chatId || loadingChat || !nextSidebarTitle) {
      prevSidebarTitleRef.current = nextSidebarTitle;
      return;
    }

    if (prevSidebarTitleRef.current !== null && prevSidebarTitleRef.current !== nextSidebarTitle) {
      syncedTitleRef.current = nextSidebarTitle;
      setTitle(nextSidebarTitle);
    }
    prevSidebarTitleRef.current = nextSidebarTitle;
  }, [chatId, loadingChat, activeSidebarChat?.title]);
```

- На початку ефекту автозбереження (перед `const timer = setTimeout(...)`):

```javascript
  useEffect(() => {
    if (syncedTitleRef.current !== null && syncedTitleRef.current === title) {
      syncedTitleRef.current = null;
      return undefined;
    }
    if (!chatId || loadingChat || streaming || skipSaveRef.current) return undefined;
    if (messages.length === 0) return undefined;
    ...
```

- [ ] **Step 4: Run targeted tests, lint, full test suite, and production build**

```powershell
Set-Location frontend; npx vitest run src/components/Layout.rtl.test.jsx src/pages/ChatPage.rtl.test.jsx src/components/CuratorNavigation.rtl.test.jsx; npm run lint; npm test; npm run build
```
Expected: усі тести PASS, `npm run lint` — 0 попереджень/помилок, `npm test` — усі файли PASS, `npm run build` — успішна збірка.

- [ ] **Step 5: Commit Task 3**

```powershell
git add frontend/src/components/Layout.jsx frontend/src/components/Layout.rtl.test.jsx frontend/src/pages/ChatPage.jsx frontend/src/pages/ChatPage.rtl.test.jsx
git commit -m "feat(chat): integrate sidebar search, inline actions and ChatPage title sync"
```
