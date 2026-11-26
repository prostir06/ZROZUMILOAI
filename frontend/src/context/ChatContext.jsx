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
