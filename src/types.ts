export type Page =
  | 'login'
  | 'account'
  // student
  | 'student-dashboard'
  | 'student-assessments'
  | 'assessment-interface'
  | 'results-interface'
  | 'digital-wallet'
  | 'privacy'
  | 'public-verification'
  // teacher
  | 'teacher-class'
  | 'teacher-individual'
  | 'marking'
  | 'assessment-template'
  | 'template-editor'
  | 'item-bank'
  | 'access-logging'
  // school admin
  | 'admin-overview'
  | 'admin-users'
  | 'admin-classes'
  | 'admin-school'
  | 'admin-coins'
  | 'blockchain-ledger'
  // Kanavoogle (platform admin)
  | 'platform-schools'
  | 'platform-school'
  | 'platform-plans'
  | 'platform-usage'
  | 'platform-starter'
  | 'platform-audit'
  | 'platform-ledger';

/** school_admin runs one school; platform_admin is Kanavoogle staff (every school). */
export type UserRole = 'student' | 'teacher' | 'school_admin' | 'platform_admin';
