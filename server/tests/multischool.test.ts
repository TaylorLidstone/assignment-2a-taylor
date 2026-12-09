// Multi-school tests: onboarding, keeping schools apart, Kanavoogle (platform
// admin) access, plans and AI allowances, seats, suspended schools, and the
// per-school audit chains. Runs the real API in this process.
//
//   pnpm test:schools
//
// WIPES THE DATABASE it points at, so it refuses to run without --wipe and
// never in production. Use a test installation (rebuild the sample afterwards
// with pnpm sample:school).
import "../scripts/load-env";
import { Types } from "mongoose";

process.env.SAMPLE_SCHOOL = "on"; // test accounts are sample accounts (no 2FA), except where 2FA is tested
process.env.LEDGER_SYNC = "off";
delete process.env.ANTHROPIC_API_KEY; // AI runs as the offline demo: no API calls, no cost
delete process.env.ANTHROPIC_AUTH_TOKEN;

const { connectToDatabase, disconnectFromDatabase } = await import("../db/connect");
const { AuditLogModel, SchoolInviteModel, SchoolModel, UserModel, chainFor, verifyAuditChain } = await import("../db/models");
const { ensureSetupCode, SAMPLE_PASSWORD } = await import("../api/signup");
const { recordUsage } = await import("../billing/metering");
const { creditsToMicros } = await import("../billing/prices");
const { ApiSession, startApi } = await import("./lib/driver");
const { wipeDatabase } = await import("./lib/db");

if (!process.argv.includes("--wipe") || process.env.NODE_ENV === "production") {
  console.error("This test wipes the database. Run it on a test installation with --wipe (pnpm test:schools).");
  process.exit(1);
}

let passed = 0;
let failed = 0;
function check(name: string, ok: unknown, detail?: unknown) {
  if (ok) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.log(`  ✗ ${name}`, detail === undefined ? "" : JSON.stringify(detail).slice(0, 500));
  }
}
const markSample = (email: string) => UserModel.updateOne({ email }, { $set: { sample: true, mustChangePassword: false } }).setOptions({ platformWide: "test" });

await connectToDatabase();
await wipeDatabase();
const api = await startApi();
type Session = InstanceType<typeof ApiSession>;

// ------------------------------------------------------------- fixtures

console.log("\nFirst-time setup and plans");
const kanavoogle = new ApiSession(api);
let r = await kanavoogle.raw("POST", "/signup/setup", { setupCode: await ensureSetupCode(), firstName: "Kay", lastName: "Admin", email: "kay@kanavoogle.test", password: "Kanavoogle-Pass-2026" });
check("setup code creates the first Kanavoogle admin", r.status === 201 && r.json.user.role === "platform_admin" && r.json.user.schoolId === null, r);
r = await kanavoogle.raw("GET", "/auth/me");
check("a real (non-sample) Kanavoogle admin must set up 2FA first", r.json.user.setupRequired === true && r.json.user.twoFactorRequired === true, r.json);
r = await kanavoogle.raw("GET", "/platform/schools");
check("…and can't use the platform until then", r.status === 403 && r.json.error === "setup_required", r);
r = await new ApiSession(api).raw("POST", "/signup/setup", { setupCode: "AAAA-BBBB-CCCC", firstName: "E", lastName: "V", email: "e@v.test", password: "long-enough-pass" });
check("setup can't run twice", r.status === 409, r);
await markSample("kay@kanavoogle.test");
await kanavoogle.signIn("kay@kanavoogle.test", "Kanavoogle-Pass-2026");

const planBody = (code: string, name: string, cents: number, monthly: number, perSeat: number, aiMarking = true) => ({
  code, name, pricePerStudentPerYearCents: cents, includedMonthlyCredits: monthly, includedCreditsPerSeat: perSeat, defaultSeats: 20, trialDays: 30,
  features: { aiQuestions: true, aiMarking, aiFeedback: true }, aiLimits: { maxItemsPerJob: 10, dailyJobsPerUser: 20 },
});
r = await kanavoogle.raw("POST", "/platform/plans", planBody("standard", "Standard", 1500, 2000, 10));
check("Kanavoogle creates a plan", r.status === 201, r);
await kanavoogle.call("POST", "/platform/plans", planBody("starter", "Starter", 900, 500, 2, false));
const { execSync } = await import("node:child_process");
execSync("pnpm -s db:starter-items", { stdio: "ignore" });

type Fixture = {
  id: string;
  name: string;
  admin: Session;
  teacher: Session;
  students: Session[];
  teacherId: string;
  studentIds: string[];
  walletIds: string[];
  classId: string;
  classCode: string;
  staffCode: string;
  templateId: string;
  attemptId: string;
  itemId: string;
};

async function makeSchool(tag: "Alpha" | "Bravo", prefix: string, plan: string, seats: number): Promise<Fixture> {
  const name = `Canary${tag} School`;
  const created = await kanavoogle.call("POST", "/platform/schools", { name, walletPrefix: prefix, plan, seats, trial: false, admin: { firstName: `${tag}`, lastName: "Admin", email: `admin@${tag.toLowerCase()}.test` } });
  const token = String(created.setupUrl).split("/#/setup/")[1];
  const admin = new ApiSession(api);
  await admin.call("POST", `/signup/invite/${token}`, { password: SAMPLE_PASSWORD });
  await markSample(`admin@${tag.toLowerCase()}.test`);
  await admin.signIn(`admin@${tag.toLowerCase()}.test`, SAMPLE_PASSWORD);
  await admin.call("PUT", "/admin/school", { name, shortName: tag, academicYear: 2026, term: 4, timezone: "Australia/Brisbane", aiMarkingEnabled: true });
  const staffCode = (await admin.call("POST", "/admin/school/staff-code", { enabled: true })).staffCode;
  const teacher = new ApiSession(api);
  await teacher.call("POST", "/signup", { code: staffCode, firstName: `${tag}`, lastName: "Teacher", email: `teacher@${tag.toLowerCase()}.test`, password: SAMPLE_PASSWORD });
  await markSample(`teacher@${tag.toLowerCase()}.test`);
  const teacherId = (await teacher.signIn(`teacher@${tag.toLowerCase()}.test`, SAMPLE_PASSWORD)).user.id;
  const classId = (await admin.call("POST", "/admin/classes", { name: "10 Thinking A", subject: "General Capabilities", yearLevel: 10, teacherIds: [teacherId], studentIds: [] })).id;
  const classCode = (await teacher.call("POST", `/classes/${classId}/join-code`, { enabled: true })).joinCode;
  const students: Session[] = [];
  const studentIds: string[] = [];
  const walletIds: string[] = [];
  for (const n of [1, 2]) {
    const s = new ApiSession(api);
    await s.call("POST", "/signup", { code: classCode, firstName: `${tag}${n}`, lastName: "Student", email: `s${n}@${tag.toLowerCase()}.test`, password: SAMPLE_PASSWORD, yearLevel: 10 });
    await markSample(`s${n}@${tag.toLowerCase()}.test`);
    const me = await s.signIn(`s${n}@${tag.toLowerCase()}.test`, SAMPLE_PASSWORD);
    students.push(s);
    studentIds.push(me.user.id);
    walletIds.push(me.user.walletId);
  }
  await admin.call("POST", "/starter-items/import", {});
  for (const item of (await teacher.call("GET", "/items?status=pending_review")).items) await teacher.call("POST", `/items/${item.id}/review`, { decision: "approve", comments: "ok" });
  const items = (await teacher.call("GET", "/items?status=approved")).items;
  const templateId = (await teacher.call("POST", "/templates", {
    title: `${tag} Check`, subject: "General Capabilities", yearLevels: { min: 9, max: 11 }, skills: ["analytical-thinking", "research"], difficulty: "intermediate", durationMinutes: 20,
    blueprint: [{ skill: "analytical-thinking", complexity: 1, count: 1 }, { skill: "research", complexity: 3, count: 1 }],
  })).id;
  await teacher.call("POST", `/templates/${templateId}/status`, { status: "published" });
  await teacher.call("PUT", `/templates/${templateId}/assignments/${classId}`, {});
  const { attemptId } = await students[0].call("POST", `/me/assessments/${templateId}/start`);
  const paper = await students[0].call("GET", `/me/attempts/${attemptId}`);
  for (const q of paper.questions) await students[0].call("PUT", `/me/attempts/${attemptId}/responses`, { itemId: q.itemId, answer: q.type === "multiple_choice" ? q.options[0].key : `A written answer from ${tag}.` });
  await students[0].call("POST", `/me/attempts/${attemptId}/submit`);
  return { id: created.id, name, admin, teacher, students, teacherId, studentIds, walletIds, classId, classCode, staffCode, templateId, attemptId, itemId: items[0].id };
}

console.log("\nOnboarding two schools");
const A = await makeSchool("Alpha", "ALP", "standard", 20);
const B = await makeSchool("Bravo", "BRV", "starter", 2);
check("both schools set up through invites, codes and the API", A.walletIds.every((w) => w.startsWith("ALP-")) && B.walletIds.every((w) => w.startsWith("BRV-")), { a: A.walletIds, b: B.walletIds });
const schoolA = await SchoolModel.findById(A.id);
check("saving school details finishes setup (status active)", schoolA?.status === "active" && schoolA.setupCompletedAt, schoolA?.status);
check("staff codes are stored hashed for lookup", Boolean((await SchoolModel.findById(A.id).select("+staffCodeHash"))?.staffCodeHash));
const teacherA = await UserModel.findOne({ email: "teacher@alpha.test" }).setOptions({ platformWide: "test" });
check("a staff code lands the teacher in its own school", String(teacherA?.school) === A.id);
r = await kanavoogle.raw("POST", "/platform/schools", { name: "Dup", walletPrefix: "ALP", plan: "standard", admin: { firstName: "D", lastName: "U", email: "dup@dup.test" } });
check("wallet prefixes are unique across schools", r.status === 409 && r.json.error === "prefix_taken", r);
r = await kanavoogle.raw("POST", "/platform/schools", { name: "Dup", walletPrefix: "DUP", plan: "standard", admin: { firstName: "D", lastName: "U", email: "teacher@alpha.test" } });
check("a school admin's email must be free", r.status === 409, r);

console.log("\nSetup links");
r = await kanavoogle.raw("POST", `/platform/schools/${A.id}/invites`, { firstName: "Second", lastName: "Admin", email: "admin2@alpha.test" });
check("Kanavoogle makes another setup link", r.status === 201 && String(r.json.setupUrl).includes("/#/setup/"), r);
const token2 = String(r.json.setupUrl).split("/#/setup/")[1];
r = await new ApiSession(api).raw("GET", `/signup/invite/${token2}`);
check("the link shows the school and email", r.status === 200 && r.json.school === A.name && r.json.email === "admin2@alpha.test", r.json);
const admin2 = new ApiSession(api);
r = await admin2.raw("POST", `/signup/invite/${token2}`, { password: "Second-Admin-Pass-2026" });
check("accepting it creates a school admin in that school", r.status === 201 && r.json.user.role === "school_admin" && r.json.user.schoolId === A.id && r.json.user.setupRequired === true, r.json);
r = await new ApiSession(api).raw("POST", `/signup/invite/${token2}`, { password: "Another-Pass-2026" });
check("a setup link works only once", r.status === 404, r);
r = await kanavoogle.raw("POST", `/platform/schools/${A.id}/invites`, { firstName: "Third", lastName: "Admin", email: "admin3@alpha.test" });
const token3 = String(r.json.setupUrl).split("/#/setup/")[1];
await SchoolInviteModel.updateOne({ email: "admin3@alpha.test" }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
r = await new ApiSession(api).raw("POST", `/signup/invite/${token3}`, { password: "Third-Admin-Pass-2026" });
check("an expired setup link is refused", r.status === 404, r);
const inviteRows = (await kanavoogle.call("GET", `/platform/schools/${A.id}`)).invites;
check("school detail lists pending setup links", Array.isArray(inviteRows), inviteRows);

// ------------------------------------------------------------- isolation

console.log("\nSchools can't see or change each other's data");
const expect404 = async (label: string, s: Session, method: string, path: string, body?: unknown) => {
  const reply = await s.raw(method, path, body);
  check(`${label} → 404`, reply.status === 404, { status: reply.status, body: reply.json });
};
await expect404("B teacher edits A's question", B.teacher, "PUT", `/items/${A.itemId}`, { prompt: "x" });
await expect404("B teacher reviews A's question", B.teacher, "POST", `/items/${A.itemId}/review`, { decision: "reject" });
await expect404("B teacher retires A's question", B.teacher, "POST", `/items/${A.itemId}/retire`);
await expect404("B teacher opens A's template", B.teacher, "GET", `/templates/${A.templateId}`);
await expect404("B admin duplicates A's template", B.admin, "POST", `/templates/${A.templateId}/duplicate`);
await expect404("B teacher assigns A's template", B.teacher, "PUT", `/templates/${A.templateId}/assignments/${B.classId}`, {});
await expect404("B teacher opens A's paper for marking", B.teacher, "GET", `/marking/${A.attemptId}`);
await expect404("B admin marks A's paper", B.admin, "POST", `/marking/${A.attemptId}`, { marks: {} });
await expect404("B admin views A's student profile", B.admin, "GET", `/students/${A.walletIds[0]}/profile`);
await expect404("B admin edits A's user", B.admin, "PATCH", `/admin/users/${A.studentIds[0]}`, { firstName: "Hacked" });
await expect404("B admin resets A's password", B.admin, "POST", `/admin/users/${A.teacherId}/reset-password`);
await expect404("B admin unlocks A's user", B.admin, "POST", `/admin/users/${A.teacherId}/unlock`);
await expect404("B admin edits A's class", B.admin, "PUT", `/admin/classes/${A.classId}`, { name: "x", subject: "y", teacherIds: [A.teacherId] });
await expect404("B teacher changes A's class code", B.teacher, "POST", `/classes/${A.classId}/join-code`, { enabled: false });
await expect404("B teacher asks the AI to fill A's template", B.teacher, "POST", `/ai/templates/${A.templateId}/fill`);
r = await B.admin.raw("POST", "/admin/classes", { name: "Sneaky", subject: "S", teacherIds: [A.teacherId], studentIds: [] });
check("B admin can't put A's teacher in a class → 400", r.status === 400, r);
r = await B.students[0].raw("POST", "/me/classes/join", { code: A.classCode });
check("B student can't join A's class with its code → 404", r.status === 404, r);
r = await B.teacher.raw("GET", "/items", undefined, { "X-School-Id": A.id });
check("a school user claiming another school is refused → 403", r.status === 403 && r.json.error === "wrong_school", r);

const crawl = ["/admin/overview", "/admin/school", "/admin/users", "/admin/classes", "/admin/wallet-events", "/items", "/templates", "/marking", "/classes/current/results", "/audit-logs", "/ai/jobs", "/ledger/overview", "/starter-items", "/auth/me"];
let leaks: string[] = [];
for (const path of crawl) {
  for (const [who, s] of [["admin", B.admin], ["teacher", B.teacher]] as const) {
    const reply = await s.raw("GET", path);
    const textOut = JSON.stringify(reply.json ?? "");
    if (/CanaryAlpha|Alpha Teacher|Alpha1|Alpha2|ALP-/.test(textOut)) leaks.push(`${who} ${path}`);
  }
}
check(`no school A data in ${crawl.length} school B screens (admin and teacher)`, leaks.length === 0, leaks);
leaks = [];
for (const path of ["/me/dashboard", "/me/wallet", "/me/assessments", "/me/consents", "/audit-logs", "/auth/me"]) {
  const reply = await B.students[0].raw("GET", path);
  if (/CanaryAlpha|Alpha Teacher|Alpha1|ALP-/.test(JSON.stringify(reply.json ?? ""))) leaks.push(path);
}
check("no school A data in school B's student screens", leaks.length === 0, leaks);
const usersB = (await B.admin.call("GET", "/admin/users")).users;
check("B's user list has only B's people", usersB.length === 4 && usersB.every((u: { email: string }) => u.email.endsWith("@bravo.test")), usersB.map((u: { email: string }) => u.email));

// ------------------------------------------------------------- Kanavoogle

console.log("\nKanavoogle (platform admin) access");
r = await A.admin.raw("GET", "/platform/schools");
check("school admins can't open Kanavoogle screens → 403", r.status === 403, r);
r = await kanavoogle.raw("GET", "/admin/users");
check("Kanavoogle must open a school first → 400", r.status === 400 && r.json.error === "school_required", r);
const schools = (await kanavoogle.call("GET", "/platform/schools")).schools;
check("Kanavoogle sees every school", schools.length === 2 && schools.some((s: { name: string }) => s.name === A.name), schools.map((s: { name: string }) => s.name));
r = await kanavoogle.raw("POST", "/platform/act-as", { schoolId: A.id });
check("opening a school needs a reason → 400", r.status === 400, r);
r = await kanavoogle.raw("POST", "/platform/act-as", { schoolId: A.id, reason: "Support ticket 42" });
check("Kanavoogle opens school A as its admin", r.status === 200 && r.json.acting === true, r);
kanavoogle.schoolId = A.id;
const actingUsers = (await kanavoogle.call("GET", "/admin/users")).users;
check("…and sees A's users (only A's)", actingUsers.length >= 5 && actingUsers.every((u: { email: string }) => u.email.endsWith("@alpha.test")), actingUsers.length);
r = await kanavoogle.raw("GET", "/admin/users", undefined, { "X-School-Id": B.id });
check("a stale tab naming another school → 409", r.status === 409 && r.json.error === "school_context_changed", r);
await kanavoogle.call("POST", "/admin/classes", { name: "Made by Kanavoogle", subject: "Support", teacherIds: [A.teacherId], studentIds: [] });
const logA = (await A.admin.call("GET", "/audit-logs")).logs;
check("A's log shows Kanavoogle's visit and what it did", logA.some((l: { role: string; action: string }) => l.role === "Kanavoogle support" && l.action === "Class Created") && logA.some((l: { action: string }) => l.action === "Kanavoogle Opened School"), logA.slice(0, 5));
r = await kanavoogle.raw("DELETE", "/platform/act-as");
kanavoogle.schoolId = null;
r = await kanavoogle.raw("GET", "/admin/users");
check("after closing the school, school screens need a school again → 400", r.status === 400, r);
const platformLog = (await kanavoogle.call("GET", "/audit-logs")).logs;
check("Kanavoogle's own log records opening and closing", platformLog.some((l: { action: string }) => l.action === "Kanavoogle Opened School") && platformLog.some((l: { action: string }) => l.action === "Kanavoogle Closed School"), platformLog.slice(0, 4));
check("Kanavoogle's log doesn't show schools' own events", !platformLog.some((l: { action: string }) => l.action === "Class Created"));

// ------------------------------------------------------------- plans and AI allowance

console.log("\nPlans, AI allowance and seats");
let plan = (await A.admin.call("GET", "/admin/school")).plan;
check("A's monthly allowance = plan credits + per-seat credits", plan.ai.allowanceCredits === 2000 + 10 * 20 && plan.plan.code === "standard", plan.ai);
r = await B.teacher.raw("POST", `/marking/${B.attemptId}/ai-suggest`);
check("AI marking isn't in B's plan → 403 feature_not_in_plan", r.status === 403 && r.json.error === "feature_not_in_plan", r);
r = await A.teacher.raw("POST", `/marking/${A.attemptId}/ai-suggest`);
check("AI marking works on A's plan (offline demo)", r.status === 200 && Array.isArray(r.json.suggestions), r);

await recordUsage(
  { schoolId: new Types.ObjectId(A.id), timezone: "Australia/Brisbane", feature: "mark_suggest", sample: true },
  { model: "claude-sonnet-5-5" },
  { model: "claude-sonnet-5-5", stop_reason: "end_turn", usage: { input_tokens: 100_000, output_tokens: 20_000, cache_read_input_tokens: 0 } },
);
// Sonnet 5.5: 100k in × $2 + 20k out × $10 = $0.20 + $0.20 = $0.40 = 40 credits
plan = (await A.admin.call("GET", "/admin/school")).plan;
check("a metered Claude call is charged to the school (40 credits)", plan.ai.usedCredits === 40, plan.ai);
const usage = await kanavoogle.call("GET", "/platform/usage");
check("Kanavoogle's usage screen shows the cost by school, feature and model", usage.total.costUsd === 0.4 && usage.byFeature[0].key === "mark_suggest" && usage.byModel[0].key === "claude-sonnet-5-5", usage.total);

const full = await SchoolModel.findById(A.id);
await SchoolModel.updateOne({ _id: A.id }, { $set: { "ai.usedMicros": full!.ai!.allowanceMicros } });
r = await A.teacher.raw("POST", "/ai/item-jobs", { subject: "General Capabilities", skills: ["creativity"], complexities: [2], count: 1 });
check("a used-up allowance pauses AI → 402 ai_allowance_exhausted", r.status === 402 && r.json.error === "ai_allowance_exhausted" && /resets on/.test(r.json.message), r);
const status = await A.teacher.call("GET", "/ai/status");
check("AI status tells the buttons the allowance is used up", status.allowance.state === "exhausted", status.allowance);
r = await kanavoogle.raw("POST", `/platform/schools/${A.id}/top-ups`, { credits: 500, priceCents: 1000, invoiceRef: "INV-1" });
check("Kanavoogle adds a top-up", r.status === 201, r);
plan = (await A.admin.call("GET", "/admin/school")).plan;
check("…which A sees as top-up credits", plan.ai.topUpCredits === 500 && plan.ai.availableCredits === 500, plan.ai);
r = await A.teacher.raw("POST", "/ai/item-jobs", { subject: "General Capabilities", skills: ["creativity"], complexities: [2], count: 1 });
check("…and AI works again", r.status === 202, r);
await recordUsage(
  { schoolId: new Types.ObjectId(A.id), timezone: "Australia/Brisbane", feature: "item_author" },
  { model: "claude-opus-5-5" },
  { model: "claude-opus-5-5", stop_reason: "end_turn", usage: { input_tokens: 0, output_tokens: 10_000, cache_read_input_tokens: 0 } },
);
plan = (await A.admin.call("GET", "/admin/school")).plan;
check("once the allowance is used, cost comes out of the top-up ($0.20 → 20 credits)", plan.ai.topUpCredits === 480, plan.ai);

r = await new ApiSession(api).raw("POST", "/signup", { code: B.classCode, firstName: "Extra", lastName: "Student", email: "extra@bravo.test", password: SAMPLE_PASSWORD });
check("B's 2 student places are full → 409 seat_limit_reached", r.status === 409 && r.json.error === "seat_limit_reached", r);
r = await B.admin.raw("POST", "/admin/users", { firstName: "Extra", lastName: "Student", email: "extra2@bravo.test", role: "student" });
check("…for admin-created students too", r.status === 409, r);
await kanavoogle.call("PUT", `/platform/schools/${B.id}`, { seatsLicensed: 3 });
r = await new ApiSession(api).raw("POST", "/signup", { code: B.classCode, firstName: "Extra", lastName: "Student", email: "extra@bravo.test", password: SAMPLE_PASSWORD });
check("more places from Kanavoogle let them join", r.status === 201, r);
r = await B.admin.raw("POST", "/admin/users", { firstName: "Kay", lastName: "Sneaky", email: "sneaky@bravo.test", role: "platform_admin" });
check("a school admin can't create Kanavoogle staff → 400", r.status === 400, r);

// ------------------------------------------------------------- suspended and closed schools

console.log("\nSuspended and closed schools");
const linkA = await A.students[0].call("POST", "/me/verification-links", { label: "Job", skills: ["research"], expiresInDays: 30 });
await kanavoogle.call("PUT", `/platform/schools/${A.id}`, { status: "suspended" });
r = await A.admin.raw("GET", "/admin/users");
check("suspending a school signs its people out", r.status === 401, r);
await A.admin.signIn("admin@alpha.test", SAMPLE_PASSWORD);
r = await A.admin.raw("GET", "/admin/users");
check("a suspended school can still read", r.status === 200, r);
r = await A.admin.raw("POST", "/admin/classes", { name: "x", subject: "y", teacherIds: [A.teacherId] });
check("…but not change anything → 403 school_suspended", r.status === 403 && r.json.error === "school_suspended", r);
r = await new ApiSession(api).raw("GET", `/verify/${linkA.code}`);
check("public verification still works for a suspended school", r.status === 200 && r.json.credential.school === A.name, r.json?.credential);
r = await new ApiSession(api).raw("POST", "/signup/lookup", { code: A.classCode });
check("sign-ups pause for a suspended school", r.status === 403, r);
await kanavoogle.call("PUT", `/platform/schools/${A.id}`, { status: "active" });
await kanavoogle.call("PUT", `/platform/schools/${B.id}`, { status: "closed" });
r = await new ApiSession(api).raw("POST", "/auth/login", { email: "teacher@bravo.test", password: SAMPLE_PASSWORD });
check("people at a closed school can't sign in", r.status === 403 && r.json.error === "school_closed", r);
await kanavoogle.call("PUT", `/platform/schools/${B.id}`, { status: "active" });

// ------------------------------------------------------------- audit chains

console.log("\nPer-school audit chains");
const chainA = await verifyAuditChain(chainFor(A.id), { full: true });
const chainB = await verifyAuditChain(chainFor(B.id), { full: true });
const chainP = await verifyAuditChain(chainFor(null), { full: true });
check("each school's chain and Kanavoogle's chain verify", chainA.ok && chainB.ok && chainP.ok && chainA.checked > 10, { chainA, chainB, chainP });
const quick = await verifyAuditChain(chainFor(A.id));
check("a normal check starts from the checkpoint", quick.ok && quick.checked === chainA.checked, quick);
const victim = await AuditLogModel.findOne({ chain: chainFor(A.id) }).sort({ seq: 1 }).lean();
await AuditLogModel.collection.updateOne({ _id: victim!._id }, { $set: { "details.label": "tampered" } });
const tampered = await verifyAuditChain(chainFor(A.id), { full: true });
check("editing an old entry is detected by the full check", !tampered.ok && tampered.brokenAt === victim!.seq, tampered);
await AuditLogModel.collection.updateOne({ _id: victim!._id }, { $set: { "details.label": victim!.details.label } });
await verifyAuditChain(chainFor(B.id), { full: true });
const last = await AuditLogModel.findOne({ chain: chainFor(B.id) }).sort({ seq: -1 }).lean();
await AuditLogModel.collection.deleteOne({ _id: last!._id });
const truncated = await verifyAuditChain(chainFor(B.id));
check("removing the newest entries is detected against the checkpoint", !truncated.ok && /removed from the end/.test(truncated.ok ? "" : truncated.reason), truncated);

await api.close();
await disconnectFromDatabase();
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
void creditsToMicros;
