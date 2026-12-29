import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, clearSession, getToken, setSession } from './api';

const AuthContext = createContext(null);

function readStoredUser() {
  try {
    return JSON.parse(localStorage.getItem('user') || 'null');
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [token, setTokenState] = useState(() => getToken());
  const [user, setUser] = useState(() => readStoredUser());
  const [checking, setChecking] = useState(() => Boolean(getToken()));

  const signOut = useCallback(() => {
    clearSession();
    setTokenState(null);
    setUser(null);
  }, []);

  const signIn = useCallback((newToken, newUser) => {
    setSession(newToken, newUser);
    setTokenState(newToken);
    setUser(newUser);
  }, []);

  const refreshUser = useCallback(async () => {
    if (!getToken()) return null;
    const res = await api.get('/me', { silent: true });
    setUser(res.data);
    localStorage.setItem('user', JSON.stringify(res.data));
    return res.data;
  }, []);

  useEffect(() => {
    const onLogout = () => signOut();
    window.addEventListener('kars:logout', onLogout);
    return () => window.removeEventListener('kars:logout', onLogout);
  }, [signOut]);

  // Validate the stored token once at startup (the interceptor logs out on 401).
  useEffect(() => {
    if (!token) return undefined;
    api.get('/me', { silent: true })
      .then((res) => { setUser(res.data); localStorage.setItem('user', JSON.stringify(res.data)); })
      .catch(() => {})
      .finally(() => setChecking(false));
    return undefined;
  }, [token]);

  const value = useMemo(() => ({ token, user, isAuthenticated: Boolean(token), checking, signIn, signOut, setUser, refreshUser }), [token, user, checking, signIn, signOut, refreshUser]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
