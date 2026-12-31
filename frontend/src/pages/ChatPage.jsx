import { useCallback, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import '../styles/chat.css';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useChats } from '../context/ChatContext';
import { useOptionalHandoff } from '../context/HandoffContext';
import { useNotifications } from '../context/NotificationContext';
import { useWorkspaces } from '../context/WorkspaceContext';
import { useChatScroll } from '../hooks/useChatScroll';
import { useChatSession } from '../hooks/useChatSession';
import { useChatStream } from '../hooks/useChatStream';
import { useChatWorkspaceModel } from '../hooks/useChatWorkspaceModel';
import ChatEmptyState from '../components/chat/ChatEmptyState';
import ChatExportMenu from '../components/chat/ChatExportMenu';
import ChatInput from '../components/chat/ChatInput';
import ChatMessage from '../components/chat/ChatMessage';
import ModelSelector from '../components/chat/ModelSelector';
import { buildChatTitle } from '../utils/chat';
import { formatChatError } from '../utils/chatError';
import { applyStreamChunk } from '../utils/streamMessages';

function stripTrailingEmptyAssistant(list) {
  if (!Array.isArray(list) || list.length === 0) return list;
  const last = list[list.length - 1];
  if (last?.role === 'assistant' && !String(last?.content || '').trim()) {
    return list.slice(0, -1);
  }
  return list;
}

function ChatPage() {
  const { chatId, workspaceId: routeWorkspaceId } = useParams();
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const { chats = [], refreshChats, upsertChat } = useChats();
  const { refreshHandoffCount } = useOptionalHandoff();
  const { confirm, notify } = useNotifications();
  const { workspaces } = useWorkspaces();

  const [selectedModel, setSelectedModel] = useState('');
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState('');
  const [messages, setMessages] = useState([]);
  const [title, setTitle] = useState('Новий чат');

  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const titleRef = useRef(title);
  titleRef.current = title;
  const clientIdRef = useRef(0);
  const nextClientId = useCallback(() => {
    clientIdRef.current += 1;
    return `msg-${clientIdRef.current}`;
  }, []);
  const messagesEndRef = useRef(null);
  const messagesContainerRef = useRef(null);
  // Preserves explicit "Без workspace" selection or workspace: null saved chat from auto-select override.
  const manualNoWorkspaceRef = useRef(false);
  // Monotonic stream session ID so switching chats mid-stream ignores stale chunks/callbacks.
  const streamSessionRef = useRef(0);

  const { streaming, loading, startStream, abortStream } = useChatStream();

  const { loadingChat, skipSaveRef, localChatIdRef } = useChatSession({
    chatId,
    routeWorkspaceId,
    chats,
    messages,
    title,
    selectedModel,
    selectedWorkspaceId,
    streaming,
    setMessages,
    setTitle,
    setSelectedModel,
    setSelectedWorkspaceId,
    manualNoWorkspaceRef,
    streamSessionRef,
    abortStream,
    navigate,
  });

  const { isAtBottomRef, showScrollButton, scrollToBottom } = useChatScroll({
    containerRef: messagesContainerRef,
    endRef: messagesEndRef,
    messagesCount: messages.length,
    isStreaming: streaming,
  });

  const {
    models,
    workspaceLocked,
    activeWorkspace,
    handleSelectWorkspace,
  } = useChatWorkspaceModel({
    chatId,
    routeWorkspaceId,
    isAdmin,
    workspaces,
    selectedModel,
    setSelectedModel,
    selectedWorkspaceId,
    setSelectedWorkspaceId,
    manualNoWorkspaceRef,
    navigate,
  });

  const lastUserIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'user') {
        return i;
      }
    }
    return -1;
  }, [messages]);

  const lastAssistantIndex = (
    messages.length > 0
    && messages[messages.length - 1]?.role === 'assistant'
    && lastUserIndex >= 0
    && lastUserIndex < messages.length - 1
  ) ? messages.length - 1 : -1;

  const runAssistantStream = useCallback(async (historyMessages, { chatTitle }) => {
    const workspaceId = selectedWorkspaceId ? Number(selectedWorkspaceId) : null;
    const payloadMessages = historyMessages
      .filter((msg) => String(msg?.content || '').trim().length > 0)
      .map(({ role, content }) => ({ role, content }));
    let activeChatId = chatId;
    const sessionId = streamSessionRef.current;

    await startStream({
      apiCall: async (signal, handleChunk) => {
        if (!activeChatId) {
          const created = await api.createChat({
            title: chatTitle,
            model: selectedModel,
            workspace: workspaceId,
            messages: payloadMessages,
          });
          if (streamSessionRef.current !== sessionId) {
            return;
          }
          activeChatId = String(created.id);
          localChatIdRef.current = activeChatId;
          skipSaveRef.current = true;
          navigate(`/chat/${created.id}`, { replace: true });
          if (upsertChat) {
            upsertChat(created);
          } else {
            refreshChats();
          }
        }

        await api.chatStream(
          selectedModel,
          payloadMessages,
          handleChunk,
          workspaceId,
          { signal },
        );
      },
      onChunk: (textChunk) => {
        if (streamSessionRef.current !== sessionId) return;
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
        if (streamSessionRef.current !== sessionId) return;
        setMessages((prev) => applyStreamChunk(prev, { sources }, { metaOnly: true }));
      },
      onMeta: (meta) => {
        if (streamSessionRef.current !== sessionId) return;
        setMessages((prev) => applyStreamChunk(prev, meta, { metaOnly: true }));
      },
      onError: (err) => {
        if (streamSessionRef.current !== sessionId) return;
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
        if (streamSessionRef.current !== sessionId) return;
        setMessages((prev) => stripTrailingEmptyAssistant(prev));
        skipSaveRef.current = false;
        if (activeChatId) {
          if (chatId && typeof upsertChat === 'function') {
            upsertChat({ id: activeChatId, updated_at: new Date().toISOString() });
          } else {
            refreshChats();
          }
        }
      },
    });
  }, [
    chatId,
    isAtBottomRef,
    localChatIdRef,
    navigate,
    refreshChats,
    scrollToBottom,
    selectedModel,
    selectedWorkspaceId,
    skipSaveRef,
    startStream,
    upsertChat,
  ]);

  const sendMessage = useCallback(async (rawText) => {
    const trimmed = rawText?.trim();
    if (!trimmed || !selectedModel || loading || streaming) return;

    if (workspaceLocked && !selectedWorkspaceId) {
      return;
    }

    const userMessage = { _clientId: nextClientId(), role: 'user', content: trimmed };
    const assistantMessage = { _clientId: nextClientId(), role: 'assistant', content: '' };
    const newMessages = [...messagesRef.current, userMessage];
    const currentTitle = titleRef.current;
    const chatTitle = currentTitle === 'Новий чат' ? buildChatTitle(userMessage.content) : currentTitle;

    setMessages([...newMessages, assistantMessage]);
    setTitle(chatTitle);

    await runAssistantStream(newMessages, { chatTitle });
  }, [
    loading,
    nextClientId,
    runAssistantStream,
    selectedModel,
    selectedWorkspaceId,
    streaming,
    workspaceLocked,
  ]);

  const handleRegenerate = useCallback(async () => {
    if (!selectedModel || loading || streaming || (workspaceLocked && !selectedWorkspaceId)) {
      return;
    }
    if (lastUserIndex < 0) {
      return;
    }

    const baseMessages = messagesRef.current.slice(0, lastUserIndex + 1);
    setMessages([...baseMessages, { _clientId: nextClientId(), role: 'assistant', content: '' }]);
    await runAssistantStream(baseMessages, { chatTitle: titleRef.current });
  }, [
    lastUserIndex,
    loading,
    nextClientId,
    runAssistantStream,
    selectedModel,
    selectedWorkspaceId,
    streaming,
    workspaceLocked,
  ]);

  const handleEditLastUserMessage = useCallback(async (nextText) => {
    const trimmed = nextText?.trim();
    if (!trimmed || !selectedModel || loading || streaming || (workspaceLocked && !selectedWorkspaceId)) {
      return;
    }
    if (lastUserIndex < 0) {
      return;
    }

    const baseMessages = [
      ...messagesRef.current.slice(0, lastUserIndex),
      { _clientId: nextClientId(), role: 'user', content: trimmed },
    ];
    setMessages([...baseMessages, { _clientId: nextClientId(), role: 'assistant', content: '' }]);
    await runAssistantStream(baseMessages, { chatTitle: titleRef.current });
  }, [
    lastUserIndex,
    loading,
    nextClientId,
    runAssistantStream,
    selectedModel,
    selectedWorkspaceId,
    streaming,
    workspaceLocked,
  ]);

  const handleSend = useCallback(async (text) => {
    await sendMessage(text);
  }, [sendMessage]);

  const handleSelectFaq = useCallback((question) => {
    sendMessage(question);
  }, [sendMessage]);

  const handleStopGeneration = useCallback(() => {
    abortStream();
    setMessages((prev) => stripTrailingEmptyAssistant(prev));
    skipSaveRef.current = false;
  }, [abortStream, skipSaveRef]);

  const handleFeedback = useCallback(async (msg, feedback) => {
    if (!msg?.logId) return;
    try {
      await api.submitChatFeedback(msg.logId, { feedback });
      setMessages((prev) => prev.map((item) => (
        item.logId === msg.logId ? { ...item, feedback } : item
      )));
    } catch (err) {
      console.error('Failed to submit chat feedback:', err);
      notify.error(err.message || 'Не вдалося зберегти відгук');
    }
  }, [notify]);

  const handleRequestHandoff = useCallback(async (msg) => {
    if (!msg?.logId) return;
    try {
      await api.submitChatFeedback(msg.logId, { needs_handoff: true });
      setMessages((prev) => prev.map((item) => (
        item.logId === msg.logId ? { ...item, needsHandoff: true } : item
      )));
      refreshHandoffCount();
    } catch (err) {
      console.error('Failed to request handoff:', err);
      notify.error(err.message || 'Не вдалося надіслати запит до підтримки');
    }
  }, [notify, refreshHandoffCount]);

  const handleClear = useCallback(async () => {
    if (chatId) {
      const confirmed = await confirm({
        title: 'Видалити чат',
        message: 'Видалити цей збережений чат?',
        confirmLabel: 'Видалити',
        danger: true,
      });
      if (!confirmed) return;
      try {
        await api.deleteChat(chatId);
        refreshChats();
        if (selectedWorkspaceId) {
          navigate(`/workspace/${selectedWorkspaceId}`, { replace: true });
        } else {
          navigate('/', { replace: true });
        }
      } catch (err) {
        console.error('Failed to delete chat:', err);
        notify.error(err?.message || 'Не вдалося видалити чат');
      }
      return;
    }
    setMessages([]);
    setTitle('Новий чат');
  }, [chatId, confirm, navigate, notify, refreshChats, selectedWorkspaceId]);

  if (loadingChat) {
    return (
      <div className="page page-loading">
        <div className="spinner" aria-label="Завантаження чату" />
      </div>
    );
  }

  if (workspaceLocked && !selectedWorkspaceId && !chatId) {
    return (
      <div className="page">
        <header className="page__header">
          <h2>Оберіть workspace</h2>
          <p>Виберіть workspace у боковій панелі, щоб почати чат.</p>
        </header>
      </div>
    );
  }

  const headerSubtitle = workspaceLocked
    ? 'Почніть діалог у призначеному workspace'
    : 'Оберіть workspace, модель та почніть діалог';

  const isChatDisabled = !selectedModel || (workspaceLocked && !selectedWorkspaceId) || loading || streaming;
  const actionsDisabled = isChatDisabled;

  return (
    <div className="page page--chat">
      <header className="page__header page__header--row">
        <div>
          <h2>{title}</h2>
          <p>{headerSubtitle}</p>
        </div>
        <div className="chat-controls" data-tour="chat-controls">
          <ModelSelector
            models={models}
            selectedModel={selectedModel}
            onSelectModel={setSelectedModel}
            workspaces={workspaces}
            selectedWorkspaceId={selectedWorkspaceId}
            onSelectWorkspace={handleSelectWorkspace}
            isAdmin={isAdmin}
            workspaceLocked={workspaceLocked}
          />
          <ChatExportMenu
            title={title}
            workspaceName={activeWorkspace?.name || ''}
            modelName={selectedModel}
            messages={messages}
            disabled={loading || streaming}
          />
          <button
            type="button"
            className="btn btn--ghost"
            onClick={handleClear}
            disabled={loading || streaming}
          >
            {chatId ? 'Видалити' : 'Очистити'}
          </button>
        </div>
      </header>

      <div className="chat-print-meta" aria-hidden="true">
        {activeWorkspace?.name && <span>Workspace: {activeWorkspace.name}</span>}
        {selectedModel && <span>Модель: {selectedModel}</span>}
        <span>Дата: {new Date().toLocaleDateString('uk-UA')}</span>
      </div>

      {activeWorkspace && (
        <div className="chat-workspace-meta">
          <span>Температура: {activeWorkspace.temperature ?? 0.7}</span>
          {(activeWorkspace.has_system_prompt ?? Boolean(activeWorkspace.system_prompt)) && (
            <span className="chat-workspace-meta__prompt">Промпт налаштовано</span>
          )}
        </div>
      )}

      <div className="chat-container">
        <div
          className="chat-messages"
          ref={messagesContainerRef}
          role="log"
          aria-live={streaming ? 'off' : 'polite'}
          aria-busy={streaming}
        >
          {messages.length === 0 && (
            <ChatEmptyState
              workspace={activeWorkspace}
              disabled={isChatDisabled}
              onSelectFaq={handleSelectFaq}
            />
          )}
          {messages.map((msg, index) => (
            <ChatMessage
              key={msg.logId ? `log-${msg.logId}` : (msg._clientId || `${msg.role}-${index}`)}
              message={msg}
              onFeedback={handleFeedback}
              onRequestHandoff={handleRequestHandoff}
              isStreaming={streaming && index === messages.length - 1 && msg.role === 'assistant'}
              canRegenerate={index === lastAssistantIndex}
              canEdit={index === lastUserIndex}
              actionsDisabled={actionsDisabled}
              onRegenerate={handleRegenerate}
              onEditMessage={handleEditLastUserMessage}
            />
          ))}
          {streaming && messages[messages.length - 1]?.role !== 'assistant' && (
            <div className="chat-message-row chat-message-row--assistant">
              <img
                src="/zrozumilo-assistant.png"
                alt="Помічник"
                className="chat-message__avatar"
                width={28}
                height={28}
              />
              <div className="chat-typing" aria-label="Помічник друкує">
                <span /><span /><span />
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {showScrollButton && (
          <button
            type="button"
            className="chat-scroll-bottom"
            onClick={() => scrollToBottom()}
            aria-label="До останнього повідомлення"
            title="До останнього повідомлення"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z" />
            </svg>
          </button>
        )}

        <ChatInput
          onSubmit={handleSend}
          onStop={handleStopGeneration}
          streaming={streaming}
          loading={loading}
          disabled={!selectedModel || (workspaceLocked && !selectedWorkspaceId)}
        />
      </div>
    </div>
  );
}

export default ChatPage;
