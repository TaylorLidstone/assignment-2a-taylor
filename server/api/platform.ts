// Kanavoogle (platform admin) routes: schools and their subscriptions,
// school-admin invites, plans, AI usage and revenue, the starter question
// set, and "open as admin" (acting in a school, which is logged).
import { Router, type Request } from "express";
import { Types } from "mongoose";
import { SKILL_KEYS, skillLabel, type SkillKey } from "../db/constants";
import {
  AiUsageMonthlyModel,
  AssessmentItemModel,
  CreditTopUpModel,
  PlanModel,
  SchoolInviteModel,
  SchoolModel,
  SessionModel,
  StarterItemModel,
  UserModel,
  appendAuditLog,
  platformSettings,
  type SchoolDocument,
  type UserDocument,
} from "../db/models";
import { currentUser, requireAuth, requirePlatformAdmin } from "../auth/session";
import { runInSchool } from "../tenancy/context";
import { activeStudents } from "../billing/seats";
import { periodFor, refreshAllowance, schoolPlanSummary } from "../billing/allowance";
import { creditsToMicros, microsToCredits } from "../billing/prices";
import { assertEmailFree, createInvite, email as emailField, setStaffCode, text } from "./signup";
import { loadLedgerOverview, networkInfo } from "./ledger";
import { ApiError } from "./data";
import { formatDate, formatTimestamp } from "./format";

export const platformRoutes = Router();
const platform = [requireAuth(), requirePlatformAdmin];

function objectId(value: unknown, what = "ID"): Types.ObjectId {
  if (typeof value !== "string" || !Types.ObjectId.isValid(value)) throw new ApiError(400, "invalid_id", `That ${what} isn't valid`);
  return new Types.ObjectId(value);
}

function int(value: unknown, field: string, min: number, max: number, fallback?: number): number {
  if ((value === undefined || value === null || value === "") && fallback !== undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new ApiError(400, "invalid_field", `${field} must be a whole number from ${min} to ${max}`);
  return n;
}

/** Logs a platform action in Kanavoogle's log, and in the school's own log when it affects one school. */
async function audit(req: Request, me: UserDocument, action: string, label: string, school?: SchoolDocument | null) {
  const base = { actor: me._id, actorRole: me.role, action, ip: req.ip, userAgent: req.get("user-agent"), status: "success" as const };
  await appendAuditLog({ ...base, school: null, resource: school ? { type: "school", id: school._id.toString() } : undefined, details: { label: school ? `${school.name}: ${label}` : label } });
  if (school) await appendAuditLog({ ...base, school: school._id, details: { label: `Kanavoogle: ${label}` } });
}

const publicUrl = (req: Request) => (process.env.PUBLIC_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
const dollars = (cents: number) => Math.round(cents) / 100;

/** Revenue figures for a school (A$): annual contract value, and this month's share plus top-ups. */
function revenue(school: SchoolDocument, topUpCentsThisMonth: number) {
  const annualCents = (school.subscription?.seatsLicensed ?? 0) * (school.subscription?.pricePerStudentPerYearCents ?? 0);
  const billable = ["trial", "active"].includes(school.status) && school.status !== "trial";
  return {
    annualContractValue: dollars(billable ? annualCents : 0),
    monthlyRevenue: dollars((billable ? annualCents / 12 : 0) + topUpCentsThisMonth),
  };
}

async function monthTopUps(period: string) {
  const [y, m] = period.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1));
  const to = new Date(Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1));
  const rows = await CreditTopUpModel.aggregate<{ _id: Types.ObjectId; cents: number; credits: number }>([
    { $match: { at: { $gte: from, $lt: to } } },
    { $group: { _id: "$school", cents: { $sum: "$priceCents" }, credits: { $sum: "$credits" } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r]));
}

async function monthCosts(period: string) {
  const rows = await AiUsageMonthlyModel.aggregate<{ _id: Types.ObjectId | null; micros: number; calls: number }>([
    { $match: { period } },
    { $group: { _id: "$school", micros: { $sum: "$costMicros" }, calls: { $sum: "$calls" } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r]));
}

// ------------------------------------------------------------- overview

/** GET /api/platform/overview: totals and alerts across every school. */
platformRoutes.get("/platform/overview", ...platform, async (_req, res) => {
  const period = periodFor("Australia/Brisbane");
  const [schools, settings, costs, topUps] = await Promise.all([SchoolModel.find().sort({ name: 1 }), platformSettings(), monthCosts(period), monthTopUps(period)]);
  let annual = 0;
  let monthly = 0;
  let students = 0;
  const alerts: { school: string; id: string; text: string; tone: "amber" | "red" }[] = [];
  for (const school of schools) {
    const r = revenue(school, topUps.get(String(school._id))?.cents ?? 0);
    annual += r.annualContractValue;
    monthly += r.monthlyRevenue;
    const used = await activeStudents(school._id);
    students += used;
    const plan = await schoolPlanSummary(school);
    if (plan.ai.state === "exhausted" && plan.ai.allowanceCredits > 0) alerts.push({ school: school.name, id: String(school._id), text: "AI allowance used up", tone: "red" });
    else if (plan.ai.state === "low") alerts.push({ school: school.name, id: String(school._id), text: "AI allowance below 20%", tone: "amber" });
    const licensed = school.subscription?.seatsLicensed ?? 0;
    if (licensed && used >= licensed * 0.95) alerts.push({ school: school.name, id: String(school._id), text: `${used} of ${licensed} student places used`, tone: used >= licensed ? "red" : "amber" });
    if (school.status === "trial" && school.trialEndsAt && school.trialEndsAt.getTime() - Date.now() < 14 * 86_400_000) {
      alerts.push({ school: school.name, id: String(school._id), text: school.trialEndsAt.getTime() < Date.now() ? "Trial has ended" : `Trial ends ${formatDate(school.trialEndsAt)}`, tone: "amber" });
    }
    if (school.status === "suspended") alerts.push({ school: school.name, id: String(school._id), text: "Suspended", tone: "red" });
  }
  const costMicros = [...costs.values()].reduce((t, c) => t + c.micros, 0);
  const costAud = (costMicros / 1_000_000) * settings.usdToAud;
  res.json({
    period,
    schools: { total: schools.length, byStatus: Object.fromEntries(["setup", "trial", "active", "suspended", "closed"].map((s) => [s, schools.filter((x) => x.status === s).length])) },
    students,
    revenue: { annualContractValue: Math.round(annual * 100) / 100, monthly: Math.round(monthly * 100) / 100, currency: "AUD" },
    claude: { costUsd: Math.round(costMicros / 10_000) / 100, costAud: Math.round(costAud * 100) / 100, calls: [...costs.values()].reduce((t, c) => t + c.calls, 0) },
    margin: { monthlyAud: Math.round((monthly - costAud) * 100) / 100 },
    usdToAud: settings.usdToAud,
    alerts,
  });
});

// ------------------------------------------------------------- schools

async function schoolRow(school: SchoolDocument, costs: Map<string, { micros: number }>, topUps: Map<string, { cents: number }>, usdToAud: number) {
  const plan = await schoolPlanSummary(school);
  const costMicros = costs.get(String(school._id))?.micros ?? 0;
  const r = revenue(school, topUps.get(String(school._id))?.cents ?? 0);
  const costAud = (costMicros / 1_000_000) * usdToAud;
  return {
    id: school._id.toString(),
    name: school.name,
    walletPrefix: school.walletPrefix,
    status: school.status,
    plan: plan.plan,
    trialEndsAt: plan.trialEndsAt,
    seats: plan.seats,
    ai: plan.ai,
    claudeCostUsd: Math.round(costMicros / 10_000) / 100,
    claudeCostAud: Math.round(costAud * 100) / 100,
    ...r,
    marginAud: Math.round((r.monthlyRevenue - costAud) * 100) / 100,
    costPerStudentAud: plan.seats.used ? Math.round((costAud / plan.seats.used) * 100) / 100 : null,
    created: formatDate(school.createdAt),
  };
}

platformRoutes.get("/platform/schools", ...platform, async (_req, res) => {
  const period = periodFor("Australia/Brisbane");
  const [schools, costs, topUps, settings] = await Promise.all([SchoolModel.find().sort({ name: 1 }), monthCosts(period), monthTopUps(period), platformSettings()]);
  res.json({ period, schools: await Promise.all(schools.map((s) => schoolRow(s, costs, topUps, settings.usdToAud))) });
});

/** Copies a plan's price and features onto a school's subscription. */
function applyPlan(school: SchoolDocument, plan: InstanceType<typeof PlanModel>) {
  school.set({
    "subscription.plan": plan._id,
    "subscription.pricePerStudentPerYearCents": plan.pricePerStudentPerYearCents,
    "subscription.currency": plan.currency,
    "subscription.graceSeats": school.subscription?.graceSeats || plan.graceSeats || 0,
    features: { aiQuestions: plan.features?.aiQuestions !== false, aiMarking: plan.features?.aiMarking !== false, aiFeedback: plan.features?.aiFeedback !== false },
  });
}

/** POST /api/platform/schools { name, shortName?, walletPrefix, plan, seats?, trial?, admin: { firstName, lastName, email } } */
platformRoutes.post("/platform/schools", ...platform, async (req, res) => {
  const me = currentUser(req);
  const body = req.body ?? {};
  const name = text(body.name, "School name", 200);
  const walletPrefix = text(body.walletPrefix, "Wallet prefix", 6).toUpperCase();
  if (!/^[A-Z]{2,6}$/.test(walletPrefix)) throw new ApiError(400, "invalid_field", "Wallet prefix must be 2 to 6 letters");
  if (await SchoolModel.exists({ walletPrefix })) throw new ApiError(409, "prefix_taken", "Another school already uses that wallet prefix");
  const plan = await PlanModel.findOne(Types.ObjectId.isValid(String(body.plan)) ? { _id: body.plan } : { code: String(body.plan ?? "") });
  if (!plan) throw new ApiError(400, "invalid_plan", "Choose a plan");
  const admin = body.admin ?? {};
  const person = { firstName: text(admin.firstName, "School admin's first name"), lastName: text(admin.lastName, "School admin's last name"), email: emailField(admin.email) };
  await assertEmailFree(person.email);
  const seats = int(body.seats, "Student places", 0, 1_000_000, plan.defaultSeats ?? 0);
  const trial = body.trial === undefined ? (plan.trialDays ?? 0) > 0 : Boolean(body.trial);
  const now = new Date();
  const school = new SchoolModel({
    name,
    shortName: typeof body.shortName === "string" ? body.shortName.trim().slice(0, 40) : undefined,
    walletPrefix,
    academicYear: now.getFullYear(),
    status: "setup",
    trialEndsAt: trial ? new Date(now.getTime() + (plan.trialDays || 30) * 86_400_000) : undefined,
    "subscription.seatsLicensed": seats,
    "subscription.periodStart": now,
    "subscription.periodEnd": new Date(now.getTime() + 365 * 86_400_000),
    createdBy: me._id,
  });
  applyPlan(school, plan);
  setStaffCode(school);
  await school.save();
  await refreshAllowance(school._id);
  const invite = await createInvite(school, person, me._id);
  await audit(req, me, "platform.school.create", `School added on the ${plan.name} plan (${seats} student places); setup link made for ${person.email}`, school);
  res.status(201).json({ id: school._id.toString(), setupUrl: `${publicUrl(req)}${invite.path}`, expiresAt: invite.invite.expiresAt });
});

platformRoutes.get("/platform/schools/:id", ...platform, async (req, res) => {
  const school = await SchoolModel.findById(objectId(req.params.id, "school"));
  if (!school) throw new ApiError(404, "school_not_found", "School not found");
  const period = periodFor(school.timezone ?? undefined);
  const [costs, topUps, settings, admins, invites, usage, history, counts] = await Promise.all([
    monthCosts(period),
    monthTopUps(period),
    platformSettings(),
    UserModel.find({ school: school._id, role: "school_admin" }, { firstName: 1, lastName: 1, email: 1, status: 1, lastLoginAt: 1 }).lean(),
    SchoolInviteModel.find({ school: school._id, status: "pending" }).sort({ createdAt: -1 }).lean(),
    AiUsageMonthlyModel.find({ school: school._id, period }).lean(),
    CreditTopUpModel.find({ school: school._id }).sort({ at: -1 }).limit(20).lean(),
    UserModel.aggregate<{ _id: string; n: number }>([{ $match: { school: school._id, status: "active" } }, { $group: { _id: "$role", n: { $sum: 1 } } }]),
  ]);
  const row = await schoolRow(school, costs, topUps, settings.usdToAud);
  res.json({
    ...row,
    shortName: school.shortName ?? "",
    contactEmail: school.contactEmail ?? "",
    subscription: {
      planId: school.subscription?.plan?.toString() ?? null,
      seatsLicensed: school.subscription?.seatsLicensed ?? 0,
      graceSeats: school.subscription?.graceSeats ?? 0,
      pricePerStudentPerYear: dollars(school.subscription?.pricePerStudentPerYearCents ?? 0),
      periodStart: school.subscription?.periodStart ? formatDate(school.subscription.periodStart) : null,
      periodEnd: school.subscription?.periodEnd ? formatDate(school.subscription.periodEnd) : null,
      billingContact: { name: school.subscription?.billingContact?.name ?? "", email: school.subscription?.billingContact?.email ?? "" },
      notes: school.subscription?.notes ?? "",
    },
    people: Object.fromEntries(counts.map((c) => [c._id, c.n])),
    admins: admins.map((a) => ({ id: a._id.toString(), name: `${a.firstName} ${a.lastName}`, email: a.email, status: a.status, lastLogin: a.lastLoginAt ? formatTimestamp(a.lastLoginAt) : null })),
    invites: invites.map((i) => ({ id: i._id.toString(), name: `${i.firstName} ${i.lastName}`, email: i.email, expires: formatDate(i.expiresAt) })),
    usage: usage.map((u) => ({ feature: u.feature, model: u.model, calls: u.calls, fallbacks: u.fallbacks, inputTokens: u.inputTokens, outputTokens: u.outputTokens, costUsd: Math.round(u.costMicros / 10_000) / 100 })),
    topUps: history.map((t) => ({ credits: t.credits, price: dollars(t.priceCents ?? 0), invoiceRef: t.invoiceRef ?? "", note: t.note ?? "", date: formatDate(t.at) })),
  });
});

/** PUT /api/platform/schools/:id { plan?, seatsLicensed?, graceSeats?, status?, trialEndsAt?, billingContact?, notes? } */
platformRoutes.put("/platform/schools/:id", ...platform, async (req, res) => {
  const me = currentUser(req);
  const school = await SchoolModel.findById(objectId(req.params.id, "school"));
  if (!school) throw new ApiError(404, "school_not_found", "School not found");
  const body = req.body ?? {};
  const changes: string[] = [];
  if (body.plan !== undefined && String(body.plan) !== String(school.subscription?.plan ?? "")) {
    const plan = await PlanModel.findById(objectId(String(body.plan), "plan"));
    if (!plan) throw new ApiError(400, "invalid_plan", "Unknown plan");
    applyPlan(school, plan);
    changes.push(`plan → ${plan.name}`);
  }
  if (body.seatsLicensed !== undefined) {
    const seats = int(body.seatsLicensed, "Student places", 0, 1_000_000);
    if (seats !== school.subscription?.seatsLicensed) changes.push(`student places → ${seats}`);
    school.set("subscription.seatsLicensed", seats);
  }
  if (body.graceSeats !== undefined) school.set("subscription.graceSeats", int(body.graceSeats, "Grace places", 0, 100_000));
  if (body.status !== undefined && body.status !== school.status) {
    if (!["trial", "active", "suspended", "closed"].includes(body.status)) throw new ApiError(400, "invalid_status", "Unknown status");
    changes.push(`status ${school.status} → ${body.status}`);
    school.status = body.status;
  }
  if (body.trialEndsAt !== undefined) school.trialEndsAt = body.trialEndsAt ? new Date(String(body.trialEndsAt)) : undefined;
  if (body.billingContact) {
    school.set("subscription.billingContact.name", typeof body.billingContact.name === "string" ? body.billingContact.name.trim().slice(0, 200) : undefined);
    school.set("subscription.billingContact.email", typeof body.billingContact.email === "string" ? body.billingContact.email.trim().toLowerCase().slice(0, 254) : undefined);
  }
  if (typeof body.notes === "string") school.set("subscription.notes", body.notes.slice(0, 2000));
  await school.save();
  await refreshAllowance(school._id);
  // Suspending or closing a school signs its people out.
  if (["suspended", "closed"].includes(school.status) && changes.some((c) => c.startsWith("status"))) {
    const people = await UserModel.find({ school: school._id }, { _id: 1 }).lean();
    await SessionModel.deleteMany({ user: { $in: people.map((p) => p._id) } });
  }
  await audit(req, me, "platform.school.update", `Subscription updated${changes.length ? `: ${changes.join(", ")}` : ""}`, school);
  res.json({ ok: true });
});

/** POST /api/platform/schools/:id/invites { firstName, lastName, email }: another setup link for a school admin. */
platformRoutes.post("/platform/schools/:id/invites", ...platform, async (req, res) => {
  const me = currentUser(req);
  const school = await SchoolModel.findById(objectId(req.params.id, "school"));
  if (!school) throw new ApiError(404, "school_not_found", "School not found");
  const person = { firstName: text(req.body?.firstName, "First name"), lastName: text(req.body?.lastName, "Last name"), email: emailField(req.body?.email) };
  await assertEmailFree(person.email);
  const invite = await createInvite(school, person, me._id);
  await audit(req, me, "platform.invite", `Setup link made for a school admin: ${person.email}`, school);
  res.status(201).json({ setupUrl: `${publicUrl(req)}${invite.path}`, expiresAt: invite.invite.expiresAt });
});

platformRoutes.post("/platform/schools/:id/invites/:inviteId/revoke", ...platform, async (req, res) => {
  const me = currentUser(req);
  const school = await SchoolModel.findById(objectId(req.params.id, "school"));
  if (!school) throw new ApiError(404, "school_not_found", "School not found");
  const result = await SchoolInviteModel.updateOne({ _id: objectId(req.params.inviteId, "invite"), school: school._id, status: "pending" }, { $set: { status: "revoked" } });
  if (!result.matchedCount) throw new ApiError(404, "invite_not_found", "No pending setup link with that id");
  await audit(req, me, "platform.invite.revoke", "Setup link cancelled", school);
  res.json({ ok: true });
});

/** POST /api/platform/schools/:id/top-ups { credits, priceCents?, invoiceRef?, note? }: AI credits the school bought. */
platformRoutes.post("/platform/schools/:id/top-ups", ...platform, async (req, res) => {
  const me = currentUser(req);
  const school = await SchoolModel.findById(objectId(req.params.id, "school"));
  if (!school) throw new ApiError(404, "school_not_found", "School not found");
  const credits = int(req.body?.credits, "Credits", 1, 10_000_000);
  const priceCents = int(req.body?.priceCents, "Price", 0, 1_000_000_000, 0);
  await CreditTopUpModel.create({
    school: school._id,
    credits,
    priceCents,
    currency: school.subscription?.currency ?? "AUD",
    invoiceRef: typeof req.body?.invoiceRef === "string" ? req.body.invoiceRef.slice(0, 100) : undefined,
    note: typeof req.body?.note === "string" ? req.body.note.slice(0, 500) : undefined,
    addedBy: me._id,
  });
  await SchoolModel.updateOne({ _id: school._id }, { $inc: { "ai.topUpMicros": creditsToMicros(credits) } });
  await audit(req, me, "platform.topup", `${credits.toLocaleString("en-AU")} AI credits added${priceCents ? ` (A$${dollars(priceCents).toFixed(2)})` : ""}`, school);
  res.status(201).json({ ok: true });
});

// ------------------------------------------------------------- acting as a school admin

/** POST /api/platform/act-as { schoolId, reason }: open a school as its admin (logged in both logs). */
platformRoutes.post("/platform/act-as", ...platform, async (req, res) => {
  const me = currentUser(req);
  const school = await SchoolModel.findById(objectId(req.body?.schoolId, "school"));
  if (!school) throw new ApiError(404, "school_not_found", "School not found");
  const reason = text(req.body?.reason, "Reason", 300);
  await SessionModel.updateOne({ _id: req.auth!.session._id }, { $set: { actingSchool: school._id, actingSince: new Date() } });
  await audit(req, me, "platform.act_as", `Opened as school admin. Reason: ${reason}`, school);
  res.json({ school: { id: school._id.toString(), name: school.name, shortName: school.shortName ?? null, status: school.status }, acting: true });
});

platformRoutes.delete("/platform/act-as", ...platform, async (req, res) => {
  const me = currentUser(req);
  const acting = req.auth!.session.actingSchool;
  await SessionModel.updateOne({ _id: req.auth!.session._id }, { $unset: { actingSchool: "", actingSince: "" } });
  const school = acting ? await SchoolModel.findById(acting) : null;
  if (school) await audit(req, me, "platform.act_as.end", "Closed the school (stopped acting as its admin)", school);
  res.json({ acting: false });
});

// ------------------------------------------------------------- plans

function planFields(body: Record<string, unknown>) {
  const features = (body.features ?? {}) as Record<string, unknown>;
  const topUp = (body.topUpPack ?? {}) as Record<string, unknown>;
  const limits = (body.aiLimits ?? {}) as Record<string, unknown>;
  return {
    name: text(body.name, "Plan name", 80),
    description: typeof body.description === "string" ? body.description.slice(0, 500) : "",
    pricePerStudentPerYearCents: int(body.pricePerStudentPerYearCents, "Price per student", 0, 100_000_00),
    includedMonthlyCredits: int(body.includedMonthlyCredits, "Monthly AI credits", 0, 100_000_000, 0),
    includedCreditsPerSeat: int(body.includedCreditsPerSeat, "AI credits per student", 0, 100_000, 0),
    topUpPack: { credits: int(topUp.credits, "Top-up credits", 0, 100_000_000, 1000), priceCents: int(topUp.priceCents, "Top-up price", 0, 100_000_000, 2000) },
    defaultSeats: int(body.defaultSeats, "Default student places", 0, 1_000_000, 100),
    graceSeats: int(body.graceSeats, "Grace places", 0, 100_000, 0),
    trialDays: int(body.trialDays, "Trial days", 0, 365, 30),
    features: { aiQuestions: features.aiQuestions !== false, aiMarking: features.aiMarking !== false, aiFeedback: features.aiFeedback !== false },
    aiLimits: { maxItemsPerJob: int(limits.maxItemsPerJob, "Questions per AI job", 1, 50, 10), dailyJobsPerUser: int(limits.dailyJobsPerUser, "AI jobs per teacher per day", 1, 1000, 20) },
    active: body.active !== false,
  };
}

platformRoutes.get("/platform/plans", ...platform, async (_req, res) => {
  const plans = await PlanModel.find().sort({ pricePerStudentPerYearCents: 1 }).lean();
  const counts = new Map((await SchoolModel.aggregate<{ _id: Types.ObjectId; n: number }>([{ $group: { _id: "$subscription.plan", n: { $sum: 1 } } }])).map((c) => [String(c._id), c.n]));
  res.json({ plans: plans.map((p) => ({ ...p, id: p._id.toString(), schools: counts.get(String(p._id)) ?? 0 })) });
});

platformRoutes.post("/platform/plans", ...platform, async (req, res) => {
  const me = currentUser(req);
  const code = text(req.body?.code, "Plan code", 30).toLowerCase();
  if (!/^[a-z0-9-]{2,30}$/.test(code)) throw new ApiError(400, "invalid_field", "Plan code: 2 to 30 lowercase letters, numbers or dashes");
  const plan = await PlanModel.create({ code, ...planFields(req.body ?? {}) });
  await audit(req, me, "platform.plan.create", `Plan created: ${plan.name}`);
  res.status(201).json({ id: plan._id.toString() });
});

platformRoutes.put("/platform/plans/:id", ...platform, async (req, res) => {
  const me = currentUser(req);
  const plan = await PlanModel.findById(objectId(req.params.id, "plan"));
  if (!plan) throw new ApiError(404, "plan_not_found", "Plan not found");
  plan.set(planFields(req.body ?? {}));
  await plan.save();
  // Schools keep the price they signed at; their monthly allowance follows the plan.
  for (const school of await SchoolModel.find({ "subscription.plan": plan._id }, { _id: 1 }).lean()) await refreshAllowance(school._id);
  await audit(req, me, "platform.plan.update", `Plan updated: ${plan.name}`);
  res.json({ ok: true });
});

// ------------------------------------------------------------- usage and settings

/** GET /api/platform/usage?period=YYYY-MM: AI usage and Claude cost by school, feature and model. */
platformRoutes.get("/platform/usage", ...platform, async (req, res) => {
  const period = typeof req.query.period === "string" && /^\d{4}-\d{2}$/.test(req.query.period) ? req.query.period : periodFor("Australia/Brisbane");
  const [rows, schools, settings] = await Promise.all([AiUsageMonthlyModel.find({ period }).lean(), SchoolModel.find({}, { name: 1 }).lean(), platformSettings()]);
  const names = new Map(schools.map((s) => [String(s._id), s.name]));
  const sum = <K extends string>(key: (r: (typeof rows)[number]) => K) => {
    const out = new Map<K, { calls: number; fallbacks: number; inputTokens: number; outputTokens: number; costMicros: number }>();
    for (const r of rows) {
      const k = key(r);
      const t = out.get(k) ?? { calls: 0, fallbacks: 0, inputTokens: 0, outputTokens: 0, costMicros: 0 };
      t.calls += r.calls;
      t.fallbacks += r.fallbacks;
      t.inputTokens += r.inputTokens;
      t.outputTokens += r.outputTokens;
      t.costMicros += r.costMicros;
      out.set(k, t);
    }
    return [...out.entries()].map(([k, t]) => ({ key: k, ...t, costUsd: Math.round(t.costMicros / 10_000) / 100, costAud: Math.round((t.costMicros / 1_000_000) * settings.usdToAud * 100) / 100 })).sort((a, b) => b.costMicros - a.costMicros);
  };
  const FEATURE_LABELS: Record<string, string> = { item_author: "Writing questions", item_validate: "Checking questions", mark_suggest: "Marking suggestions", feedback_draft: "Feedback drafts" };
  const total = rows.reduce((t, r) => t + r.costMicros, 0);
  res.json({
    period,
    usdToAud: settings.usdToAud,
    total: { calls: rows.reduce((t, r) => t + r.calls, 0), fallbacks: rows.reduce((t, r) => t + r.fallbacks, 0), costUsd: Math.round(total / 10_000) / 100, costAud: Math.round((total / 1_000_000) * settings.usdToAud * 100) / 100 },
    bySchool: sum((r) => (r.school ? String(r.school) : "kanavoogle")).map((r) => ({ ...r, name: r.key === "kanavoogle" ? "Kanavoogle (starter questions)" : names.get(r.key) ?? "Unknown school" })),
    byFeature: sum((r) => r.feature).map((r) => ({ ...r, name: FEATURE_LABELS[r.key] ?? r.key })),
    byModel: sum((r) => r.model).map((r) => ({ ...r, name: r.key })),
    credits: { note: "1 credit = US$0.01 of Claude usage at list price", totalCredits: Math.ceil(microsToCredits(total)) },
  });
});

platformRoutes.get("/platform/settings", ...platform, async (_req, res) => {
  const settings = await platformSettings();
  res.json({ usdToAud: settings.usdToAud, defaultPlan: settings.defaultPlan?.toString() ?? null });
});

platformRoutes.put("/platform/settings", ...platform, async (req, res) => {
  const me = currentUser(req);
  const settings = await platformSettings();
  const rate = Number(req.body?.usdToAud);
  if (!(rate >= 0.1 && rate <= 10)) throw new ApiError(400, "invalid_field", "Exchange rate must be between 0.1 and 10");
  settings.usdToAud = rate;
  if (req.body?.defaultPlan) settings.defaultPlan = objectId(String(req.body.defaultPlan), "plan");
  await settings.save();
  await audit(req, me, "platform.settings", `Settings changed (US$1 = A$${rate})`);
  res.json({ ok: true });
});

// ------------------------------------------------------------- blockchain

/** GET /api/platform/ledger?school=&wallet=: the network, recent blocks, and any school's wallets. */
platformRoutes.get("/platform/ledger", ...platform, async (req, res) => {
  const schools = await SchoolModel.find({}, { name: 1 }).sort({ name: 1 }).lean();
  const chosen = schools.find((s) => String(s._id) === req.query.school) ?? schools[0];
  if (!chosen) {
    res.json({ schools: [], school: null });
    return;
  }
  const data = await runInSchool(chosen._id, () => loadLedgerOverview(chosen._id, typeof req.query.wallet === "string" ? req.query.wallet : undefined));
  res.json({ schools: schools.map((s) => ({ id: s._id.toString(), name: s.name })), school: chosen._id.toString(), ...data, network: networkInfo(null) });
});

// ------------------------------------------------------------- starter questions

function starterFields(body: Record<string, unknown>) {
  const type: "multiple_choice" | "short_response" = body.type === "short_response" ? "short_response" : "multiple_choice";
  const skill = String(body.skill ?? "") as SkillKey;
  if (!SKILL_KEYS.includes(skill)) throw new ApiError(400, "invalid_skill", "Choose a skill");
  const options: { key: string; text: string }[] = (Array.isArray(body.options) ? body.options : [])
    .map((o: unknown) => String(typeof o === "object" && o ? (o as { text?: string }).text ?? "" : o).trim())
    .filter(Boolean)
    .map((t: string, i: number) => ({ key: "ABCDEF"[i], text: t }));
  return {
    subject: text(body.subject, "Subject", 80),
    skill,
    complexity: int(body.complexity, "Complexity", 1, 5),
    type,
    prompt: text(body.prompt, "Question", 5000),
    options: type === "multiple_choice" ? options : [],
    answer: {
      correctOption: type === "multiple_choice" ? String(body.correctOption ?? "").trim().toUpperCase() : undefined,
      modelAnswer: type === "short_response" ? String(body.modelAnswer ?? "").trim() : undefined,
      rubric: type === "short_response" ? String(body.rubric ?? "").trim() : undefined,
    },
    points: int(body.points, "Marks", 1, 10, type === "multiple_choice" ? 1 : 3),
    published: body.published !== false,
  };
}

function starterRow(item: Record<string, any>) {
  return {
    id: String(item._id),
    subject: item.subject,
    skill: item.skill,
    skillLabel: skillLabel(item.skill as SkillKey),
    complexity: item.complexity,
    type: item.type,
    prompt: item.prompt,
    options: (item.options ?? []).map((o: { key: string; text: string }) => ({ key: o.key, text: o.text })),
    correctOption: item.answer?.correctOption ?? "",
    modelAnswer: item.answer?.modelAnswer ?? "",
    rubric: item.answer?.rubric ?? "",
    points: item.points,
    published: item.published,
    version: item.version,
  };
}

platformRoutes.get("/platform/starter-items", ...platform, async (_req, res) => {
  const items = await StarterItemModel.find().select("+answer").sort({ subject: 1, skill: 1, complexity: 1 }).lean();
  const imports = new Map((await AssessmentItemModel.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { "origin.starterItem": { $exists: true } } }, { $group: { _id: "$origin.starterItem", n: { $sum: 1 } } }]).option({ platformWide: "how many schools imported each starter question" } as never)).map((r) => [String(r._id), r.n]));
  res.json({ items: items.map((i) => ({ ...starterRow(i), schools: imports.get(String(i._id)) ?? 0 })) });
});

platformRoutes.post("/platform/starter-items", ...platform, async (req, res) => {
  const me = currentUser(req);
  const item = await StarterItemModel.create({ ...starterFields(req.body ?? {}), createdBy: me._id });
  await audit(req, me, "platform.starter.create", `Starter question added (${skillLabel(item.skill as SkillKey)})`);
  res.status(201).json({ id: item._id.toString() });
});

platformRoutes.put("/platform/starter-items/:id", ...platform, async (req, res) => {
  const me = currentUser(req);
  const item = await StarterItemModel.findById(objectId(req.params.id, "question")).select("+answer");
  if (!item) throw new ApiError(404, "item_not_found", "Starter question not found");
  item.set({ ...starterFields(req.body ?? {}), version: (item.version ?? 1) + 1 });
  await item.save();
  await audit(req, me, "platform.starter.update", `Starter question updated (${skillLabel(item.skill as SkillKey)})`);
  res.json({ ok: true });
});
