import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { PermAction, PermFlag, PermModule } from "@shared/permissions";
import { can as canPerm } from "@shared/permissions";
import { api, ApiError, UNAUTHORIZED_EVENT } from "./api";
import type { MeUser } from "./types";

interface AuthState {
  user: MeUser | null;
  permissions: string[];
  loading: boolean;
  /** Resolves to `mfaRequired`; when false the session is already open. */
  login: (email: string, password: string) => Promise<{ mfaRequired: boolean }>;
  verifyTotp: (code: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<MeUser | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const me = await api.auth.me();
      setUser(me.user);
      setPermissions(me.permissions);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setUser(null);
        setPermissions([]);
      } else {
        throw e;
      }
    }
  }, []);

  useEffect(() => {
    refresh().catch(() => undefined).finally(() => setLoading(false));
  }, [refresh]);

  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
      setPermissions([]);
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const r = await api.auth.login(email, password);
      if (!r.mfaRequired) await refresh();
      return { mfaRequired: !!r.mfaRequired };
    },
    [refresh],
  );

  const verifyTotp = useCallback(
    async (code: string) => {
      await api.auth.totp(code);
      await refresh();
    },
    [refresh],
  );

  const logout = useCallback(async () => {
    try {
      await api.auth.logout();
    } finally {
      setUser(null);
      setPermissions([]);
    }
  }, []);

  const value = useMemo<AuthState>(
    () => ({ user, permissions, loading, login, verifyTotp, logout, refresh }),
    [user, permissions, loading, login, verifyTotp, logout, refresh],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

export interface CanFn {
  (module: PermModule, action: PermAction): boolean;
  /** Flags such as "rentals.force_conflict" or "audit.view". */
  flag: (flag: PermFlag) => boolean;
}

/** `const can = useCan(); can("trailers", "edit"); can.flag("rentals.force_conflict")`; also `canFlag`. */
export function useCan(): CanFn & { canFlag: (flag: PermFlag) => boolean } {
  const { permissions } = useAuth();
  return useMemo(() => {
    const flag = (f: PermFlag) => permissions.includes(f);
    const fn = ((m: PermModule, a: PermAction) => canPerm(permissions, m, a)) as CanFn & { canFlag: (flag: PermFlag) => boolean };
    fn.flag = flag;
    fn.canFlag = flag;
    return fn;
  }, [permissions]);
}
