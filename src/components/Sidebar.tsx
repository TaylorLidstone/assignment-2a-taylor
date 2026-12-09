import { useEffect, useState } from 'react';
import type { Page } from '../types';
import { useAccess, useAuth, useUser } from '../lib/auth';
import { apiGet } from '../lib/api';
import { PAGES, ROLE_LABELS, SECTIONS, canOpen, pageTitle, type Section } from '../lib/pages';

interface SidebarProps {
  currentPage: Page;
  setPage: (page: Page) => void;
}

const ORDER: Section[] = ['platform', 'student', 'teaching', 'admin', 'account'];

/** Kanavoogle admins: open any school as its admin (asks for a reason, which is logged), or close it. */
function SchoolSwitcher({ setPage }: { setPage: (page: Page) => void }) {
  const { state, actAs, stopActing } = useAuth();
  const [schools, setSchools] = useState<{ id: string; name: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = state.status === 'signed-in' && !state.preview;
  const acting = state.status === 'signed-in' && state.acting ? state.school : null;
  const loadSchools = async () => {
    const result = await apiGet<{ schools: { id: string; name: string }[] }>('/platform/schools');
    setSchools(result.kind === 'ok' ? result.data.schools : []);
  };
  useEffect(() => {
    // Loaded straight away, and again whenever the list is opened (schools may have been added since).
    if (live && !acting) void loadSchools();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, acting]);
  if (!live) return null;
  const open = async (id: string) => {
    if (!id) return;
    const reason = window.prompt('Why are you opening this school? (Recorded in the school\'s audit log.)');
    if (!reason?.trim()) return;
    setError(null);
    try {
      await actAs(id, reason.trim());
      setPage('admin-overview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open the school');
    }
  };
  return (
    <div className="px-6 py-3 border-b border-white/10">
      {acting ? (
        <div className="rounded-lg bg-amber-500/15 border border-amber-400/30 px-3 py-2">
          <div className="text-[10px] font-mono uppercase tracking-widest text-amber-300">Acting as school admin</div>
          <div className="text-xs text-white truncate mt-0.5">{acting.name}</div>
          <button onClick={async () => { await stopActing(); setPage('platform-schools'); }} className="mt-1.5 text-[11px] font-semibold text-amber-200 hover:text-white">
            Close school ←
          </button>
        </div>
      ) : (
        <label className="block">
          <span className="text-[10px] font-mono uppercase tracking-widest text-white/40">Open a school as admin</span>
          <select
            onFocus={() => void loadSchools()}
            value=""
            onChange={(e) => open(e.target.value)}
            className="mt-1 w-full rounded-lg bg-white/5 border border-white/10 text-xs text-white/80 px-2 py-1.5"
          >
            <option value="">{!schools ? 'Loading schools…' : schools.length ? 'Choose a school…' : 'No schools yet'}</option>
            {schools?.map((s) => (
              <option key={s.id} value={s.id} className="text-gray-900">
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && <p className="text-[11px] text-red-300 mt-1">{error}</p>}
    </div>
  );
}

export default function Sidebar({ currentPage, setPage }: SidebarProps) {
  const user = useUser();
  const access = useAccess();
  const { state, signOut } = useAuth();
  const school = state.status === 'signed-in' ? state.school : null;
  const initials = `${user.firstName[0] ?? ''}${user.lastName[0] ?? ''}`.toUpperCase();
  const roleLabel = user.role === 'student' ? `Student${user.yearLevel ? ` · Grade ${user.yearLevel}` : ''}` : ROLE_LABELS[user.role] ?? user.role;

  const entries = (Object.entries(PAGES) as [Exclude<Page, 'login'>, (typeof PAGES)[keyof typeof PAGES]][]).filter(
    ([id, info]) => info.nav && canOpen(access, id),
  );

  return (
    <aside className="flex flex-col w-64 min-h-screen bg-[#1A1B2E] text-white fixed left-0 top-0 bottom-0 z-20">
      {/* Logo */}
      <div className="px-6 py-5 border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-purple-500 to-purple-700 flex items-center justify-center text-sm font-bold">W</div>
          <div className="min-w-0">
            <div className="font-display font-700 text-sm leading-tight">Digital Skills <span className="text-purple-300">Wallet</span></div>
            <div className="text-[11px] text-white/40 truncate">{school?.name ?? (access.platform ? 'Kanavoogle' : 'School not set up yet')}</div>
          </div>
        </div>
      </div>

      {access.platform && <SchoolSwitcher setPage={setPage} />}

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto py-4 scrollbar-hidden">
        {ORDER.map((section, index) => {
          const items = entries.filter(([, info]) => info.section === section);
          if (items.length === 0) return null;
          const style = SECTIONS[section];
          return (
            <div key={section}>
              {index > 0 && <div className="border-t border-white/5 my-3 mx-4"></div>}
              <div className="px-4 mb-1">
                <div className="flex items-center gap-2 px-2 py-1.5 mb-1">
                  <div className={`w-2 h-2 rounded-full ${style.dot}`}></div>
                  <span className={`text-[10px] font-mono font-600 tracking-widest uppercase ${style.text}`}>{style.label}</span>
                </div>
                {items.map(([id, info]) => (
                  <button
                    key={id}
                    onClick={() => setPage(id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-150 mb-0.5 text-left ${
                      currentPage === id || (id === 'assessment-template' && currentPage === 'template-editor') || (id === 'teacher-class' && currentPage === 'teacher-individual')
                        ? style.active
                        : 'text-white/60 hover:bg-white/5 hover:text-white/90'
                    }`}
                  >
                    <span className="text-base">{info.icon}</span>
                    <span className="font-body">{pageTitle(id, access.role)}</span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </nav>

      {/* User footer */}
      <div className="px-4 py-4 border-t border-white/10">
        <div className="flex items-center gap-3">
          <button onClick={() => setPage('account')} className="w-8 h-8 rounded-full bg-gradient-to-br from-purple-400 to-pink-400 flex items-center justify-center text-xs font-bold text-white" title="My account">
            {initials}
          </button>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-medium text-white truncate">{user.firstName} {user.lastName}</div>
            <div className="text-xs text-white/40 truncate">{roleLabel}</div>
          </div>
          <button onClick={signOut} title="Sign out" aria-label="Sign out" className="text-white/40 hover:text-white/70 transition-colors">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
            </svg>
          </button>
        </div>
      </div>
    </aside>
  );
}
