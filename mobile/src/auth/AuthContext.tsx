import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { tokenStore } from './tokenStore';
import { api, setToken, setUnauthorizedHandler } from '../api/client';
import type { User } from '../api/types';
import { getRegisteredPushToken } from '../notifications/push';

const TOKEN_KEY = 'loanledger.session';

interface AuthState {
  ready: boolean;
  user: User | null;
  isAdmin: boolean;
  canCreateLoans: boolean;
  login(email: string, password: string): Promise<void>;
  logout(): Promise<void>;
  refresh(): Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [canCreate, setCanCreate] = useState(false);

  const clear = useCallback(async () => {
    setToken(null);
    setUser(null);
    await tokenStore.remove(TOKEN_KEY);
  }, []);

  const refresh = useCallback(async () => {
    const me = await api.get<{ user: User; permissions: { canCreateLoans: boolean } }>('/auth/me');
    setUser(me.user);
    setCanCreate(me.permissions.canCreateLoans);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      void clear();
    });
    (async () => {
      // Android: OS keystore. Web: sessionStorage (see tokenStore.*.ts).
      const saved = await tokenStore.get(TOKEN_KEY);
      if (saved) {
        setToken(saved);
        try {
          await refresh();
        } catch {
          await clear();
        }
      }
      setReady(true);
    })();
  }, [clear, refresh]);

  const login = useCallback(
    async (email: string, password: string) => {
      const r = await api.post<{ token: string; user: User }>('/auth/login', { email, password });
      setToken(r.token);
      await tokenStore.set(TOKEN_KEY, r.token);
      await refresh();
    },
    [refresh],
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout', { pushToken: getRegisteredPushToken() ?? undefined });
    } catch {
      // the server session will expire on its own; local sign-out still happens
    }
    await clear();
  }, [clear]);

  const value = useMemo<AuthState>(
    () => ({ ready, user, isAdmin: user?.role === 'ADMIN', canCreateLoans: canCreate, login, logout, refresh }),
    [ready, user, canCreate, login, logout, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
