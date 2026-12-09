import type { Page, UserRole } from '../types';

export type Section = 'platform' | 'student' | 'teaching' | 'admin' | 'account';

export interface PageInfo {
  title: string;
  section: Section;
  icon: string;
  /** Who may open it (by the role used for permissions: a Kanavoogle admin acting in a school counts as its school admin). */
  roles: UserRole[];
  /** Shown in the sidebar (some pages are only reached from other pages). */
  nav?: boolean;
  /** Full screen, without the sidebar. */
  fullscreen?: boolean;
}

const staff: UserRole[] = ['teacher', 'school_admin'];
const everyone: UserRole[] = ['student', 'teacher', 'school_admin', 'platform_admin'];
const kanavoogle: UserRole[] = ['platform_admin'];

export const PAGES: Record<Exclude<Page, 'login'>, PageInfo> = {
  'platform-schools': { title: 'Schools', section: 'platform', icon: '🏢', roles: kanavoogle, nav: true },
  'platform-school': { title: 'School', section: 'platform', icon: '🏢', roles: kanavoogle },
  'platform-usage': { title: 'AI Usage & Revenue', section: 'platform', icon: '📊', roles: kanavoogle, nav: true },
  'platform-plans': { title: 'Plans', section: 'platform', icon: '🏷️', roles: kanavoogle, nav: true },
  'platform-starter': { title: 'Starter Questions', section: 'platform', icon: '📚', roles: kanavoogle, nav: true },
  'platform-ledger': { title: 'Blockchain', section: 'platform', icon: '⛓️', roles: kanavoogle, nav: true },
  'platform-audit': { title: 'Kanavoogle Audit Log', section: 'platform', icon: '🔒', roles: kanavoogle, nav: true },

  'student-dashboard': { title: 'Dashboard', section: 'student', icon: '🎓', roles: ['student'], nav: true },
  'student-assessments': { title: 'My Assessments', section: 'student', icon: '✏️', roles: ['student'], nav: true },
  'assessment-interface': { title: 'Assessment', section: 'student', icon: '✏️', roles: ['student'], fullscreen: true },
  'results-interface': { title: 'Results', section: 'student', icon: '📊', roles: ['student'], nav: true },
  'digital-wallet': { title: 'Skills Wallet', section: 'student', icon: '💎', roles: ['student'], nav: true },
  privacy: { title: 'Sharing & Privacy', section: 'student', icon: '🔗', roles: ['student'], nav: true },
  'public-verification': { title: 'Verify a Credential', section: 'student', icon: '✅', roles: everyone, fullscreen: true },

  'teacher-class': { title: 'Class Results', section: 'teaching', icon: '📈', roles: staff, nav: true },
  'teacher-individual': { title: 'Individual Results', section: 'teaching', icon: '👤', roles: staff },
  marking: { title: 'Marking & Release', section: 'teaching', icon: '📝', roles: staff, nav: true },
  'assessment-template': { title: 'Assessment Templates', section: 'teaching', icon: '📋', roles: staff, nav: true },
  'template-editor': { title: 'Edit Template', section: 'teaching', icon: '📋', roles: staff },
  'item-bank': { title: 'Question Bank', section: 'teaching', icon: '🗃️', roles: staff, nav: true },

  'admin-overview': { title: 'Overview', section: 'admin', icon: '🏫', roles: ['school_admin'], nav: true },
  'admin-users': { title: 'Users', section: 'admin', icon: '👥', roles: ['school_admin'], nav: true },
  'admin-classes': { title: 'Classes', section: 'admin', icon: '🗂️', roles: ['school_admin'], nav: true },
  'admin-coins': { title: 'Skill Coins', section: 'admin', icon: '🪙', roles: ['school_admin'], nav: true },
  'blockchain-ledger': { title: 'Blockchain Ledger', section: 'admin', icon: '⛓️', roles: ['school_admin'], nav: true },
  'admin-school': { title: 'School Settings', section: 'admin', icon: '⚙️', roles: ['school_admin'], nav: true },

  'access-logging': { title: 'Access Logs', section: 'account', icon: '🔒', roles: ['student', 'teacher', 'school_admin'], nav: true },
  account: { title: 'My Account', section: 'account', icon: '🙂', roles: everyone, nav: true },
};

export const SECTIONS: Record<Section, { label: string; dot: string; text: string; active: string }> = {
  platform: { label: 'Kanavoogle', dot: 'bg-cyan-400', text: 'text-cyan-400', active: 'bg-cyan-600/30 text-cyan-200 border border-cyan-500/30' },
  student: { label: 'Student', dot: 'bg-orange-400', text: 'text-orange-400', active: 'bg-orange-600/30 text-orange-300 border border-orange-500/30' },
  teaching: { label: 'Teaching', dot: 'bg-emerald-400', text: 'text-emerald-400', active: 'bg-emerald-600/30 text-emerald-300 border border-emerald-500/30' },
  admin: { label: 'School administration', dot: 'bg-blue-400', text: 'text-blue-400', active: 'bg-blue-600/30 text-blue-300 border border-blue-500/30' },
  account: { label: 'Account', dot: 'bg-purple-400', text: 'text-purple-400', active: 'bg-purple-600/30 text-purple-300 border border-purple-500/30' },
};

/** What a signed-in person can open: their permission role, and whether they are Kanavoogle staff. */
export interface Access {
  role: UserRole;
  platform: boolean;
}

export function homePage(access: Access): Page {
  if (access.role === 'platform_admin') return 'platform-schools';
  if (access.role === 'student') return 'student-dashboard';
  if (access.role === 'teacher') return 'teacher-class';
  if (access.role === 'school_admin') return 'admin-overview';
  return 'login';
}

export function canOpen(access: Access, page: Page): boolean {
  if (page === 'login') return false;
  const info = PAGES[page];
  if (info.section === 'platform') return access.platform;
  return info.roles.includes(access.role);
}

/** Label for the Access Logs page, which means something different to each role. */
export function pageTitle(page: Exclude<Page, 'login'>, role: UserRole): string {
  if (page === 'access-logging') return role === 'student' ? 'Who Accessed My Data' : role === 'teacher' ? 'Access Logs' : 'Audit Log';
  return PAGES[page].title;
}

export const ROLE_LABELS: Record<UserRole, string> = {
  student: 'Student',
  teacher: 'Teacher',
  school_admin: 'School admin',
  platform_admin: 'Kanavoogle admin',
};
