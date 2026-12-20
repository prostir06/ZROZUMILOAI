import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import ToastContainer from '../components/ui/ToastContainer';

const DEFAULT_TOAST_DURATION_MS = 5000;

const fallbackNotifications = {
  confirm: async (options) => {
    const message = typeof options === 'string' ? options : (options?.message || '');
    if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
      return window.confirm(message);
    }
    return true;
  },
  notify: {
    error: (message) => {
      if (typeof window !== 'undefined' && typeof window.alert === 'function') {
        window.alert(message);
      }
    },
    success: () => {},
    info: () => {},
  },
};

const NotificationContext = createContext(fallbackNotifications);

export function NotificationProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState(null);
  const nextToastIdRef = useRef(1);
  const timersRef = useRef(new Map());
  const confirmRef = useRef(null);

  const dismissToast = useCallback((id) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const addToast = useCallback((type, message) => {
    if (!message) return null;
    const id = nextToastIdRef.current;
    nextToastIdRef.current += 1;
    setToasts((prev) => [...prev, { id, type, message: String(message) }]);
    const timer = setTimeout(() => {
      timersRef.current.delete(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, DEFAULT_TOAST_DURATION_MS);
    timersRef.current.set(id, timer);
    return id;
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
      if (confirmRef.current?.resolve) {
        confirmRef.current.resolve(false);
        confirmRef.current = null;
      }
    };
  }, []);

  const confirm = useCallback((options) => {
    const normalized = typeof options === 'string' ? { message: options } : (options || {});
    if (confirmRef.current?.resolve) {
      confirmRef.current.resolve(false);
    }
    return new Promise((resolve) => {
      const nextState = {
        title: normalized.title || 'Підтвердження дії',
        message: normalized.message || '',
        confirmLabel: normalized.confirmLabel || 'Підтвердити',
        cancelLabel: normalized.cancelLabel || 'Скасувати',
        danger: normalized.danger !== false,
        resolve,
      };
      confirmRef.current = nextState;
      setConfirmState(nextState);
    });
  }, []);

  const handleResolveConfirm = useCallback((accepted) => {
    const current = confirmRef.current;
    confirmRef.current = null;
    setConfirmState(null);
    if (current?.resolve) {
      current.resolve(Boolean(accepted));
    }
  }, []);

  const notify = useMemo(() => ({
    error: (message) => addToast('error', message),
    success: (message) => addToast('success', message),
    info: (message) => addToast('info', message),
  }), [addToast]);

  const value = useMemo(() => ({
    confirm,
    notify,
  }), [confirm, notify]);

  return (
    <NotificationContext.Provider value={value}>
      {children}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      <ConfirmDialog state={confirmState} onResolve={handleResolveConfirm} />
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  return useContext(NotificationContext);
}
