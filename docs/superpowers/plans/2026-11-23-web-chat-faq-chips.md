# Web Chat FAQ Chips & Welcome Card Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the active workspace greeting card and 1-click FAQ chips in empty web chats using existing `embed_greeting` and `embed_faq_questions` workspace settings with zero database migrations or new npm dependencies.

**Architecture:** Extend `WorkspaceBriefSerializer` (`GET /api/workspaces/my/`) via a shared `normalize_faq_questions` helper so the frontend already has greeting/FAQ data per workspace with zero extra API requests. Extract a pure+presentational `ChatEmptyState` component in React, share one `sendMessage` helper in `ChatPage.jsx` for form submissions and 1-click FAQ chip triggers, and add an optional context refresh hook (`useOptionalWorkspaces`) so admin edits update active chat greetings immediately.

**Tech Stack:** Python 3.12, Django 5.2 + DRF, React 18.3.1, Vite 5.4.11, CSS3 custom properties, ESLint 9 (`--max-warnings=0`), Vitest 2.1.9 + React Testing Library 16.3.3.

## Global Constraints

- Zero DB migrations (`backend/workspaces/migrations/` untouched) and zero new npm packages (`frontend/package.json` untouched).
- Follow PEP 8, HTML5, CSS3, and ESLint 9 (`npm run lint` -> `eslint src --max-warnings=0`, 0 errors / 0 warnings; `react-hooks/exhaustive-deps` and `no-unused-vars` enforced).
- All user-facing UI copy matches `docs/superpowers/specs/2026-11-23-web-chat-faq-chips-design.md` in Ukrainian.
- Every React Testing Library file begins with `// @vitest-environment jsdom`, imports `@testing-library/jest-dom/vitest`, and calls `cleanup()` in `afterEach`.
- No silent `try/catch` blocks: background callback errors must log via `console.warn`.
- All Windows commands must be PowerShell 5.1 compatible (no `&&` chaining; use separate lines or `;`).

---

## File Structure Map

- Modify: `backend/workspaces/serializers.py` — extract `normalize_faq_questions`, update `WorkspaceSerializer.validate_embed_faq_questions` and `WorkspaceBriefSerializer` (`embed_greeting`, `embed_faq_questions`)
- Create: `backend/workspaces/tests/test_my_workspaces_faq.py` — API tests for `GET /api/workspaces/my/` greeting & FAQ serialization
- Create: `frontend/src/components/chat/ChatEmptyState.jsx` — `MAX_FAQ_CHIPS`, `DEFAULT_EMPTY_HINT`, `FAQ_EMPTY_HINT`, `resolveWorkspaceWelcome`, and `ChatEmptyState` component
- Create: `frontend/src/components/chat/ChatEmptyState.rtl.test.jsx` — RTL + unit tests for welcome resolution, FAQ rendering, clicks, and disabled state
- Modify: `frontend/src/pages/ChatPage.jsx` — extract `sendMessage`, add `handleSelectFaq`, render `<ChatEmptyState />` when `messages.length === 0`
- Modify: `frontend/src/pages/ChatPage.rtl.test.jsx` — RTL tests for 1-click FAQ chip streaming and no-model disabled state
- Modify: `frontend/src/styles/chat.css` — theme-aware styles for `.chat-empty__card`, `.chat-empty__avatar`, `.chat-empty__greeting`, `.chat-empty__hint`, `.chat-faq`, `.chat-faq__chip`
- Modify: `frontend/src/context/WorkspaceContext.jsx` — export `useOptionalWorkspaces()` returning nullable context outside `WorkspaceProvider`
- Modify: `frontend/src/pages/workspaces/useWorkspacesAdmin.js` — accept optional `onWorkspacesChange` callback and invoke inside `try/catch` after save/delete
- Modify: `frontend/src/pages/WorkspacesPage.jsx` — pass `useOptionalWorkspaces()?.refreshWorkspaces` into `useWorkspacesAdmin`
- Modify: `frontend/src/pages/workspaces/WorkspaceModal.jsx` — update labels for `workspace_embed_greeting` and `workspace_embed_faq`
- Modify: `frontend/src/pages/workspaces/useWorkspacesAdmin.test.jsx` — tests for `onWorkspacesChange` invocation/error safety and updated `WorkspaceModal` labels

---

### Task 1: Backend — `normalize_faq_questions` & `WorkspaceBriefSerializer` Greeting/FAQ Fields

**Files:**
- Modify: `backend/workspaces/serializers.py:1-16,132-149,252-265`
- Test: `backend/workspaces/tests/test_my_workspaces_faq.py`

**Interfaces:**
- Consumes: `Workspace.embed_greeting` (`CharField`), `Workspace.embed_faq_questions` (`JSONField`).
- Produces:
  - `normalize_faq_questions(raw_faq: Any) -> list[str]` (up to 8 unique trimmed non-empty strings, max 200 chars each; `[]` for non-list inputs).
  - `WorkspaceBriefSerializer` responses including `embed_greeting: str` and `embed_faq_questions: list[str]` via `GET /api/workspaces/my/`.

- [ ] **Step 1: Write the failing backend tests for `/api/workspaces/my/` FAQ & greeting**

Create `backend/workspaces/tests/test_my_workspaces_faq.py`:
```python
"""Tests for greeting and FAQ fields in GET /api/workspaces/my/."""
from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from workspaces.models import Workspace

User = get_user_model()


class MyWorkspacesFaqTests(APITestCase):
    """Перевірка передачі привітання та FAQ у WorkspaceBriefSerializer."""

    def setUp(self):
        self.user = User.objects.create_user(
            username='student_ua',
            password='password123',
        )
        self.admin = User.objects.create_user(
            username='admin_ua',
            password='password123',
            is_staff=True,
        )
        self.assigned_ws = Workspace.objects.create(
            name='Python 101',
            model_names=['llama3.2:latest'],
            embed_greeting='  Вітаю на курсі Python!  ',
            embed_faq_questions=[
                '  Як здати проєкт?  ',
                '',
                'Як здати проєкт?',
                None,
                123,
                {'bad': True},
                'Питання 2',
                'Питання 3',
                'Питання 4',
                'Питання 5',
                'Питання 6',
                'Питання 7',
                'Питання 8',
                'Питання 9 понад ліміт',
            ],
        )
        self.assigned_ws.users.add(self.user)

        self.unassigned_ws = Workspace.objects.create(
            name='Інший курс',
            model_names=['llama3.2:latest'],
            embed_greeting='',
            embed_faq_questions=[],
        )

    def test_assigned_user_receives_normalized_greeting_and_faq(self):
        self.client.force_authenticate(user=self.user)
        response = self.client.get(reverse('workspace_my'))

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)
        item = response.data[0]
        self.assertEqual(item['id'], self.assigned_ws.id)
        self.assertEqual(item['embed_greeting'], 'Вітаю на курсі Python!')
        self.assertEqual(
            item['embed_faq_questions'],
            [
                'Як здати проєкт?',
                'Питання 2',
                'Питання 3',
                'Питання 4',
                'Питання 5',
                'Питання 6',
                'Питання 7',
                'Питання 8',
            ],
        )

    def test_admin_receives_empty_defaults_and_handles_non_list_faq(self):
        Workspace.objects.filter(id=self.unassigned_ws.id).update(
            embed_faq_questions={'unexpected': 'dict'},
        )

        self.client.force_authenticate(user=self.admin)
        response = self.client.get(reverse('workspace_my'))

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        by_id = {ws['id']: ws for ws in response.data}
        unassigned = by_id[self.unassigned_ws.id]
        self.assertEqual(unassigned['embed_greeting'], '')
        self.assertEqual(unassigned['embed_faq_questions'], [])

    def test_workspace_serializer_still_rejects_non_string_faq_item(self):
        self.client.force_authenticate(user=self.admin)
        url = reverse('workspace_detail', args=[self.unassigned_ws.id])
        response = self.client.patch(
            url,
            {'embed_faq_questions': ['Валідне', 123]},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('embed_faq_questions', response.data)
```

- [ ] **Step 2: Run test to verify it fails**

Run from repo root:
```powershell
backend\.venv\Scripts\python.exe backend\manage.py test workspaces.tests.test_my_workspaces_faq
```
Expected: FAIL with `KeyError: 'embed_greeting'` because `WorkspaceBriefSerializer` does not include `embed_greeting` or `embed_faq_questions`.

- [ ] **Step 3: Implement `normalize_faq_questions` and update `WorkspaceBriefSerializer` in `backend/workspaces/serializers.py`**

In `backend/workspaces/serializers.py`, add constants and `normalize_faq_questions` below `LLM_PROVIDER_CHOICES` (lines 11–13):
```python
MAX_FAQ_QUESTIONS = 8
MAX_FAQ_LENGTH = 200


def normalize_faq_questions(raw_faq):
    """Нормалізувати список коротких FAQ: лише непорожні унікальні рядки (до 8)."""
    if not isinstance(raw_faq, list):
        return []
    cleaned = []
    seen = set()
    for item in raw_faq:
        if not isinstance(item, str):
            continue
        text = item.strip()[:MAX_FAQ_LENGTH]
        if not text or text in seen:
            continue
        seen.add(text)
        cleaned.append(text)
        if len(cleaned) >= MAX_FAQ_QUESTIONS:
            break
    return cleaned
```

Update `WorkspaceSerializer.validate_embed_faq_questions` (lines 132–148):
```python
    def validate_embed_faq_questions(self, value):
        """Список рядків FAQ для чату, Telegram та embed (макс. 8 коротких питань)."""
        if value is None or value == '':
            return []
        if not isinstance(value, list):
            raise serializers.ValidationError('FAQ має бути списком рядків')
        for item in value:
            if not isinstance(item, str):
                raise serializers.ValidationError('Некоректний список FAQ')
        return normalize_faq_questions(value)
```

Update `WorkspaceBriefSerializer` (lines 252–265):
```python
class WorkspaceBriefSerializer(serializers.ModelSerializer):
    """Workspace info for chat selection."""

    embed_greeting = serializers.SerializerMethodField()
    embed_faq_questions = serializers.SerializerMethodField()

    class Meta:
        model = Workspace
        fields = (
            'id',
            'name',
            'system_prompt',
            'temperature',
            'model_names',
            'llm_provider',
            'embed_greeting',
            'embed_faq_questions',
        )
        read_only_fields = fields

    def get_embed_greeting(self, obj):
        return obj.embed_greeting.strip() if isinstance(obj.embed_greeting, str) else ''

    def get_embed_faq_questions(self, obj):
        return normalize_faq_questions(obj.embed_faq_questions)
```

- [ ] **Step 4: Run backend tests to verify pass**

Run from repo root:
```powershell
backend\.venv\Scripts\python.exe backend\manage.py test workspaces.tests.test_my_workspaces_faq
backend\.venv\Scripts\python.exe backend\manage.py test workspaces
```
Expected: All `workspaces` tests pass cleanly (`OK`).

- [ ] **Step 5: Commit Task 1**

```powershell
git add backend/workspaces/serializers.py backend/workspaces/tests/test_my_workspaces_faq.py
git commit -m "feat(workspaces): expose greeting and FAQ questions in WorkspaceBriefSerializer"
```

---

### Task 2: Frontend — `ChatEmptyState`, `ChatPage` 1-Click FAQ Sending & Styles

**Files:**
- Create: `frontend/src/components/chat/ChatEmptyState.jsx`
- Create: `frontend/src/components/chat/ChatEmptyState.rtl.test.jsx`
- Modify: `frontend/src/pages/ChatPage.jsx:9,220-301,419-423`
- Modify: `frontend/src/pages/ChatPage.rtl.test.jsx:100-146`
- Modify: `frontend/src/styles/chat.css:106-114`

**Interfaces:**
- Consumes: `activeWorkspace` (`{ id, name, embed_greeting?, embed_faq_questions? }`) in `ChatPage.jsx`, `startStream` from `useChatStream()`.
- Produces:
  - `MAX_FAQ_CHIPS = 8`, `DEFAULT_EMPTY_HINT`, `FAQ_EMPTY_HINT`, `resolveWorkspaceWelcome(workspace)`, default export `ChatEmptyState({ workspace, disabled, onSelectFaq })`.

- [ ] **Step 1: Write failing RTL tests for `ChatEmptyState` and `ChatPage` FAQ chips**

Create `frontend/src/components/chat/ChatEmptyState.rtl.test.jsx`:
```jsx
// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ChatEmptyState, {
  DEFAULT_EMPTY_HINT,
  FAQ_EMPTY_HINT,
  MAX_FAQ_CHIPS,
  resolveWorkspaceWelcome,
} from './ChatEmptyState';

describe('resolveWorkspaceWelcome', () => {
  it('returns plain hint when workspace is null', () => {
    expect(resolveWorkspaceWelcome(null)).toEqual({
      isWorkspace: false,
      greeting: DEFAULT_EMPTY_HINT,
      faqQuestions: [],
    });
  });

  it('builds default greeting when embed_greeting is empty', () => {
    expect(resolveWorkspaceWelcome({ id: 1, name: 'Алгебра' })).toEqual({
      isWorkspace: true,
      greeting: 'Вітаю! Я Помічник workspace «Алгебра».',
      faqQuestions: [],
    });
  });

  it('trims custom greeting, deduplicates FAQ strings, and enforces max limit', () => {
    const rawFaq = [
      '  Перше питання  ',
      '',
      null,
      42,
      'Перше питання',
      'Друге',
      'Третє',
      'Четверте',
      'Пʼяте',
      'Шосте',
      'Сьоме',
      'Восьме',
      'Девʼяте поза лімітом',
    ];
    const resolved = resolveWorkspaceWelcome({
      id: 2,
      name: 'Фізика',
      embed_greeting: '  Вітаю на курсі!  ',
      embed_faq_questions: rawFaq,
    });

    expect(resolved.isWorkspace).toBe(true);
    expect(resolved.greeting).toBe('Вітаю на курсі!');
    expect(resolved.faqQuestions).toHaveLength(MAX_FAQ_CHIPS);
    expect(resolved.faqQuestions[0]).toBe('Перше питання');
    expect(resolved.faqQuestions).not.toContain('Девʼяте поза лімітом');
  });
});

describe('ChatEmptyState component', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders plain prompt when workspace is missing', () => {
    render(<ChatEmptyState workspace={null} />);
    expect(screen.getByText(DEFAULT_EMPTY_HINT)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Швидкі питання' })).not.toBeInTheDocument();
  });

  it('renders default workspace greeting without FAQ group when list is empty', () => {
    render(<ChatEmptyState workspace={{ id: 1, name: 'Біологія', embed_faq_questions: [] }} />);
    expect(screen.getByText('Вітаю! Я Помічник workspace «Біологія».')).toBeInTheDocument();
    expect(screen.getByText(DEFAULT_EMPTY_HINT)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Швидкі питання' })).not.toBeInTheDocument();
  });

  it('renders custom greeting and FAQ chips and triggers callback on click', () => {
    const onSelectFaq = vi.fn();
    render(
      <ChatEmptyState
        workspace={{
          id: 3,
          name: 'Історія',
          embed_greeting: 'Питайте про лекції!',
          embed_faq_questions: ['Коли іспит?', 'Які теми на залік?'],
        }}
        onSelectFaq={onSelectFaq}
      />,
    );

    expect(screen.getByText('Питайте про лекції!')).toBeInTheDocument();
    expect(screen.getByText(FAQ_EMPTY_HINT)).toBeInTheDocument();

    const group = screen.getByRole('group', { name: 'Швидкі питання' });
    expect(group).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Коли іспит?' }));
    expect(onSelectFaq).toHaveBeenCalledTimes(1);
    expect(onSelectFaq).toHaveBeenCalledWith('Коли іспит?');
  });

  it('disables FAQ chips when disabled prop is true', () => {
    const onSelectFaq = vi.fn();
    render(
      <ChatEmptyState
        workspace={{
          id: 3,
          name: 'Історія',
          embed_faq_questions: ['Коли іспит?'],
        }}
        disabled
        onSelectFaq={onSelectFaq}
      />,
    );

    const chip = screen.getByRole('button', { name: 'Коли іспит?' });
    expect(chip).toBeDisabled();
    fireEvent.click(chip);
    expect(onSelectFaq).not.toHaveBeenCalled();
  });
});
```

Append two FAQ integration tests inside `describe('ChatPage RTL interactions', ...)` in `frontend/src/pages/ChatPage.rtl.test.jsx` (before the closing `});` at line 146):
```jsx
  it('renders workspace greeting and sends FAQ chip question in one click without losing input draft', async () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: false });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [{
        ...SAMPLE_WORKSPACE,
        embed_greeting: 'Вітаю на курсі лідерства!',
        embed_faq_questions: ['Яка програма курсу?', 'Як отримати сертифікат?'],
      }],
    });
    const createChatSpy = vi.spyOn(api, 'createChat').mockResolvedValue({ id: 91 });
    const streamSpy = vi.spyOn(api, 'chatStream').mockImplementation(
      async (_model, _messages, onChunk) => {
        onChunk({ message: { content: 'Програма складається з 5 модулів.' } });
      },
    );

    renderChatAt('/workspace/10');

    expect(await screen.findByText('Вітаю на курсі лідерства!')).toBeInTheDocument();
    const chip = screen.getByRole('button', { name: 'Яка програма курсу?' });
    await waitFor(() => expect(chip).not.toBeDisabled());

    const textarea = screen.getByLabelText('Текст повідомлення');
    fireEvent.change(textarea, { target: { value: 'Моя чернетка' } });

    fireEvent.click(chip);

    await waitFor(() => {
      expect(createChatSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'llama3.2:latest',
          workspace: 10,
          messages: [{ role: 'user', content: 'Яка програма курсу?' }],
        }),
      );
      expect(streamSpy).toHaveBeenCalledWith(
        'llama3.2:latest',
        [{ role: 'user', content: 'Яка програма курсу?' }],
        expect.any(Function),
        10,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    expect(await screen.findByText('Програма складається з 5 модулів.')).toBeInTheDocument();
    expect(screen.queryByText('Вітаю на курсі лідерства!')).not.toBeInTheDocument();
    expect(textarea).toHaveValue('Моя чернетка');
  });

  it('disables FAQ chips when no chat models are available', async () => {
    vi.spyOn(api, 'getModels').mockResolvedValue({ models: [] });
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({ isAdmin: false });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [{
        ...SAMPLE_WORKSPACE,
        model_names: [],
        embed_faq_questions: ['Питання без моделі'],
      }],
    });
    const createChatSpy = vi.spyOn(api, 'createChat');

    renderChatAt('/workspace/10');

    const chip = await screen.findByRole('button', { name: 'Питання без моделі' });
    expect(chip).toBeDisabled();
    fireEvent.click(chip);
    expect(createChatSpy).not.toHaveBeenCalled();
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run from `frontend/`:
```powershell
npx vitest run src/components/chat/ChatEmptyState.rtl.test.jsx src/pages/ChatPage.rtl.test.jsx
```
Expected: FAIL because `ChatEmptyState.jsx` does not exist yet and `ChatPage.jsx` does not render workspace greeting or FAQ chips.

- [ ] **Step 3: Implement `ChatEmptyState.jsx`, update `ChatPage.jsx` and `chat.css`**

Create `frontend/src/components/chat/ChatEmptyState.jsx`:
```jsx
export const MAX_FAQ_CHIPS = 8;
export const DEFAULT_EMPTY_HINT = 'Напишіть повідомлення, щоб почати розмову';
export const FAQ_EMPTY_HINT = 'Оберіть швидке питання або напишіть своє нижче';

/**
 * Повертає привітання та очищений список унікальних FAQ-питань для порожнього чату.
 * @param {object | null | undefined} workspace
 */
export function resolveWorkspaceWelcome(workspace) {
  if (!workspace) {
    return {
      isWorkspace: false,
      greeting: DEFAULT_EMPTY_HINT,
      faqQuestions: [],
    };
  }

  const customGreeting = typeof workspace.embed_greeting === 'string'
    ? workspace.embed_greeting.trim()
    : '';
  const greeting = customGreeting
    || (workspace.name ? `Вітаю! Я Помічник workspace «${workspace.name}».` : DEFAULT_EMPTY_HINT);

  const rawFaq = Array.isArray(workspace.embed_faq_questions)
    ? workspace.embed_faq_questions
    : [];
  const faqQuestions = [];
  const seen = new Set();

  for (const item of rawFaq) {
    if (typeof item !== 'string') {
      continue;
    }
    const text = item.trim();
    if (!text || seen.has(text)) {
      continue;
    }
    seen.add(text);
    faqQuestions.push(text);
    if (faqQuestions.length >= MAX_FAQ_CHIPS) {
      break;
    }
  }

  return {
    isWorkspace: true,
    greeting,
    faqQuestions,
  };
}

/**
 * Порожній стан веб-чату: привітання workspace та 1-клікові FAQ-чіпи.
 * @param {object} props
 * @param {object | null} [props.workspace=null] - Активний workspace або null
 * @param {boolean} [props.disabled=false] - Блокування кліку (немає моделі або триває генерація)
 * @param {(question: string) => void} [props.onSelectFaq] - Обробник вибору FAQ-питання
 */
export default function ChatEmptyState({
  workspace = null,
  disabled = false,
  onSelectFaq,
}) {
  const { isWorkspace, greeting, faqQuestions } = resolveWorkspaceWelcome(workspace);

  if (!isWorkspace) {
    return (
      <div className="chat-empty">
        <p>{greeting}</p>
      </div>
    );
  }

  return (
    <div className="chat-empty">
      <div className="chat-empty__card">
        <img
          src="/zrozumilo-assistant.png"
          alt=""
          className="chat-empty__avatar"
          width={44}
          height={44}
        />
        <p className="chat-empty__greeting">{greeting}</p>
        <p className="chat-empty__hint">
          {faqQuestions.length > 0 ? FAQ_EMPTY_HINT : DEFAULT_EMPTY_HINT}
        </p>
        {faqQuestions.length > 0 && (
          <div className="chat-faq" role="group" aria-label="Швидкі питання">
            {faqQuestions.map((question) => (
              <button
                key={question}
                type="button"
                className="chat-faq__chip"
                disabled={disabled}
                onClick={() => onSelectFaq?.(question)}
              >
                {question}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
```

In `frontend/src/pages/ChatPage.jsx`:
1. Add import alongside `ChatInput` (line 9):
```jsx
import ChatEmptyState from '../components/chat/ChatEmptyState';
```
2. Replace `handleSend` (lines 220–301) with shared `sendMessage`, `handleSend`, and `handleSelectFaq`:
```jsx
  const sendMessage = async (rawText, { clearInput = false } = {}) => {
    const trimmed = rawText?.trim();
    if (!trimmed || !selectedModel || loading || streaming) return;

    if (workspaceLocked && !selectedWorkspaceId) {
      return;
    }

    const userMessage = { role: 'user', content: trimmed };
    const newMessages = [...messages, userMessage];
    const chatTitle = title === 'Новий чат' ? buildChatTitle(userMessage.content) : title;
    const workspaceId = selectedWorkspaceId ? Number(selectedWorkspaceId) : null;

    setMessages([...newMessages, { role: 'assistant', content: '' }]);
    if (clearInput) {
      setInput('');
    }
    setTitle(chatTitle);

    let activeChatId = chatId;

    await startStream({
      apiCall: async (signal, handleChunk) => {
        if (!activeChatId) {
          const created = await api.createChat({
            title: chatTitle,
            model: selectedModel,
            workspace: workspaceId,
            messages: newMessages,
          });
          activeChatId = String(created.id);
          localChatIdRef.current = activeChatId;
          skipSaveRef.current = true;
          navigate(`/chat/${created.id}`, { replace: true });
          refreshChats();
        }

        await api.chatStream(
          selectedModel,
          newMessages,
          handleChunk,
          workspaceId,
          { signal },
        );
      },
      onChunk: (textChunk) => {
        setMessages((prev) => {
          if (!prev.length) return prev;
          const last = prev[prev.length - 1];
          if (last.role !== 'assistant') return prev;
          return [
            ...prev.slice(0, -1),
            { ...last, content: last.content + textChunk },
          ];
        });
        if (isAtBottomRef.current) {
          scrollToBottom('auto');
        }
      },
      onSources: (sources) => {
        setMessages((prev) => applyStreamChunk(prev, { sources }, { metaOnly: true }));
      },
      onMeta: (meta) => {
        setMessages((prev) => applyStreamChunk(prev, meta, { metaOnly: true }));
      },
      onError: (err) => {
        setMessages((prev) => {
          if (!prev.length) return prev;
          const last = prev[prev.length - 1];
          if (last.role !== 'assistant') return prev;
          return [
            ...prev.slice(0, -1),
            { ...last, content: formatChatError(err) },
          ];
        });
      },
      onDone: () => {
        skipSaveRef.current = false;
        if (activeChatId) {
          refreshChats();
        }
      },
    });
  };

  const handleSend = async (event) => {
    event?.preventDefault?.();
    await sendMessage(input, { clearInput: true });
  };

  const handleSelectFaq = (question) => {
    sendMessage(question, { clearInput: false });
  };
```
3. Before `return (` (around line 376) compute `isChatDisabled`, and replace the `.chat-empty` block (lines 419–423) with `<ChatEmptyState />`:
```jsx
  const isChatDisabled = !selectedModel || (workspaceLocked && !selectedWorkspaceId) || loading || streaming;
```
```jsx
          {messages.length === 0 && (
            <ChatEmptyState
              workspace={activeWorkspace}
              disabled={isChatDisabled}
              onSelectFaq={handleSelectFaq}
            />
          )}
```
And on `<ChatInput />` (line 471), keep existing `disabled={!selectedModel || (workspaceLocked && !selectedWorkspaceId)}`.

In `frontend/src/styles/chat.css`, expand `.chat-empty` (replacing lines 106–112) and add card/chip rules cleanly:
```css
.chat-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  padding: 1.5rem 1rem;
  color: var(--color-text-muted);
}

.chat-empty__card {
  max-width: 560px;
  width: 100%;
  padding: 1.5rem 1.25rem;
  text-align: center;
  background: var(--color-surface-solid);
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-soft);
}

.chat-empty__avatar {
  display: block;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  object-fit: cover;
  margin: 0 auto 0.75rem;
}

.chat-empty__greeting {
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.5;
  color: var(--color-text);
}

.chat-empty__hint {
  margin-top: 0.375rem;
  font-size: 0.875rem;
  color: var(--color-text-muted);
}

.chat-faq {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
  margin-top: 1.125rem;
}

.chat-faq__chip {
  max-width: 100%;
  padding: 0.5rem 0.9rem;
  border: 1px solid var(--color-border-subtle);
  border-radius: 999px;
  background: var(--btn-ghost-bg);
  color: var(--color-text);
  font-family: var(--font);
  font-size: 0.875rem;
  line-height: 1.35;
  white-space: normal;
  word-break: break-word;
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--transition),
    background var(--transition),
    color var(--transition);
}

.chat-faq__chip:hover:not(:disabled) {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.chat-faq__chip:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.chat-faq__chip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

@media (prefers-reduced-motion: reduce) {
  .chat-faq__chip {
    transition: none;
  }
}
```

- [ ] **Step 4: Run RTL tests and lint to verify pass**

Run from `frontend/`:
```powershell
npx vitest run src/components/chat/ChatEmptyState.rtl.test.jsx src/pages/ChatPage.rtl.test.jsx
npm run lint
```
Expected: Both test suites PASS cleanly (zero warnings/noise) and `npm run lint` exits 0 with 0 warnings.

- [ ] **Step 5: Commit Task 2**

```powershell
git add frontend/src/components/chat/ChatEmptyState.jsx frontend/src/components/chat/ChatEmptyState.rtl.test.jsx frontend/src/pages/ChatPage.jsx frontend/src/pages/ChatPage.rtl.test.jsx frontend/src/styles/chat.css
git commit -m "feat(chat): render workspace greeting and 1-click FAQ chips in empty web chat"
```

---

### Task 3: Frontend — `WorkspaceContext` Live Sync & Admin Modal Label Polish

**Files:**
- Modify: `frontend/src/context/WorkspaceContext.jsx:50-56`
- Modify: `frontend/src/pages/workspaces/useWorkspacesAdmin.js:28-36,267-297`
- Modify: `frontend/src/pages/WorkspacesPage.jsx:1-10`
- Modify: `frontend/src/pages/workspaces/WorkspaceModal.jsx:92-104`
- Test: `frontend/src/pages/workspaces/useWorkspacesAdmin.test.jsx:250-261,390-405`

**Interfaces:**
- Consumes: `refreshWorkspaces()` from `WorkspaceContext`.
- Produces:
  - `useOptionalWorkspaces()` returning `{ workspaces, loading, error, refreshWorkspaces } | null`
  - `useWorkspacesAdmin({ ..., onWorkspacesChange = null } = {})` calling `onWorkspacesChange` inside `try/catch` (`console.warn` on error) after successful save/delete
  - Updated labels in `WorkspaceModal.jsx` reflecting Web Chat + Widget + Telegram reuse.

- [ ] **Step 1: Write failing tests for `onWorkspacesChange` sync and modal labels**

In `frontend/src/pages/workspaces/useWorkspacesAdmin.test.jsx`, add tests inside `describe('useWorkspacesAdmin hook', ...)` and `describe('WorkspaceModal component', ...)`:
```jsx
  it('calls onWorkspacesChange after save and delete and warns without throwing if it rejects', async () => {
    vi.spyOn(api, 'createWorkspace').mockResolvedValue({ id: 55, name: 'Synced WS' });
    vi.spyOn(api, 'deleteWorkspace').mockResolvedValue({});
    vi.spyOn(api, 'getWorkspaces').mockResolvedValue([]);
    vi.spyOn(api, 'getUsers').mockResolvedValue([]);
    vi.spyOn(api, 'getModels').mockResolvedValue({ models: [] });
    vi.spyOn(api, 'getTelegramBots').mockResolvedValue([]);
    globalThis.window.confirm = vi.fn().mockReturnValue(true);

    const onWorkspacesChange = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Refresh failed'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    let hookValue;
    function TestComponent() {
      hookValue = useWorkspacesAdmin({ onWorkspacesChange });
      return React.createElement('div');
    }

    renderToString(React.createElement(TestComponent));

    hookValue.openCreateForm();
    hookValue.handleNameChange({ target: { value: 'Synced WS' } });
    await hookValue.handleSave();
    expect(onWorkspacesChange).toHaveBeenCalledTimes(1);

    await expect(hookValue.handleDelete(55, 'Synced WS')).resolves.not.toThrow();
    expect(onWorkspacesChange).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalledWith(
      'Failed to refresh workspace context:',
      expect.any(Error),
    );
  });
```
And inside `describe('WorkspaceModal component', ...)` check:
```jsx
  it('renders clarified greeting and FAQ labels shared across chat, Telegram, and widget', () => {
    const html = renderToString(
      <WorkspaceModal
        {...defaultProps}
        formMode="create"
      />,
    );

    expect(html).toContain('Привітання чату / віджета (опційно)');
    expect(html).toContain('Швидкі питання FAQ (чат, Telegram, віджет — по одному на рядок)');
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run from `frontend/`:
```powershell
npx vitest run src/pages/workspaces/useWorkspacesAdmin.test.jsx
```
Expected: FAIL because `onWorkspacesChange` is not yet handled and `WorkspaceModal.jsx` still shows old `Привітання embed` / `FAQ embed` labels.

- [ ] **Step 3: Implement `useOptionalWorkspaces`, `onWorkspacesChange`, `WorkspacesPage` wiring, and `WorkspaceModal` labels**

In `frontend/src/context/WorkspaceContext.jsx`, add `useOptionalWorkspaces` after `useWorkspaces` (line 56):
```jsx
export function useOptionalWorkspaces() {
  return useContext(WorkspaceContext);
}
```

In `frontend/src/pages/workspaces/useWorkspacesAdmin.js`:
1. Accept `onWorkspacesChange = null` in the parameter destructuring (lines 28–36):
```js
export function useWorkspacesAdmin({
  initialWorkspaces = [],
  initialUsers = [],
  initialModels = [],
  initialTelegramBots = [],
  initialFormMode = null,
  initialEditingId = null,
  initialForm = null,
  onWorkspacesChange = null,
} = {}) {
```
2. Add `notifyWorkspacesChanged` before `handleSave` (around line 232):
```js
  const notifyWorkspacesChanged = async () => {
    if (!onWorkspacesChange) {
      return;
    }
    try {
      await onWorkspacesChange();
    } catch (err) {
      console.warn('Failed to refresh workspace context:', err);
    }
  };
```
3. Call `await notifyWorkspacesChanged();` immediately after `await loadData();` in both `handleSave` (after line 274) and `handleDelete` (after line 292).

In `frontend/src/pages/WorkspacesPage.jsx` (lines 1–6):
```jsx
import { useOptionalWorkspaces } from '../context/WorkspaceContext';
import useWorkspacesAdmin from './workspaces/useWorkspacesAdmin';
import WorkspaceModal from './workspaces/WorkspaceModal';

function WorkspacesPage() {
  const workspaceContext = useOptionalWorkspaces();
  const admin = useWorkspacesAdmin({
    onWorkspacesChange: workspaceContext?.refreshWorkspaces,
  });
```

In `frontend/src/pages/workspaces/WorkspaceModal.jsx` (lines 93 & 103):
```jsx
          <label htmlFor="workspace_embed_greeting">Привітання чату / віджета (опційно)</label>
```
```jsx
          <label htmlFor="workspace_embed_faq">Швидкі питання FAQ (чат, Telegram, віджет — по одному на рядок)</label>
```

- [ ] **Step 4: Run full cross-repo verification gates**

Run from repo root and `frontend/`:
```powershell
backend\.venv\Scripts\python.exe backend\manage.py test workspaces
Set-Location frontend; npm run lint
Set-Location frontend; npm test
Set-Location frontend; npm run build
git diff frontend/package.json
git status --short
```
Expected:
- Backend `workspaces` test suite passes cleanly (`OK`).
- `npm run lint` exits 0 with 0 errors and 0 warnings.
- `npm test` passes all test files cleanly.
- `npm run build` succeeds.
- `git diff frontend/package.json` is empty and no files exist in `backend/workspaces/migrations/`.

- [ ] **Step 5: Commit Task 3**

```powershell
git add frontend/src/context/WorkspaceContext.jsx frontend/src/pages/workspaces/useWorkspacesAdmin.js frontend/src/pages/WorkspacesPage.jsx frontend/src/pages/workspaces/WorkspaceModal.jsx frontend/src/pages/workspaces/useWorkspacesAdmin.test.jsx
git commit -m "feat(workspaces): sync workspace context after admin changes and clarify FAQ labels"
```
