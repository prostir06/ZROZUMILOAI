import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';

/**
 * Manages chat session loading, sidebar rename synchronization, and debounced autosave.
 *
 * @param {object} params
 * @returns {{ loadingChat: boolean, skipSaveRef: object, localChatIdRef: object }}
 */
export function useChatSession({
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
}) {
  const [loadingChat, setLoadingChat] = useState(!!chatId);

  const skipSaveRef = useRef(false);
  // Tracks newly created chat ID to skip redundant getChat refetch right after navigate.
  const localChatIdRef = useRef(null);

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
  const pendingSaveRef = useRef(null);
  const latestChatIdRef = useRef(chatId);
  latestChatIdRef.current = chatId;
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
      pendingSaveRef.current = null;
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
  }, [chatId, loadingChat, activeSidebarChat?.title, setTitle]);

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
  }, [
    chatId,
    navigate,
    routeWorkspaceId,
    abortStream,
    manualNoWorkspaceRef,
    setMessages,
    setSelectedModel,
    setSelectedWorkspaceId,
    setTitle,
    streamSessionRef,
  ]);

  useEffect(() => {
    if (syncedTitleRef.current !== null && syncedTitleRef.current === title) {
      syncedTitleRef.current = null;
      if (!hasPendingAutosaveRef.current) {
        return undefined;
      }
    }
    if (!chatId || loadingChat || streaming || skipSaveRef.current) return undefined;
    const savableMessages = messages
      .filter((msg) => String(msg?.content || '').trim().length > 0)
      .map(({ _clientId, ...rest }) => rest);
    if (savableMessages.length === 0) return undefined;

    const payload = {
      title,
      model: selectedModel,
      workspace: selectedWorkspaceId ? Number(selectedWorkspaceId) : null,
      messages: savableMessages,
    };
    hasPendingAutosaveRef.current = true;
    pendingSaveRef.current = { chatId, payload };
    const timer = setTimeout(() => {
      hasPendingAutosaveRef.current = false;
      pendingSaveRef.current = null;
      // P0: do not refresh sidebar on each autosave — persist chat payload only.
      api.updateChat(chatId, payload).catch((err) => {
        // Warning level: will retry naturally on next message/state debounce
        console.warn('Autosave chat failed (will retry on next debounce):', err);
      });
    }, 500);

    return () => {
      clearTimeout(timer);
      // Flush immediately when switching away from the chat before the 500ms debounce fires.
      if (
        hasPendingAutosaveRef.current
        && pendingSaveRef.current?.chatId === chatId
        && latestChatIdRef.current !== chatId
      ) {
        const pending = pendingSaveRef.current;
        hasPendingAutosaveRef.current = false;
        pendingSaveRef.current = null;
        api.updateChat(pending.chatId, pending.payload).catch((err) => {
          console.warn('Autosave flush on chat switch failed:', err);
        });
      }
    };
  }, [
    chatId,
    messages,
    title,
    selectedModel,
    selectedWorkspaceId,
    loadingChat,
    streaming,
  ]);

  useEffect(() => () => {
    if (hasPendingAutosaveRef.current && pendingSaveRef.current) {
      const pending = pendingSaveRef.current;
      hasPendingAutosaveRef.current = false;
      pendingSaveRef.current = null;
      api.updateChat(pending.chatId, pending.payload).catch((err) => {
        console.warn('Autosave flush on unmount failed:', err);
      });
    }
  }, []);

  return {
    loadingChat,
    skipSaveRef,
    localChatIdRef,
  };
}

export default useChatSession;
