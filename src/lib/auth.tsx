import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { UserRole } from '../types';
import { apiGet, apiSend, setPreviewMode, setSchoolChangedHandler, setSchoolHeader, setUnauthorizedHandler } from './api';
import type { Access } from './pages';

export interface SessionUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  /** The user's school (null for Kanavoogle staff). */
  schoolId?: string | null;
  walletId: string | null;
  yearLevel: number | null;
  twoFactorEnabled: boolean;
  twoFactorRequired: boolean;
  mustChangePassword: boolean;
  setupRequired: boolean;
  /** Sample-school account (simple password, no 2FA). */
  sample?: boolean;
}

export interface SchoolInfo {
  id?: string;
  name: string;
  shortName: string | null;
  status?: 'setup' | 'trial' | 'active' | 'suspended' | 'closed';
  /** Suspended, or a trial that has ended: people can look but not change anything. */
  readOnly?: boolean;
}

type AuthState =
  | { status: 'loading' }
  | { status: 'signed-out'; offline: boolean }
  | {
      status: 'signed-in';
      user: SessionUser;
      /** The school this session works in: the user's own, or the one a Kanavoogle admin opened. */
      school: SchoolInfo | null;
      /** A Kanavoogle admin acting as this school's admin (shown in a banner, logged). */
      acting: boolean;
      preview: boolean;
    };

interface AuthContextValue {
  state: AuthState;
  /** Re-reads the signed-in user (after sign-in, password change, 2FA setup...). */
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Development only: browse the screens with sample data while the API is offline. */
  enterPreview: (role: UserRole) => void;
  /** Kanavoogle admins: open a school as its admin (needs a reason; logged in both audit logs). */
  actAs: (schoolId: string, reason: string) => Promise<void>;
  /** Kanavoogle admins: close the school and go back to Kanavoogle. */
  stopActing: () => Promise<void>;
}

/** The role used for permissions: a Kanavoogle admin acting in a school counts as its school admin. */
export function accessOf(state: AuthState): Access | null {
  if (state.status !== 'signed-in') return null;
  const platform = state.user.role === 'platform_admin';
  return { role: platform && state.acting ? 'school_admin' : state.user.role, platform };
}

const AuthContext = createContext<AuthContextValue | null>(null);

const PREVIEW_USERS: Record<UserRole, SessionUser> = {
  student: { id: 'preview', email: 'student@preview', firstName: 'Jordan', lastName: 'Smith', role: 'student', walletId: 'DSW-2024-JS-1147', yearLevel: 11, twoFactorEnabled: false, twoFactorRequired: false, mustChangePassword: false, setupRequired: false },
  teacher: { id: 'preview', email: 'teacher@preview', firstName: 'Sarah', lastName: 'Chen', role: 'teacher', walletId: null, yearLevel: null, twoFactorEnabled: true, twoFactorRequired: true, mustChangePassword: false, setupRequired: false },
  school_admin: { id: 'preview', email: 'admin@preview', firstName: 'Alex', lastName: 'Admin', role: 'school_admin', walletId: null, yearLevel: null, twoFactorEnabled: true, twoFactorRequired: true, mustChangePassword: false, setupRequired: false },
  platform_admin: { id: 'preview', email: 'admin@kanavoogle.preview', firstName: 'Jordan', lastName: 'Blake', role: 'platform_admin', schoolId: null, walletId: null, yearLevel: null, twoFactorEnabled: true, twoFactorRequired: true, mustChangePassword: false, setupRequired: false },
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  const refresh = useCallback(async () => {
    setSchoolHeader(null); // ask afresh; the answer says which school this session is in
    const result = await apiGet<{ user: SessionUser; school: SchoolInfo | null; acting?: boolean }>('/auth/me');
    if (result.kind === 'ok') {
      setPreviewMode(false);
      setSchoolHeader(result.data.school?.id ?? null);
      setState({ status: 'signed-in', user: result.data.user, school: result.data.school, acting: Boolean(result.data.acting), preview: false });
    } else {
      setSchoolHeader(null);
      setState({ status: 'signed-out', offline: result.kind === 'offline' });
    }
  }, []);

  const signOut = useCallback(async () => {
    const preview = state.status === 'signed-in' && state.preview;
    if (!preview) await apiSend('POST', '/auth/logout').catch(() => undefined);
    setPreviewMode(false);
    setSchoolHeader(null);
    setState({ status: 'signed-out', offline: preview });
  }, [state]);

  const actAs = useCallback(
    async (schoolId: string, reason: string) => {
      await apiSend('POST', '/platform/act-as', { schoolId, reason });
      await refresh();
    },
    [refresh],
  );

  const stopActing = useCallback(async () => {
    await apiSend('DELETE', '/platform/act-as').catch(() => undefined);
    await refresh();
  }, [refresh]);

  const enterPreview = useCallback((role: UserRole) => {
    if (!import.meta.env.DEV) return;
    setPreviewMode(true);
    setState({ status: 'signed-in', user: PREVIEW_USERS[role], school: role === 'platform_admin' ? null : { name: 'Design preview', shortName: null }, acting: false, preview: true });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    // A request came back 401 (session expired or signed out elsewhere).
    setUnauthorizedHandler(() => setState((s) => (s.status === 'signed-in' && !s.preview ? { status: 'signed-out', offline: false } : s)));
    // A Kanavoogle admin switched school in another tab: catch this tab up.
    setSchoolChangedHandler(() => {
      refresh();
    });
    return () => {
      setUnauthorizedHandler(null);
      setSchoolChangedHandler(null);
    };
  }, [refresh]);

  return <AuthContext.Provider value={{ state, refresh, signOut, enterPreview, actAs, stopActing }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}

/** The signed-in user. Only call on screens that are shown after sign-in. */
export function useUser(): SessionUser {
  const { state } = useAuth();
  if (state.status !== 'signed-in') throw new Error('No user is signed in');
  return state.user;
}

/** The signed-in person's access (permission role, and whether they are Kanavoogle staff). */
export function useAccess(): Access {
  const { state } = useAuth();
  const access = accessOf(state);
  if (!access) throw new Error('No user is signed in');
  return access;
}
