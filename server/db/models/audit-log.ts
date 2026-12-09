import { createHash } from "node:crypto";
import { AUDIT_ACTOR_ROLES, AUDIT_STATUSES } from "../constants";
import { Schema, Types, model, type HydratedDocumentFromSchema, type InferSchemaType } from "../mongoose";
import { appendOnly } from "../plugins/append-only";
import { contextSchool } from "../../tenancy/context";

/** prevHash of the very first entry. */
export const AUDIT_GENESIS_HASH = "0".repeat(64);

export type AuditEntryInput = {
  /**
   * The school whose log this goes in. Leave it out to use the request's
   * school; pass null for the Kanavoogle platform log.
   */
  school?: Types.ObjectId | string | null;
  actor?: Types.ObjectId | string | null;
  actorRole: (typeof AUDIT_ACTOR_ROLES)[number];
  /** Dotted verb, e.g. "auth.login", "results.view", "wallet.coin.issue". */
  action: string;
  resource?: { type: string; id?: string };
  /** The student whose data was accessed. Students can see these entries. */
  subjectStudent?: Types.ObjectId | string | null;
  ip?: string;
  userAgent?: string;
  status?: (typeof AUDIT_STATUSES)[number];
  /** Small, plain-JSON details. Never put passwords, tokens or secrets here. */
  details?: Record<string, unknown>;
};

export type ChainVerification =
  | { ok: true; checked: number }
  | { ok: false; checked: number; brokenAt: number; reason: string };

/**
 * Converts a value to a canonical JSON-safe form: sorted keys, ISO dates,
 * hex ObjectIds, and empty values dropped (MongoDB drops them on save too).
 */
function canonicalise(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object" && (value as { _bsontype?: string })._bsontype === "ObjectId") {
    return (value as Types.ObjectId).toHexString();
  }
  if (Array.isArray(value)) return value.map(canonicalise);
  if (typeof value === "object") {
    const entries = Object.keys(value)
      .sort()
      .map((key) => [key, canonicalise((value as Record<string, unknown>)[key])] as const)
      .filter(([, v]) => v !== null);
    return entries.length > 0 ? Object.fromEntries(entries) : null;
  }
  return value;
}

/** SHA-256 over an entry's contents and the previous entry's hash. */
export function computeAuditHash(entry: Record<string, unknown>): string {
  // chain, school and actingAs were added for multi-school. Entries written
  // before that don't have them, and empty values are dropped, so their
  // hashes are unchanged.
  const payload = canonicalise({
    chain: entry.chain,
    school: entry.school,
    actingAs: entry.actingAs,
    seq: entry.seq,
    at: entry.at,
    prevHash: entry.prevHash,
    actor: entry.actor,
    actorRole: entry.actorRole,
    action: entry.action,
    resource: entry.resource,
    subjectStudent: entry.subjectStudent,
    ip: entry.ip,
    userAgent: entry.userAgent,
    status: entry.status,
    details: entry.details,
  });
  return createHash("sha256").update(JSON.stringify(payload), "utf8").digest("hex");
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: number }).code === 11000;
}

/**
 * Hash-chained, append-only log of security-relevant events: logins, data
 * access, admin actions and coin issuance. Each entry stores the hash of the
 * entry before it, so editing or removing any entry in the middle breaks the
 * chain. verifyAuditChain() detects that.
 *
 * Always write entries with appendAuditLog(), never with AuditLogModel.create().
 */
const auditLogSchema = new Schema(
  {
    /** Which chain: a school's id, or "platform". Entries from before multi-school have none (see legacyChainSchool). */
    chain: { type: String, maxlength: 40 },
    school: { type: Schema.Types.ObjectId, ref: "School" },
    /** A Kanavoogle admin acting as this school's admin. Shown to the school as "Kanavoogle support". */
    actingAs: { type: Boolean },
    seq: { type: Number, required: true, min: 1 },
    at: { type: Date, required: true },
    actor: { type: Schema.Types.ObjectId, ref: "User" },
    actorRole: { type: String, enum: AUDIT_ACTOR_ROLES, required: true },
    action: { type: String, required: true, maxlength: 100, match: /^[a-z][a-z0-9_.-]*$/ },
    resource: {
      type: { type: String, maxlength: 50 },
      id: { type: String, maxlength: 100 },
    },
    subjectStudent: { type: Schema.Types.ObjectId, ref: "User" },
    ip: { type: String, maxlength: 64 },
    userAgent: { type: String, maxlength: 500 },
    status: { type: String, enum: AUDIT_STATUSES, default: "success" },
    details: { type: Schema.Types.Mixed },
    prevHash: { type: String, required: true },
    hash: { type: String, required: true },
  },
  { versionKey: false },
);

appendOnly(auditLogSchema, { name: "AuditLog" });

auditLogSchema.index({ chain: 1, seq: 1 }, { unique: true });
auditLogSchema.index({ school: 1, at: -1 });
auditLogSchema.index({ subjectStudent: 1, at: -1 }); // "who viewed my data"
auditLogSchema.index({ actor: 1, at: -1 });
auditLogSchema.index({ action: 1, at: -1 });

export type AuditLog = InferSchemaType<typeof auditLogSchema>;
export type AuditLogDocument = HydratedDocumentFromSchema<typeof auditLogSchema>;
export const AuditLogModel = model("AuditLog", auditLogSchema);

export const PLATFORM_CHAIN = "platform";

/** The chain an entry goes in: the school's id, or "platform". */
export function chainFor(school: Types.ObjectId | string | null): string {
  return school ? String(school) : PLATFORM_CHAIN;
}

const legacyHolder = globalThis as typeof globalThis & { _auditLegacySchool?: string | null };

/**
 * Entries from before multi-school have no chain. They are the start of the
 * chain of the school that was migrated (recorded by the migration in
 * PlatformSettings.legacyAuditSchool, read once and cached).
 */
export function setLegacyChainSchool(school: string | null | undefined) {
  legacyHolder._auditLegacySchool = school;
}

async function legacySchool(): Promise<string | null> {
  if (legacyHolder._auditLegacySchool === undefined) {
    const settings = await AuditLogModel.db.collection("platformsettings").findOne({ key: "platform" }, { projection: { legacyAuditSchool: 1 } });
    legacyHolder._auditLegacySchool = settings?.legacyAuditSchool ? String(settings.legacyAuditSchool) : null;
  }
  return legacyHolder._auditLegacySchool;
}

/** The Mongo filter for one chain's entries. */
export async function chainFilter(chain: string): Promise<Record<string, unknown>> {
  if (chain !== PLATFORM_CHAIN && chain === (await legacySchool())) {
    return { $or: [{ chain }, { chain: { $exists: false } }] };
  }
  return { chain };
}

const queueHolder = globalThis as typeof globalThis & { _auditQueues?: Map<string, Promise<unknown>> };

/**
 * Appends an entry to the end of its chain (the school's, or the platform's).
 * Safe to call concurrently: appends to one chain from this Node.js process
 * run one at a time, and if another process takes the next sequence number
 * first, the append retries.
 */
export function appendAuditLog(input: AuditEntryInput): Promise<AuditLogDocument> {
  const school = input.school === undefined ? contextSchool() : input.school;
  const chain = chainFor(school ?? null);
  const queues = (queueHolder._auditQueues ??= new Map());
  const run = (queues.get(chain) ?? Promise.resolve()).then(() => appendWithRetry(input, chain, school ?? null));
  queues.set(chain, run.catch(() => undefined)); // one failure must not block later appends
  return run;
}

async function appendWithRetry(input: AuditEntryInput, chain: string, school: Types.ObjectId | string | null): Promise<AuditLogDocument> {
  const maxAttempts = 10;
  const { school: _ignored, ...rest } = input;
  void _ignored;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const last = await AuditLogModel.findOne(await chainFilter(chain), { seq: 1, hash: 1 }).sort({ seq: -1 }).lean();
    const entry = new AuditLogModel({
      ...rest,
      chain,
      school: school ?? undefined,
      actingAs: input.actorRole === "platform_admin" && chain !== PLATFORM_CHAIN ? true : undefined,
      seq: (last?.seq ?? 0) + 1,
      at: new Date(),
      prevHash: last?.hash ?? AUDIT_GENESIS_HASH,
    });
    // Hash the casted document (after trimming and defaults) so the hash
    // matches exactly what gets stored.
    entry.hash = computeAuditHash(entry.toObject());
    try {
      return await entry.save();
    } catch (error) {
      if (!isDuplicateKeyError(error) || attempt === maxAttempts) throw error;
      // Another process took this sequence number. Back off a random amount, then retry.
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 25 * attempt));
    }
  }
  throw new Error("unreachable");
}

// ------------------------------------------------------------- verification

const checkpointSchema = new Schema(
  {
    chain: { type: String, required: true, unique: true },
    seq: { type: Number, required: true },
    hash: { type: String, required: true },
    verifiedAt: { type: Date, required: true },
    fullVerifiedAt: { type: Date },
  },
  { versionKey: false, collection: "auditcheckpoints" },
);
export const AuditCheckpointModel = model("AuditCheckpoint", checkpointSchema);

/**
 * Checks one chain's sequence numbers, links and hashes. Normally starts from
 * the last verified checkpoint and checks only newer entries (cheap enough to
 * run on every page load); `full` re-checks the whole chain (run nightly and
 * by `pnpm audit:verify`). Removing entries from the end is detected against
 * the checkpoint; anchoring checkpoints on the Fabric ledger is future work.
 */
export async function verifyAuditChain(chain: string, { full = false }: { full?: boolean } = {}): Promise<ChainVerification> {
  const checkpoint = full ? null : await AuditCheckpointModel.findOne({ chain }).lean();
  let expectedSeq = 1;
  let expectedPrevHash = AUDIT_GENESIS_HASH;
  let checked = 0;
  const base = await chainFilter(chain);
  if (checkpoint) {
    const anchor = await AuditLogModel.findOne({ ...base, seq: checkpoint.seq }).lean();
    if (!anchor) {
      const last = await AuditLogModel.findOne(base, { seq: 1 }).sort({ seq: -1 }).lean();
      return { ok: false, checked: 0, brokenAt: (last?.seq ?? 0) + 1, reason: "entries have been removed from the end of the log" };
    }
    if (anchor.hash !== checkpoint.hash || computeAuditHash(anchor) !== anchor.hash) {
      return { ok: false, checked: 0, brokenAt: checkpoint.seq, reason: "a checked entry has been changed" };
    }
    expectedSeq = checkpoint.seq + 1;
    expectedPrevHash = anchor.hash;
  }
  let lastSeq = checkpoint?.seq ?? 0;
  let lastHash = checkpoint?.hash ?? AUDIT_GENESIS_HASH;
  for await (const entry of AuditLogModel.find({ ...base, seq: { $gte: expectedSeq } }).sort({ seq: 1 }).lean().cursor()) {
    const fail = (reason: string): ChainVerification => ({ ok: false, checked, brokenAt: entry.seq, reason });
    if (entry.seq !== expectedSeq) return fail(`expected seq ${expectedSeq}, found ${entry.seq}`);
    if (entry.prevHash !== expectedPrevHash) return fail("prevHash does not match the previous entry");
    if (computeAuditHash(entry) !== entry.hash) return fail("entry contents do not match its hash");
    expectedSeq += 1;
    expectedPrevHash = entry.hash;
    lastSeq = entry.seq;
    lastHash = entry.hash;
    checked += 1;
  }
  if (lastSeq > 0) {
    const now = new Date();
    await AuditCheckpointModel.updateOne(
      { chain },
      { $set: { seq: lastSeq, hash: lastHash, verifiedAt: now, ...(full ? { fullVerifiedAt: now } : {}) } },
      { upsert: true },
    );
  }
  const total = checkpoint ? checkpoint.seq + checked : checked;
  return { ok: true, checked: total };
}
