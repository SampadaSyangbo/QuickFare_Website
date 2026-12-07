import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';
import type { Profile, Role } from '../core/types';
import { navigate, useLocation } from '../lib/router';
import { Spinner } from '../components/ui';

interface AuthState {
  user: Profile | null;
  ready: boolean;
  refresh: () => Promise<Profile | null>;
  logout: () => Promise<void>;
}

const Ctx = createContext<AuthState>({ user: null, ready: false, refresh: async () => null, logout: async () => {} });

export const homeFor = (role: Role) =>
  ({ PASSENGER: '/app', CONDUCTOR: '/validator', CASHIER: '/cashier', ADMIN: '/admin', OPERATOR_MANAGER: '/operator' })[role];

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Profile | null>(null);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const u = await api.currentUser();
      setUser((prev) => (prev?.id === u?.id && prev?.role === u?.role ? prev : u));
      return u;
    } catch {
      setUser(null);
      return null;
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return api.subscribe(() => void refresh());
  }, [refresh]);

  const logout = useCallback(async () => {
    await api.logout();
    setUser(null);
    navigate('/');
  }, []);

  return <Ctx.Provider value={{ user, ready, refresh, logout }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  return useContext(Ctx);
}

/** Shows children only to the given roles; otherwise sends the user to log in or to their own area. */
export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { user, ready } = useAuth();
  // the page asked for, taken at render time: reading window.location inside the effect
  // could already show /login when React runs the effect twice in development
  const { path, search } = useLocation();
  const wanted = path + (search.toString() ? `?${search}` : '');
  useEffect(() => {
    if (!ready) return;
    if (!user) navigate(`/login?next=${encodeURIComponent(wanted)}`, true);
    else if (!roles.includes(user.role)) navigate(homeFor(user.role), true);
  }, [ready, user, roles, wanted]);
  if (!ready || !user || !roles.includes(user.role)) return <Spinner />;
  return <>{children}</>;
}
