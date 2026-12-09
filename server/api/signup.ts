// Self sign-up with join codes, school invites, and first-time setup.
//
// - A new installation prints a one-time setup code in the server log. Whoever
//   has it creates the first Kanavoogle (platform) admin from the sign-in page.
// - A Kanavoogle admin adds a school and gets a one-time setup link for the
//   school's admin, who opens it, chooses a password and sets the school up.
// - A school admin turns on the school's staff code; teachers sign up with it.
// - A teacher (or school admin) turns on a class's join code; students sign
//   up with it and land in that class. Codes are unique across schools, so a
//   code always leads to the right school.
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { Router, type Request } from "express";
import { Types } from "mongoose";
import {
  ClassGroupModel,
  SchoolInviteModel,
  SchoolModel,
  UserModel,
  appendAuditLog,
  type SchoolDocument,
  type UserDocument,
} from "../db/models";
import { platformWide } from "../db/plugins/tenant-scoped";
import { currentUser, isSchoolAdmin, requireAuth, requireRole, sampleModeEnabled, startSession } from "../auth/session";
import { rateLimit } from "../auth/rate-limit";
import { hashPassword } from "../security/password";
import { decryptSecret, encryptSecret, lookupHash } from "../security/secrets";
import { inSchool, schoolOf } from "../tenancy/scope";
import { assertSeatAvailable } from "../billing/seats";
import { checkPasswordStrength, publicUser } from "./auth";
import { ApiError } from "./data";

export const signupRoutes = Router();

// No look-alike characters (I, O, 0, 1): easy to read off a whiteboard.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const makeCode = (length: number) => Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
/** "k7q2-m9xd " → "K7Q2M9XD" */
export const normalizeCode = (input: unknown) => String(input ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
/** "K7Q2M9XD" → "K7Q2-M9XD" */
export const formatCode = (code: string) => code.match(/.{1,4}/g)?.join("-") ?? code;

const CLASS_CODE_LENGTH = 8; // 40 bits: can't be guessed
export const STAFF_CODE_LENGTH = 12; // 60 bits
const staffCodeHash = (code: string) => lookupHash("staff-code", code);

function sameCode(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** A new wallet ID, e.g. RVS-2026-JS-4821 (the school's prefix and year). Unique across schools. */
export async function newWalletId(school: SchoolDocument, firstName: string, lastName: string): Promise<string> {
  const prefix = school.walletPrefix;
  const year = school.academicYear ?? new Date().getFullYear();
  const letters = `${firstName[0] ?? "X"}${lastName[0] ?? "X"}`.toUpperCase().replace(/[^A-Z]/g, "X");
  for (let i = 0; i < 20; i++) {
    const id = `${prefix}-${year}-${letters}-${randomInt(1000, 10000)}`;
    if (!(await UserModel.exists({ walletId: id }).setOptions({ platformWide: "wallet IDs are unique across schools" }))) return id;
  }
  return `${prefix}-${year}-${letters}-${randomBytes(3).toString("hex").toUpperCase()}`;
}

/** Sign-ups pause while a school is suspended, closed or its trial has ended. */
function assertSchoolOpen(school: SchoolDocument) {
  const trialOver = school.status === "trial" && school.trialEndsAt && school.trialEndsAt.getTime() < Date.now();
  if (["suspended", "closed"].includes(school.status) || trialOver) {
    throw new ApiError(403, "school_unavailable", "Sign-ups for this school are paused. Ask your school to contact Kanavoogle.");
  }
}

// ------------------------------------------------------- first-time setup

let setupCode: string | null = null;

async function platformAdminExists() {
  return (await UserModel.exists({ role: "platform_admin", status: "active" }).setOptions({ platformWide: "is there a Kanavoogle admin yet?" })) !== null;
}

/** The one-time setup code while there is no Kanavoogle admin, else null. */
export async function ensureSetupCode(): Promise<string | null> {
  if (await platformAdminExists()) {
    setupCode = null;
    return null;
  }
  setupCode ??= makeCode(12);
  return setupCode;
}

/** Called at start-up: prints a one-time setup code if there is no Kanavoogle admin yet. */
export async function announceSetupCodeIfNeeded() {
  if (!(await ensureSetupCode()) || !setupCode) return;
  console.log("");
  console.log("  ┌──────────────────────────────────────────────────────────┐");
  console.log("  │ New installation: no Kanavoogle admin yet.               │");
  console.log(`  │ First-time setup code: ${formatCode(setupCode)}                    │`);
  console.log("  │ Open the app in a browser and enter it to set up.        │");
  console.log("  └──────────────────────────────────────────────────────────┘");
  console.log("");
}

function audit(req: Request, user: UserDocument, action: string, label: string, details: Record<string, unknown> = {}) {
  return appendAuditLog({
    school: user.school ?? null,
    actor: user._id,
    actorRole: user.role,
    action,
    resource: { type: "user", id: user._id.toString() },
    subjectStudent: user.role === "student" ? user._id : undefined,
    ip: req.ip,
    userAgent: req.get("user-agent"),
    status: "success",
    details: { label, ...details },
  });
}

export function text(value: unknown, field: string, max = 100): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) throw new ApiError(400, "missing_field", `${field} is required`);
  if (trimmed.length > max) throw new ApiError(400, "too_long", `${field} can be at most ${max} characters`);
  return trimmed;
}

export function email(value: unknown): string {
  const address = text(value, "Email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new ApiError(400, "invalid_email", "That email address doesn't look right");
  return address;
}

/** Emails are unique across the whole platform (one sign-in page). */
export async function assertEmailFree(address: string) {
  if (await UserModel.exists({ email: address }).setOptions({ platformWide: "emails are unique across schools" })) {
    throw new ApiError(409, "email_taken", "There's already an account with that email. Sign in instead, or ask your administrator to reset the password.");
  }
}

/** The simple password every sample-school account uses. */
export const SAMPLE_PASSWORD = "password123";

/** The one-click sample logins on the sign-in page, in display order. */
export const SAMPLE_LOGINS = [
  "admin@kanavoogle.com",
  "schooladmin@sample.school",
  "teacher@sample.school",
  "student@sample.school",
  "schooladmin@bayview.sample.school",
  "teacher@bayview.sample.school",
  "student@bayview.sample.school",
];

/** GET /api/signup/status: does this installation still need its first Kanavoogle admin? Plus sample logins. */
signupRoutes.get("/signup/status", async (_req, res) => {
  let sample = null;
  if (sampleModeEnabled()) {
    const accounts = await UserModel.find({ sample: true, status: "active", email: { $in: SAMPLE_LOGINS } }, { firstName: 1, lastName: 1, email: 1, role: 1, school: 1 })
      .setOptions({ platformWide: "sample logins on the sign-in page" })
      .lean();
    if (accounts.length) {
      const schools = new Map((await SchoolModel.find({ _id: { $in: accounts.flatMap((a) => (a.school ? [a.school] : [])) } }, { name: 1 }).lean()).map((s) => [String(s._id), s.name]));
      const groups: { name: string; accounts: { role: string; name: string; email: string }[] }[] = [];
      for (const address of SAMPLE_LOGINS) {
        const a = accounts.find((x) => x.email === address);
        if (!a) continue;
        const groupName = a.school ? schools.get(String(a.school)) ?? "School" : "Kanavoogle";
        let group = groups.find((g) => g.name === groupName);
        if (!group) groups.push((group = { name: groupName, accounts: [] }));
        group.accounts.push({ role: a.role, name: `${a.firstName} ${a.lastName}`, email: a.email });
      }
      sample = { password: SAMPLE_PASSWORD, groups };
    }
  }
  res.json({ setupRequired: !(await platformAdminExists()), sample });
});

/** POST /api/signup/setup { setupCode, firstName, lastName, email, password }: the first Kanavoogle admin. */
signupRoutes.post("/signup/setup", rateLimit("setup", 20, 10 * 60_000), async (req, res) => {
  if (await platformAdminExists()) throw new ApiError(409, "already_set_up", "Kanavoogle has already been set up here. Sign in instead.");
  if (!setupCode || !sameCode(normalizeCode(req.body?.setupCode), setupCode)) {
    throw new ApiError(400, "invalid_setup_code", "That setup code isn't right. It's printed in the server's log when the app starts.");
  }
  const address = email(req.body?.email);
  const password = checkPasswordStrength(req.body?.password);
  await assertEmailFree(address);
  const user = await UserModel.create({
    email: address,
    firstName: text(req.body?.firstName, "First name"),
    lastName: text(req.body?.lastName, "Last name"),
    role: "platform_admin",
    passwordHash: await hashPassword(password),
  });
  setupCode = null;
  await startSession(req, res, user, false); // 2FA enrolment comes next (setupRequired)
  await audit(req, user, "user.signup", "Kanavoogle set up (first Kanavoogle admin)");
  res.status(201).json({ user: publicUser(user) });
});

// ---------------------------------------------------------- school invites

export const INVITE_DAYS = 7;
export const inviteTokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

/** Makes a one-time setup link for a school admin (revoking any earlier pending invite for the school and email). */
export async function createInvite(school: SchoolDocument, person: { firstName: string; lastName: string; email: string }, createdBy: Types.ObjectId) {
  await SchoolInviteModel.updateMany({ email: person.email, status: "pending" }, { $set: { status: "revoked" } });
  const token = randomBytes(32).toString("base64url");
  const invite = await SchoolInviteModel.create({
    school: school._id,
    ...person,
    tokenHash: inviteTokenHash(token),
    expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
    createdBy,
  });
  return { invite, token, path: `/#/setup/${token}` };
}

async function pendingInvite(token: unknown) {
  const invite = await SchoolInviteModel.findOne({ tokenHash: inviteTokenHash(String(token ?? "")), status: "pending", expiresAt: { $gt: new Date() } });
  if (!invite) throw new ApiError(404, "invite_invalid", "This setup link has expired or has already been used. Ask Kanavoogle for a new one.");
  return invite;
}

/** GET /api/signup/invite/:token: who and which school a setup link is for. */
signupRoutes.get("/signup/invite/:token", rateLimit("invite-lookup", 100, 10 * 60_000), async (req, res) => {
  const invite = await pendingInvite(req.params.token);
  const school = await SchoolModel.findById(invite.school);
  res.json({ school: school?.name ?? "", email: invite.email, firstName: invite.firstName, lastName: invite.lastName });
});

/** POST /api/signup/invite/:token { password }: the school admin accepts and creates their account. */
signupRoutes.post("/signup/invite/:token", rateLimit("invite-accept", 30, 10 * 60_000), async (req, res) => {
  const password = checkPasswordStrength(req.body?.password);
  const found = await pendingInvite(req.params.token);
  await assertEmailFree(found.email);
  // Mark it used first (atomically), so the same link can't create two accounts.
  const invite = await SchoolInviteModel.findOneAndUpdate({ _id: found._id, status: "pending" }, { $set: { status: "used", usedAt: new Date() } }, { returnDocument: "after" });
  if (!invite) throw new ApiError(404, "invite_invalid", "This setup link has already been used.");
  const school = await SchoolModel.findById(invite.school);
  if (!school || school.status === "closed") throw new ApiError(404, "invite_invalid", "This school is no longer available.");
  const user = await UserModel.create({
    email: invite.email,
    firstName: invite.firstName,
    lastName: invite.lastName,
    role: "school_admin",
    school: school._id,
    passwordHash: await hashPassword(password),
  });
  await startSession(req, res, user, false); // 2FA enrolment comes next (setupRequired)
  await audit(req, user, "user.signup", `School admin accepted the setup link: ${user.firstName} ${user.lastName}`);
  res.status(201).json({ user: publicUser(user) });
});

// ---------------------------------------------------------- join codes

type CodeMatch =
  | { kind: "student"; school: SchoolDocument; classGroup: InstanceType<typeof ClassGroupModel> }
  | { kind: "staff"; school: SchoolDocument };

async function findCode(input: unknown): Promise<CodeMatch> {
  const code = normalizeCode(input);
  if (code.length === CLASS_CODE_LENGTH) {
    const classGroup = await ClassGroupModel.findOne({ joinCode: code, joinEnabled: true, archived: false }).setOptions({ platformWide: "class codes are unique across schools" });
    const school = classGroup && (await SchoolModel.findById(classGroup.school));
    if (classGroup && school) return { kind: "student", school, classGroup };
  }
  if (code.length === STAFF_CODE_LENGTH) {
    const school = await SchoolModel.findOne({ staffCodeHash: staffCodeHash(code), staffCodeEnabled: true }).select("+staffCode");
    if (school?.staffCode && sameCode(code, decryptSecret(school.staffCode))) return { kind: "staff", school };
  }
  throw new ApiError(404, "invalid_code", "That code isn't valid. Check it with your teacher or school (it may have been turned off).");
}

/** POST /api/signup/lookup { code }: what the code is for, before the form is filled in. */
signupRoutes.post("/signup/lookup", rateLimit("signup-lookup", 300, 10 * 60_000), async (req, res) => {
  const match = await findCode(req.body?.code);
  assertSchoolOpen(match.school);
  if (match.kind === "staff") {
    res.json({ kind: "staff", school: match.school.name });
    return;
  }
  const teachers = await UserModel.find({ _id: { $in: match.classGroup.teachers }, school: match.school._id }, { firstName: 1, lastName: 1 }).lean();
  res.json({
    kind: "student",
    school: match.school.name,
    className: match.classGroup.name,
    subject: match.classGroup.subject,
    yearLevel: match.classGroup.yearLevel ?? null,
    teachers: teachers.map((t) => `${t.firstName} ${t.lastName}`),
  });
});

/** POST /api/signup { code, firstName, lastName, email, password, yearLevel? } */
signupRoutes.post("/signup", rateLimit("signup", 300, 10 * 60_000), async (req, res) => {
  const match = await findCode(req.body?.code);
  assertSchoolOpen(match.school);
  const firstName = text(req.body?.firstName, "First name");
  const lastName = text(req.body?.lastName, "Last name");
  const address = email(req.body?.email);
  const password = checkPasswordStrength(req.body?.password);
  await assertEmailFree(address);
  const school = match.school;

  if (match.kind === "staff") {
    const user = await UserModel.create({ email: address, firstName, lastName, role: "teacher", passwordHash: await hashPassword(password), school: school._id });
    await startSession(req, res, user, false); // they set up 2FA next (setupRequired)
    await audit(req, user, "user.signup", `Teacher signed up with the staff code: ${firstName} ${lastName}`);
    res.status(201).json({ user: publicUser(user) });
    return;
  }

  await assertSeatAvailable(school);
  const year = Number(req.body?.yearLevel);
  const user = await UserModel.create({
    email: address,
    firstName,
    lastName,
    role: "student",
    passwordHash: await hashPassword(password),
    yearLevel: Number.isInteger(year) && year >= 1 && year <= 12 ? year : match.classGroup.yearLevel ?? undefined,
    walletId: await newWalletId(school, firstName, lastName),
    school: school._id,
  });
  await ClassGroupModel.updateOne({ _id: match.classGroup._id, school: school._id }, { $addToSet: { students: user._id } });
  await startSession(req, res, user, false);
  await audit(req, user, "user.signup", `Student signed up and joined ${match.classGroup.name}`);
  res.status(201).json({ user: publicUser(user) });
});

/** POST /api/me/classes/join { code }: a signed-in student joins another class in their school. */
signupRoutes.post("/me/classes/join", requireAuth(), requireRole("student"), rateLimit("join", 60, 10 * 60_000), async (req, res) => {
  const me = currentUser(req);
  const match = await findCode(req.body?.code);
  if (match.kind !== "student") throw new ApiError(400, "not_a_class_code", "That's a staff code, not a class code");
  if (String(match.school._id) !== String(me.school)) throw new ApiError(404, "invalid_code", "That class is in a different school.");
  await ClassGroupModel.updateOne({ _id: match.classGroup._id, school: me.school }, { $addToSet: { students: me._id } });
  await audit(req, me, "class.join", `Joined ${match.classGroup.name} with its class code`);
  res.json({ className: match.classGroup.name });
});

// ------------------------------------------------------ managing codes

/** POST /api/classes/:id/join-code { enabled?, regenerate? }: teachers of the class, or school admins. */
signupRoutes.post("/classes/:id/join-code", requireAuth(), requireRole("teacher", "school_admin"), async (req, res) => {
  const me = currentUser(req);
  const id = String(req.params.id);
  if (!Types.ObjectId.isValid(id)) throw new ApiError(400, "invalid_id", "That class ID isn't valid");
  const classGroup = await ClassGroupModel.findOne(inSchool(req, { _id: id, ...(isSchoolAdmin(req) ? {} : { teachers: me._id }) }));
  if (!classGroup) throw new ApiError(404, "class_not_found", "Class not found (or not one of yours)");
  if (req.body?.regenerate || !classGroup.joinCode) {
    for (let i = 0; i < 5; i++) {
      const code = makeCode(CLASS_CODE_LENGTH);
      if (!(await ClassGroupModel.exists({ joinCode: code }).setOptions({ platformWide: "class codes are unique across schools" }))) {
        classGroup.joinCode = code;
        break;
      }
    }
  }
  if (typeof req.body?.enabled === "boolean") classGroup.joinEnabled = req.body.enabled;
  await classGroup.save();
  await appendAuditLog({
    actor: me._id,
    actorRole: me.role,
    action: "class.join_code",
    resource: { type: "class", id: classGroup._id.toString() },
    ip: req.ip,
    userAgent: req.get("user-agent"),
    status: "success",
    details: { label: `${classGroup.name}: class code ${classGroup.joinEnabled ? "on" : "off"}${req.body?.regenerate ? " (new code)" : ""}` },
  });
  res.json({ joinCode: formatCode(classGroup.joinCode!), joinEnabled: classGroup.joinEnabled });
});

/** The school's staff code, for School Settings. */
export async function staffCodeInfo(schoolId: Types.ObjectId) {
  const school = await SchoolModel.findById(schoolId).select("+staffCode");
  return { staffCode: school?.staffCode ? formatCode(decryptSecret(school.staffCode)) : null, staffCodeEnabled: Boolean(school?.staffCodeEnabled) };
}

/** Sets a new staff code on a school (encrypted to show again, hashed to look up). */
export function setStaffCode(school: SchoolDocument) {
  const code = makeCode(STAFF_CODE_LENGTH);
  school.staffCode = encryptSecret(code);
  school.staffCodeHash = staffCodeHash(code);
}

/** POST /api/admin/school/staff-code { enabled?, regenerate? } */
signupRoutes.post("/admin/school/staff-code", requireAuth(), requireRole("school_admin"), async (req, res) => {
  const me = currentUser(req);
  const school = await SchoolModel.findById((await schoolOf(req))._id).select("+staffCode +staffCodeHash");
  if (!school) throw new ApiError(404, "school_not_found", "School not found");
  if (req.body?.regenerate || !school.staffCode) setStaffCode(school);
  if (typeof req.body?.enabled === "boolean") school.staffCodeEnabled = req.body.enabled;
  await school.save();
  await appendAuditLog({
    actor: me._id,
    actorRole: me.role,
    action: "school.staff_code",
    ip: req.ip,
    userAgent: req.get("user-agent"),
    status: "success",
    details: { label: `Staff sign-up code ${school.staffCodeEnabled ? "on" : "off"}${req.body?.regenerate ? " (new code)" : ""}` },
  });
  res.json(await staffCodeInfo(school._id));
});

void platformWide;
