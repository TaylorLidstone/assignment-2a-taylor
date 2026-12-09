// Shared constants for the data model. This file has no database imports, so
// Client Components may import it directly (e.g. for skill labels).

/** The seven core skills the Digital Skills Wallet tracks. */
export const SKILLS = [
  { key: "analytical-thinking", label: "Analytical Thinking" },
  { key: "research", label: "Research" },
  { key: "critical-thinking", label: "Critical Thinking" },
  { key: "creativity", label: "Creativity" },
  { key: "decision-making", label: "Decision-Making" },
  { key: "collaboration", label: "Collaboration" },
  { key: "adaptability", label: "Adaptability" },
] as const;

export type SkillKey = (typeof SKILLS)[number]["key"];
export const SKILL_KEYS = SKILLS.map((skill) => skill.key) as readonly SkillKey[];

export function skillLabel(key: SkillKey): string {
  return SKILLS.find((skill) => skill.key === key)?.label ?? key;
}

/**
 * school_admin runs one school. platform_admin is Kanavoogle staff: runs the
 * whole app across every school, and can act as any school's admin.
 */
export const USER_ROLES = ["student", "teacher", "school_admin", "platform_admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];
/** Roles that belong to a school (everyone except Kanavoogle staff). */
export const SCHOOL_ROLES = ["student", "teacher", "school_admin"] as const;

export const SCHOOL_STATUSES = ["setup", "trial", "active", "suspended", "closed"] as const;
export type SchoolStatus = (typeof SCHOOL_STATUSES)[number];

export const USER_STATUSES = ["active", "deactivated"] as const;

export const DIFFICULTY_LEVELS = ["foundation", "intermediate", "advanced"] as const;
export type DifficultyLevel = (typeof DIFFICULTY_LEVELS)[number];

export const TEMPLATE_STATUSES = ["draft", "published", "archived"] as const;

export const ITEM_TYPES = ["multiple_choice", "short_response"] as const;
export const ITEM_SOURCES = ["teacher", "ai", "starter"] as const;
/**
 * Item bank lifecycle. AI-drafted items go draft -> pending_review once the
 * AI has validated them. Only an educator can move an item to approved, and
 * only approved items may be used in an assessment.
 */
export const ITEM_STATUSES = ["draft", "pending_review", "approved", "rejected", "retired"] as const;

/** Item complexity, 1 (recall) to 5 (complex reasoning). Scoring weights by it. */
export const MIN_COMPLEXITY = 1;
export const MAX_COMPLEXITY = 5;

export const ATTEMPT_STATUSES = ["in_progress", "submitted", "marked", "released"] as const;

export const WALLET_EVENT_TYPES = ["issued", "revoked"] as const;
/** Sync state of a wallet event with the Hyperledger Fabric ledger. */
export const LEDGER_STATUSES = ["pending", "committed", "failed"] as const;

export const CONSENT_SCOPES = ["individual_results", "wallet"] as const;
export type ConsentScope = (typeof CONSENT_SCOPES)[number];

// "admin" is the single-school role before multi-school; old audit entries keep it.
export const AUDIT_ACTOR_ROLES = [...USER_ROLES, "admin", "anonymous", "system"] as const;
export const AUDIT_STATUSES = ["success", "warning", "denied", "failure"] as const;
