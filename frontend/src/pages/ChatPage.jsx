import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useChats } from '../context/ChatContext';
import { useOptionalHandoff } from '../context/HandoffContext';
import { useWorkspaces } from '../context/WorkspaceContext';
import { useChatScroll } from '../hooks/useChatScroll';
import { useChatStream } from '../hooks/useChatStream';
import ChatEmptyState from '../components/chat/ChatEmptyState';
import ChatExportMenu from '../components/chat/ChatExportMenu';
import ChatInput from '../components/chat/ChatInput';
import ChatMessage from '../components/chat/ChatMessage';
import ModelSelector from '../components/chat/ModelSelector';
import { buildChatTitle } from '../utils/chat';
import { formatChatError } from '../utils/chatError';
import { applyStreamChunk } from '../utils/streamMessages';

function ChatPage() {
  const { chatId, workspaceId: routeWorkspaceId } = useParams();
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const { chats = [], refreshChats } = useChats();
  const { refreshHandoffCount } = useOptionalHandoff();
  const { workspaces } = useWorkspaces();

  const [models, setModels] = useState([]);
  const [selectedModel, setSelectedModel] = useState('');
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState('');
  const [messages, setMessages] = useState([]);
  const [title, setTitle] = useState('Новий чат');
  const [input, setInput] = useState('');
  const [loadingChat, setLoadingChat] = useState(!!chatId);

  const messagesEndRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const skipSaveRef = useRef(false);
  // Tracks newly created chat ID to skip redundant getChat refetch right after navigate.
  const localChatIdRef = useRef(null);
  // Preserves explicit "Без workspace" selection or workspace: null saved chat from auto-select override.
  const manualNoWorkspaceRef = useRef(false);
  // Monotonic stream session ID so switching chats mid-stream ignores stale chunks/callbacks.
  const streamSessionRef = useRef(0);

  const activeSidebarChat = useMemo(
    () => (chatId ? chats.find((item) => String(item.id) === String(chatId)) : null),
    [chats, chatId],
  );
  const titleRef = useRef(title);
  titleRef.current = title;
  // Title applied from sidebar rename; suppresses one redundant autosave pass.
  const syncedTitleRef = useRef(null);
  // Ensures an already-queued autosave is not cancelled by an external sidebar rename.
  const hasPendingAutosaveRef = useRef(false);
  const prevChatIdRef = useRef(chatId);
  const prevSidebarTitleRef = useRef(activeSidebarChat?.title ?? null);
  // Buffers a sidebar rename arriving while getChat is in flight so it applies after load.
  const sidebarRenamedDuringLoadRef = useRef(null);

  useEffect(() => {
    if (prevChatIdRef.current !== chatId) {
      prevChatIdRef.current = chatId;
      prevSidebarTitleRef.current = activeSidebarChat?.title ?? null;
      syncedTitleRef.current = null;
      hasPendingAutosaveRef.current = false;
      sidebarRenamedDuringLoadRef.current = null;
      return;
    }

    const nextSidebarTitle = activeSidebarChat?.title ?? null;
    if (!chatId || !nextSidebarTitle) {
      prevSidebarTitleRef.current = nextSidebarTitle;
      return;
    }

    if (loadingChat) {
      if (prevSidebarTitleRef.current !== null && prevSidebarTitleRef.current !== nextSidebarTitle) {
        sidebarRenamedDuringLoadRef.current = nextSidebarTitle;
      }
      prevSidebarTitleRef.current = nextSidebarTitle;
      return;
    }

    const pendingLoadRename = sidebarRenamedDuringLoadRef.current;
    sidebarRenamedDuringLoadRef.current = null;

    const sidebarChanged =
      prevSidebarTitleRef.current !== null && prevSidebarTitleRef.current !== nextSidebarTitle;
    const candidateTitle = pendingLoadRename || (sidebarChanged ? nextSidebarTitle : null);

    if (candidateTitle && candidateTitle !== titleRef.current) {
      syncedTitleRef.current = candidateTitle;
      setTitle(candidateTitle);
    }
    prevSidebarTitleRef.current = nextSidebarTitle;
  }, [chatId, loadingChat, activeSidebarChat?.title]);

  const workspaceLocked = !isAdmin;

  const { streaming, loading, startStream, abortStream } = useChatStream();

  const { isAtBottomRef, showScrollButton, scrollToBottom } = useChatScroll({
    containerRef: messagesContainerRef,
    endRef: messagesEndRef,
    messagesCount: messages.length,
    isStreaming: streaming,
  });

  const activeWorkspace = useMemo(
    () => workspaces.find((ws) => String(ws.id) === String(selectedWorkspaceId)),
    [workspaces, selectedWorkspaceId],
  );

  const workspaceModels = useMemo(
    () => activeWorkspace?.model_names || [],
    [activeWorkspace],
  );

  const availableModels = useMemo(() => {
    if (isAdmin) {
      return models;
    }
    if (!activeWorkspace) {
      return [];
    }
    const provider = activeWorkspace.llm_provider || 'ollama';
    return models.filter(
      (model) => workspaceModels.includes(model.name)
        && (model.provider || 'ollama') === provider,
    );
  }, [models, activeWorkspace, isAdmin, workspaceModels]);

  useEffect(() => {
    let cancelled = false;
    api.getModels().catch((err) => {
      console.error('Failed to load models for chat:', err);
      return { models: [] };
    }).then((modelsData) => {
      if (!cancelled) {
        setModels(modelsData?.models || []);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!routeWorkspaceId || isAdmin || workspaces.length === 0) {
      return;
    }
    const allowed = workspaces.some(
      (workspace) => String(workspace.id) === String(routeWorkspaceId),
    );
    if (!allowed) {
      navigate(`/workspace/${workspaces[0].id}`, { replace: true });
    }
  }, [routeWorkspaceId, workspaces, isAdmin, navigate]);

  useEffect(() => {
    if (routeWorkspaceId) {
      manualNoWorkspaceRef.current = false;
      setSelectedWorkspaceId(routeWorkspaceId);
      return;
    }
    if (!chatId && !isAdmin) {
      setSelectedWorkspaceId('');
    }
  }, [routeWorkspaceId, chatId, isAdmin]);

  useEffect(() => {
    if (!workspaceLocked || !activeWorkspace || workspaceModels.length === 0) {
      return;
    }
    if (workspaceModels.includes(selectedModel)) {
      return;
    }
    setSelectedModel(workspaceModels[0]);
  }, [workspaceLocked, activeWorkspace, workspaceModels, selectedModel]);

  useEffect(() => {
    if (workspaceLocked || !selectedModel || selectedWorkspaceId || manualNoWorkspaceRef.current) {
      return;
    }
    const matches = workspaces.filter((ws) => ws.model_names?.includes(selectedModel));
    if (matches.length === 1) {
      setSelectedWorkspaceId(String(matches[0].id));
    }
  }, [selectedModel, workspaces, selectedWorkspaceId, workspaceLocked]);

  useEffect(() => {
    if (availableModels.length === 0) {
      return;
    }
    const isCurrentAvailable = availableModels.some((model) => model.name === selectedModel);
    if (!isCurrentAvailable) {
      setSelectedModel(availableModels[0].name);
    }
  }, [availableModels, selectedModel]);

  useEffect(() => {
    if (chatId && String(localChatIdRef.current) === chatId) {
      localChatIdRef.current = null;
      setLoadingChat(false);
      return undefined;
    }

    streamSessionRef.current += 1;
    abortStream();

    if (!chatId) {
      setMessages([]);
      setTitle('Новий чат');
      if (!routeWorkspaceId) {
        setSelectedWorkspaceId('');
      }
      setLoadingChat(false);
      skipSaveRef.current = true;
      localChatIdRef.current = null;
      return undefined;
    }

    setLoadingChat(true);
    skipSaveRef.current = true;

    // Ignore stale responses/rejections if chatId changes or component unmounts mid-request.
    let cancelled = false;
    let skipSaveTimer = null;

    api.getChat(chatId)
      .then((data) => {
        if (cancelled) return;
        setMessages(data.messages || []);
        setTitle(data.title || 'Новий чат');
        if (data.model) {
          setSelectedModel(data.model);
        }
        manualNoWorkspaceRef.current = !data.workspace;
        setSelectedWorkspaceId(data.workspace ? String(data.workspace) : '');
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Failed to load chat history:', err);
        navigate('/', { replace: true });
      })
      .finally(() => {
        if (cancelled) return;
        setLoadingChat(false);
        skipSaveTimer = setTimeout(() => {
          skipSaveRef.current = false;
        }, 0);
      });

    return () => {
      cancelled = true;
      if (skipSaveTimer) {
        clearTimeout(skipSaveTimer);
      }
    };
  }, [chatId, navigate, routeWorkspaceId, abortStream]);

  useEffect(() => {
    if (syncedTitleRef.current !== null && syncedTitleRef.current === title) {
      syncedTitleRef.current = null;
      if (!hasPendingAutosaveRef.current) {
        return undefined;
      }
    }
    if (!chatId || loadingChat || streaming || skipSaveRef.current) return undefined;
    if (messages.length === 0) return undefined;

    hasPendingAutosaveRef.current = true;
    const timer = setTimeout(() => {
      hasPendingAutosaveRef.current = false;
      // P0: do not refresh sidebar on each autosave — persist chat payload only.
      api.updateChat(chatId, {
        title,
        model: selectedModel,
        workspace: selectedWorkspaceId ? Number(selectedWorkspaceId) : null,
        messages,
      }).catch((err) => {
        // Warning level: will retry naturally on next message/state debounce
        console.warn('Autosave chat failed (will retry on next debounce):', err);
      });
    }, 500);

    return () => clearTimeout(timer);
  }, [
    chatId,
    messages,
    title,
    selectedModel,
    selectedWorkspaceId,
    loadingChat,
    streaming,
  ]);

  const handleSelectWorkspace = useCallback((value) => {
    manualNoWorkspaceRef.current = !value;
    setSelectedWorkspaceId(value);
    if (value) {
      navigate(`/workspace/${value}`, { replace: true });
      const ws = workspaces.find((w) => String(w.id) === String(value));
      if (ws?.model_names?.[0]) {
        setSelectedModel(ws.model_names[0]);
      }
    } else {
      navigate('/', { replace: true });
    }
  }, [navigate, workspaces]);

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
    const payloadMessages = historyMessages.map(({ role, content }) => ({ role, content }));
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
          refreshChats();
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
        skipSaveRef.current = false;
        if (activeChatId) {
          refreshChats();
        }
      },
    });
  }, [
    chatId,
    isAtBottomRef,
    navigate,
    refreshChats,
    scrollToBottom,
    selectedModel,
    selectedWorkspaceId,
    startStream,
  ]);

  const sendMessage = async (rawText, { clearInput = false } = {}) => {
    const trimmed = rawText?.trim();
    if (!trimmed || !selectedModel || loading || streaming) return;

    if (workspaceLocked && !selectedWorkspaceId) {
      return;
    }

    const userMessage = { role: 'user', content: trimmed };
    const newMessages = [...messages, userMessage];
    const chatTitle = title === 'Новий чат' ? buildChatTitle(userMessage.content) : title;

    setMessages([...newMessages, { role: 'assistant', content: '' }]);
    if (clearInput) {
      setInput('');
    }
    setTitle(chatTitle);

    await runAssistantStream(newMessages, { chatTitle });
  };

  const handleRegenerate = useCallback(async () => {
    if (!selectedModel || loading || streaming || (workspaceLocked && !selectedWorkspaceId)) {
      return;
    }
    if (lastUserIndex < 0) {
      return;
    }

    const baseMessages = messages.slice(0, lastUserIndex + 1);
    setMessages([...baseMessages, { role: 'assistant', content: '' }]);
    await runAssistantStream(baseMessages, { chatTitle: title });
  }, [
    lastUserIndex,
    loading,
    messages,
    runAssistantStream,
    selectedModel,
    selectedWorkspaceId,
    streaming,
    title,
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
      ...messages.slice(0, lastUserIndex),
      { role: 'user', content: trimmed },
    ];
    setMessages([...baseMessages, { role: 'assistant', content: '' }]);
    await runAssistantStream(baseMessages, { chatTitle: title });
  }, [
    lastUserIndex,
    loading,
    messages,
    runAssistantStream,
    selectedModel,
    selectedWorkspaceId,
    streaming,
    title,
    workspaceLocked,
  ]);

  const handleSend = async (event) => {
    event?.preventDefault?.();
    await sendMessage(input, { clearInput: true });
  };

  const handleSelectFaq = (question) => {
    sendMessage(question, { clearInput: false });
  };

  const handleStopGeneration = useCallback(() => {
    abortStream();
    skipSaveRef.current = false;
  }, [abortStream]);

  const handleFeedback = useCallback(async (msg, feedback) => {
    if (!msg?.logId) return;
    try {
      await api.submitChatFeedback(msg.logId, { feedback });
      setMessages((prev) => prev.map((item) => (
        item.logId === msg.logId ? { ...item, feedback } : item
      )));
    } catch (err) {
      console.error('Failed to submit chat feedback:', err);
      window.alert(err.message || 'Не вдалося зберегти відгук');
    }
  }, []);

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
      window.alert(err.message || 'Не вдалося надіслати запит до підтримки');
    }
  }, [refreshHandoffCount]);

  const handleClear = useCallback(async () => {
    if (chatId) {
      if (!window.confirm('Видалити цей збережений чат?')) return;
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
        window.alert(err?.message || 'Не вдалося видалити чат');
      }
      return;
    }
    setMessages([]);
    setTitle('Новий чат');
  }, [chatId, navigate, refreshChats, selectedWorkspaceId]);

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
          <button type="button" className="btn btn--ghost" onClick={handleClear}>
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
          {activeWorkspace.system_prompt && (
            <span className="chat-workspace-meta__prompt" title={activeWorkspace.system_prompt}>
              Промпт налаштовано
            </span>
          )}
        </div>
      )}

      <div className="chat-container">
        <div
          className="chat-messages"
          ref={messagesContainerRef}
          role="log"
          aria-live="polite"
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
              key={`${msg.role}-${index}`}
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
          input={input}
          setInput={setInput}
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
