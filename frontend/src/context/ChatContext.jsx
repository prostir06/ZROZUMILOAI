import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { sortSidebarChats } from '../utils/sidebarChats';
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
      setChats(sortSidebarChats(Array.isArray(data) ? data : []));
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

  const togglePinChat = useCallback(async (chatId, nextPinned) => {
    const targetPinned = Boolean(nextPinned);
    const updated = await api.updateChat(chatId, { is_pinned: targetPinned });
    const resolvedPinned = Boolean(updated?.is_pinned ?? targetPinned);
    setChats((prev) => sortSidebarChats(prev.map((chat) => (
      String(chat.id) === String(chatId)
        ? {
            ...chat,
            is_pinned: resolvedPinned,
            updated_at: updated?.updated_at ?? chat.updated_at,
          }
        : chat
    ))));
    return updated || { id: chatId, is_pinned: resolvedPinned };
  }, []);

  const deleteChat = useCallback(async (chatId) => {
    await api.deleteChat(chatId);
    setChats((prev) => prev.filter((chat) => String(chat.id) !== String(chatId)));
    return true;
  }, []);

  const upsertChat = useCallback((chatItem) => {
    if (!chatItem?.id) return;
    setChats((prev) => {
      const exists = prev.some((c) => String(c.id) === String(chatItem.id));
      const next = exists
        ? prev.map((c) => (String(c.id) === String(chatItem.id) ? { ...c, ...chatItem } : c))
        : [chatItem, ...prev];
      return sortSidebarChats(next);
    });
  }, []);

  useEffect(() => {
    refreshChats();
  }, [refreshChats]);

  const value = useMemo(
    () => ({
      chats,
      loading,
      error,
      refreshChats,
      upsertChat,
      renameChat,
      togglePinChat,
      deleteChat,
    }),
    [chats, loading, error, refreshChats, upsertChat, renameChat, togglePinChat, deleteChat],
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
