import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [allowRegistration, setAllowRegistration] = useState(null);

  useEffect(() => {
    api.getAuthConfig()
      .then((config) => setAllowRegistration(config.allow_registration))
      .catch((err) => {
        console.error('Failed to load auth config:', err);
        setAllowRegistration(true);
      });
  }, []);

  useEffect(() => {
    const token = api.getToken();
    if (token) {
      try {
        const stored = localStorage.getItem('user');
        if (stored) {
          setUser(JSON.parse(stored));
        }
      } catch (err) {
        console.error('Failed to parse cached user from localStorage:', err);
        try {
          localStorage.removeItem('user');
        } catch (removeErr) {
          console.warn('Failed to clear cached user from localStorage:', removeErr);
        }
      }
      api.getCurrentUser()
        .then((data) => {
          setUser(data);
          // Isolate storage write so quota/privacy-mode errors never log out a valid session.
          try {
            localStorage.setItem('user', JSON.stringify(data));
          } catch (storageErr) {
            console.warn('Failed to cache user in localStorage:', storageErr);
          }
        })
        .catch((err) => {
          console.error('Failed to verify current user session:', err);
          api.clearTokens();
          setUser(null);
        })
        .finally(() => setLoading(false));
    } else {
      setLoading(false);
    }
  }, []);

  const login = useCallback(async (username, password) => {
    const data = await api.login(username, password);
    setUser(data.user);
    return data;
  }, []);

  const logout = useCallback(() => {
    api.logout().catch((err) => console.warn('Logout cleanup failed:', err));
    setUser(null);
  }, []);

  const isAdmin = Boolean(user?.is_staff);
  const isCurator = Boolean(user?.is_curator);

  // P1: стабільне value — менше зайвих re-render у Layout/сторінок.
  const value = useMemo(() => ({
    user,
    loading,
    login,
    logout,
    isAuthenticated: !!user,
    isAdmin,
    isCurator,
    canManageWorkspaces: isAdmin || isCurator,
    allowRegistration,
  }), [user, loading, login, logout, isAdmin, isCurator, allowRegistration]);

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}

export function useOptionalAuth() {
  return useContext(AuthContext);
}
