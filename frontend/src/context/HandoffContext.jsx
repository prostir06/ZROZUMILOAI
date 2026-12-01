import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from './AuthContext';

export const HANDOFF_POLL_INTERVAL_MS = 30000;

export function formatHandoffBadgeCount(count) {
  const value = Number(count) || 0;
  return value > 99 ? '99+' : String(value);
}

const DEFAULT_OPTIONAL_HANDOFF = {
  unresolvedCount: 0,
  refreshHandoffCount: () => Promise.resolve(),
};

const HandoffContext = createContext(null);

export function HandoffProvider({ children }) {
  const { isAuthenticated, canManageWorkspaces } = useAuth();
  const canPoll = Boolean(isAuthenticated && canManageWorkspaces);
  const [unresolvedCount, setUnresolvedCount] = useState(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshHandoffCount = useCallback(async () => {
    if (!canPoll) {
      if (mountedRef.current) {
        setUnresolvedCount(0);
      }
      return 0;
    }

    try {
      const data = await api.getUnresolvedHandoffCount();
      const nextCount = Number(data?.count) || 0;
      if (mountedRef.current) {
        setUnresolvedCount(nextCount);
      }
      return nextCount;
    } catch (err) {
      console.warn('Failed to load unresolved handoff count:', err);
      return null;
    }
  }, [canPoll]);

  useEffect(() => {
    if (!canPoll) {
      setUnresolvedCount(0);
      return undefined;
    }

    refreshHandoffCount();

    const intervalId = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }
      refreshHandoffCount();
    }, HANDOFF_POLL_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        refreshHandoffCount();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      clearInterval(intervalId);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [canPoll, refreshHandoffCount]);

  const value = useMemo(
    () => ({ unresolvedCount, refreshHandoffCount }),
    [unresolvedCount, refreshHandoffCount],
  );

  return (
    <HandoffContext.Provider value={value}>
      {children}
    </HandoffContext.Provider>
  );
}

export function useHandoff() {
  const context = useContext(HandoffContext);
  if (!context) {
    throw new Error('useHandoff must be used within HandoffProvider');
  }
  return context;
}

export function useOptionalHandoff() {
  return useContext(HandoffContext) || DEFAULT_OPTIONAL_HANDOFF;
}
