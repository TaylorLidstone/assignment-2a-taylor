// Builds the SAMPLE PLATFORM on an empty installation: a Kanavoogle admin,
// three plans, the starter question set, and two sample schools, each set up
// the way a real school is (invited by Kanavoogle, set up by its own school
// admin, teachers and students signing up with codes):
//
//   - Riverside High School (Sample): a class with a few weeks of results,
//     coins on the blockchain, AI-drafted questions waiting for review, and
//     one assessment left for you to sit live.
//   - Bayview College (Sample): a smaller school, to show that schools only
//     ever see their own data (it even has a class with the same name).
//
// Every account uses the password "password123" and no 2FA.
//
//   pnpm sample:school
//
// Sample accounts only work while sample mode is on (the default in
// development; set SAMPLE_SCHOOL=on to use them on a server). The only
// shortcuts: past assessments are dated over the last few weeks so the trend
// charts have history, and some AI usage is recorded (marked as sample) so
// Kanavoogle's usage and revenue screens have numbers to show.
//
// It refuses to run on a database that already has accounts.
import "./load-env";
import { parseArgs } from "node:util";
import type { Types } from "mongoose";

process.env.LEDGER_SYNC = "off"; // we sync once at the end, after dating the history
process.env.SAMPLE_SCHOOL = "on"; // sample accounts skip 2FA

const { connectToDatabase, disconnectFromDatabase } = await import("../db/connect");
const { AssessmentAttemptModel, SchoolModel, UserModel } = await import("../db/models");
const { ensureSetupCode, SAMPLE_PASSWORD } = await import("../api/signup");
const { syncWalletEventsToLedger, closeLedgerConnections, describeLedgerError } = await import("../ledger");
const { recordUsage } = await import("../billing/metering");
const { periodFor, rollPeriod } = await import("../billing/allowance");
const { ApiSession, startApi } = await import("../tests/lib/driver");

const { values } = parseArgs({
  options: {
    url: { type: "string", default: process.env.SAMPLE_URL ?? "http://localhost:8443" },
    "i-understand": { type: "boolean", default: false },
  },
});

let seed = 20261108;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const step = (text: string) => console.log(`  • ${text}`);
/** Marks a just-created account as a sample account (simple password, no 2FA). */
const markSample = (email: string) =>
  UserModel.updateOne({ email }, { $set: { sample: true, mustChangePassword: false } }).setOptions({ platformWide: "sample accounts" });

type Student = { first: string; last: string; base: number; growth: number };
type Template = { title: string; weeksAgo: number | null; skills: readonly string[]; rows: readonly (readonly [string, number, number])[] };

const RIVERSIDE_STUDENTS: Student[] = [
  { first: "Mia", last: "Chen", base: 0.62, growth: 0.08 }, // the student you sign in as
  { first: "Liam", last: "Walker", base: 0.85, growth: 0.02 },
  { first: "Ava", last: "Patel", base: 0.92, growth: 0.0 },
  { first: "Noah", last: "Nguyen", base: 0.45, growth: 0.1 }, // hasn't given consent
  { first: "Isla", last: "Thompson", base: 0.7, growth: 0.04 },
  { first: "Ethan", last: "Okafor", base: 0.55, growth: -0.05 },
  { first: "Zoe", last: "Martin", base: 0.78, growth: 0.05 },
  { first: "Lucas", last: "Brown", base: 0.35, growth: 0.06 },
  { first: "Grace", last: "Kim", base: 0.88, growth: 0.03 },
  { first: "Oliver", last: "Singh", base: 0.6, growth: 0.02 },
  { first: "Ruby", last: "Taylor", base: 0.5, growth: 0.07 },
];

const BAYVIEW_STUDENTS: Student[] = [
  { first: "Ella", last: "Jones", base: 0.7, growth: 0.05 }, // student@bayview.sample.school
  { first: "Jack", last: "Wilson", base: 0.58, growth: 0.04 },
  { first: "Sofia", last: "Rossi", base: 0.81, growth: 0.02 },
  { first: "Henry", last: "Lee", base: 0.47, growth: 0.06 },
];

const ALL_SKILLS = ["analytical-thinking", "research", "critical-thinking", "creativity", "decision-making", "collaboration", "adaptability"] as const;

const RIVERSIDE_TEMPLATES: Template[] = [
  { title: "Evidence and Sources", weeksAgo: 5, skills: ["analytical-thinking", "research", "critical-thinking"], rows: [["analytical-thinking", 1, 1], ["analytical-thinking", 2, 1], ["research", 1, 1], ["research", 2, 1], ["critical-thinking", 1, 1], ["critical-thinking", 2, 1]] },
  { title: "Ideas and Decisions", weeksAgo: 3, skills: ["creativity", "decision-making", "critical-thinking"], rows: [["creativity", 1, 1], ["creativity", 2, 1], ["creativity", 3, 1], ["decision-making", 1, 1], ["decision-making", 2, 1], ["critical-thinking", 3, 1]] },
  { title: "Working Together", weeksAgo: 1, skills: ["collaboration", "adaptability", "analytical-thinking"], rows: [["collaboration", 1, 1], ["collaboration", 2, 1], ["adaptability", 1, 1], ["adaptability", 2, 1], ["analytical-thinking", 3, 1]] },
  { title: "Term Check-in: All Seven Skills", weeksAgo: null, skills: ALL_SKILLS, rows: [["analytical-thinking", 3, 1], ["research", 3, 1], ["critical-thinking", 3, 1], ["creativity", 3, 1], ["decision-making", 3, 1], ["collaboration", 3, 1], ["adaptability", 3, 1], ["research", 2, 1]] },
];

const BAYVIEW_TEMPLATES: Template[] = [
  { title: "Thinking Skills Baseline", weeksAgo: 2, skills: ["analytical-thinking", "critical-thinking", "collaboration"], rows: [["analytical-thinking", 1, 1], ["analytical-thinking", 2, 1], ["critical-thinking", 1, 1], ["critical-thinking", 2, 1], ["collaboration", 1, 1], ["collaboration", 3, 1]] },
];

const FEEDBACK = [
  "Clear reasoning. Next time, back up each point with evidence.",
  "Good ideas. Explain how you reached your answer, not just the answer.",
  "Strong work. Try a counter-argument before you decide.",
  "You're improving. Slow down and re-read each question.",
];

const PLANS = [
  { code: "starter", name: "Starter", description: "For small schools getting started.", pricePerStudentPerYearCents: 900, includedMonthlyCredits: 500, includedCreditsPerSeat: 2, topUpPack: { credits: 1000, priceCents: 2000 }, defaultSeats: 50, graceSeats: 2, trialDays: 30, features: { aiQuestions: true, aiMarking: false, aiFeedback: true }, aiLimits: { maxItemsPerJob: 5, dailyJobsPerUser: 5 } },
  { code: "standard", name: "Standard", description: "Most schools: AI question writing and marking help.", pricePerStudentPerYearCents: 1500, includedMonthlyCredits: 2000, includedCreditsPerSeat: 10, topUpPack: { credits: 2000, priceCents: 3500 }, defaultSeats: 200, graceSeats: 5, trialDays: 30, features: { aiQuestions: true, aiMarking: true, aiFeedback: true }, aiLimits: { maxItemsPerJob: 10, dailyJobsPerUser: 20 } },
  { code: "premium", name: "Premium", description: "Large schools and heavy AI use.", pricePerStudentPerYearCents: 2500, includedMonthlyCredits: 6000, includedCreditsPerSeat: 25, topUpPack: { credits: 5000, priceCents: 8000 }, defaultSeats: 800, graceSeats: 20, trialDays: 30, features: { aiQuestions: true, aiMarking: true, aiFeedback: true }, aiLimits: { maxItemsPerJob: 20, dailyJobsPerUser: 50 } },
];

type SchoolSpec = {
  name: string;
  shortName: string;
  prefix: string;
  plan: string;
  seats: number;
  admin: { firstName: string; lastName: string; email: string };
  teacher: { firstName: string; lastName: string; email: string };
  className: string;
  students: Student[];
  studentEmail: (s: Student, index: number) => string;
  templates: Template[];
  aiMarking: boolean;
};

type Api = Awaited<ReturnType<typeof startApi>>;

async function buildSchool(api: Api, kanavoogle: InstanceType<typeof ApiSession>, spec: SchoolSpec) {
  // Kanavoogle adds the school and gets a setup link for its admin.
  const created = await kanavoogle.call("POST", "/platform/schools", { name: spec.name, shortName: spec.shortName, walletPrefix: spec.prefix, plan: spec.plan, seats: spec.seats, trial: false, admin: spec.admin });
  const token = String(created.setupUrl).split("/#/setup/")[1];

  // The school admin opens the link, chooses a password and sets the school up.
  const admin = new ApiSession(api);
  await admin.call("POST", `/signup/invite/${token}`, { password: SAMPLE_PASSWORD });
  await markSample(spec.admin.email);
  await admin.signIn(spec.admin.email, SAMPLE_PASSWORD);
  await admin.call("PUT", "/admin/school", { name: spec.name, shortName: spec.shortName, academicYear: new Date().getFullYear(), term: 4, timezone: "Australia/Brisbane", aiMarkingEnabled: spec.aiMarking });
  const staffCode = (await admin.call("POST", "/admin/school/staff-code", { enabled: true })).staffCode as string;

  // A teacher signs up with the staff code.
  const teacher = new ApiSession(api);
  await teacher.call("POST", "/signup", { code: staffCode, ...spec.teacher, password: SAMPLE_PASSWORD });
  await markSample(spec.teacher.email);
  const teacherId = (await teacher.signIn(spec.teacher.email, SAMPLE_PASSWORD)).user.id as string;

  // A class, its code, and students signing up with it.
  const classId = (await admin.call("POST", "/admin/classes", { name: spec.className, subject: "General Capabilities", yearLevel: 10, term: 4, teacherIds: [teacherId], studentIds: [] })).id as string;
  const classCode = (await teacher.call("POST", `/classes/${classId}/join-code`, { enabled: true })).joinCode as string;
  const students: (Student & { email: string; session: InstanceType<typeof ApiSession> })[] = [];
  for (const [i, s] of spec.students.entries()) {
    const email = spec.studentEmail(s, i);
    const session = new ApiSession(api);
    await session.call("POST", "/signup", { code: classCode, firstName: s.first, lastName: s.last, email, password: SAMPLE_PASSWORD, yearLevel: 10 });
    await markSample(email);
    await session.signIn(email, SAMPLE_PASSWORD);
    students.push({ ...s, email, session });
  }

  // The school imports Kanavoogle's starter questions; the teacher approves them.
  const imported = await admin.call("POST", "/starter-items/import", {});
  for (const item of (await teacher.call("GET", "/items?status=pending_review")).items) {
    await teacher.call("POST", `/items/${item.id}/review`, { decision: "approve", comments: "Checked for accuracy and level." });
  }
  const answerKey = new Map<string, string>((await teacher.call("GET", "/items?status=approved")).items.map((i: any) => [i.id, i.answer.correctOption]));

  // Assessments: past ones (sat, marked, released, then dated back), and any current one.
  const now = Date.now();
  const lines: string[] = [];
  for (const [t, tpl] of spec.templates.entries()) {
    const templateId = (await teacher.call("POST", "/templates", {
      title: tpl.title,
      description: "Skills check-in through General Capabilities tasks.",
      subject: "General Capabilities",
      yearLevels: { min: 9, max: 11 },
      skills: tpl.skills,
      difficulty: "intermediate",
      durationMinutes: 30,
      blueprint: tpl.rows.map(([skill, complexity, count]) => ({ skill, complexity, count })),
    })).id as string;
    await teacher.call("POST", `/templates/${templateId}/status`, { status: "published" });
    const due = new Date(now + (tpl.weeksAgo === null ? 7 : -tpl.weeksAgo * 7 + 2) * 86_400_000).toISOString().slice(0, 10);
    await teacher.call("PUT", `/templates/${templateId}/assignments/${classId}`, { dueAt: due });
    const live = tpl.weeksAgo === null;
    for (const [i, s] of students.entries()) {
      if (live && i === 0) continue; // the first student sits this one live (you)
      const ability = Math.min(0.97, Math.max(0.15, s.base + s.growth * t));
      const { attemptId } = await s.session.call("POST", `/me/assessments/${templateId}/start`);
      const paper = await s.session.call("GET", `/me/attempts/${attemptId}`);
      for (const q of paper.questions) {
        const correct = answerKey.get(q.itemId);
        const right = rand() < ability + (rand() - 0.5) * 0.2;
        const answer = q.type === "multiple_choice" ? (right ? correct : q.options.find((o: any) => o.key !== correct).key) : "I would compare the two options, look for evidence on each side, and check who benefits before deciding.";
        await s.session.call("PUT", `/me/attempts/${attemptId}/responses`, { itemId: q.itemId, answer });
      }
      await s.session.call("POST", `/me/attempts/${attemptId}/submit`);
      if (live) continue;
      const detail = await teacher.call("GET", `/marking/${attemptId}`);
      const marks: Record<string, number> = {};
      for (const q of detail.questions) if (q.type === "short_response") marks[q.itemId] = Math.max(0, Math.min(q.maxPoints, Math.round(ability * q.maxPoints + (rand() - 0.5))));
      await teacher.call("POST", `/marking/${attemptId}`, { marks, feedback: FEEDBACK[Math.floor(rand() * FEEDBACK.length)] });
    }
    if (live) {
      lines.push(`"${tpl.title}" assigned (due in a week): most of the class has submitted, ${students[0].first} hasn't started`);
      continue;
    }
    const ready = (await teacher.call("GET", "/marking")).attempts.filter((a: any) => a.status === "marked").map((a: any) => a.id);
    await teacher.call("POST", "/marking/release", { ids: ready });
    const released = new Date(now - tpl.weeksAgo! * 7 * 86_400_000);
    const school = (await admin.call("GET", "/auth/me")).school.id as string;
    for (const id of ready) {
      const started = new Date(released.getTime() - 2 * 86_400_000 + Math.floor(rand() * 6 * 3_600_000));
      const submitted = new Date(started.getTime() + (16 + Math.floor(rand() * 12)) * 60_000);
      await AssessmentAttemptModel.updateOne(
        { _id: id, school },
        { $set: { startedAt: started, endsAt: new Date(started.getTime() + 30 * 60_000), lastSavedAt: submitted, submittedAt: submitted, markedAt: new Date(released.getTime() - 3_600_000), releasedAt: released } },
      );
    }
    lines.push(`"${tpl.title}": sat, marked and released ${tpl.weeksAgo} week${tpl.weeksAgo === 1 ? "" : "s"} ago`);
  }
  return { schoolId: created.id as string, admin, teacher, students, classCode, staffCode, imported: imported.added as number, lines };
}

/** Records some realistic Claude usage (marked as sample) so the usage and revenue screens have numbers. */
async function seedUsage(schoolId: Types.ObjectId, calls: { feature: "item_author" | "item_validate" | "mark_suggest" | "feedback_draft"; n: number; model: string; input: number; output: number; cacheRead: number }[]) {
  const school = await SchoolModel.findById(schoolId);
  if (!school) return;
  await rollPeriod(school);
  for (const c of calls) {
    for (let i = 0; i < c.n; i++) {
      const jitter = 0.7 + rand() * 0.6;
      await recordUsage(
        { schoolId, timezone: school.timezone ?? undefined, feature: c.feature, sample: true },
        { model: c.model },
        { model: c.model, stop_reason: "end_turn", usage: { input_tokens: Math.round(c.input * jitter), output_tokens: Math.round(c.output * jitter), cache_read_input_tokens: Math.round(c.cacheRead * jitter) } },
      );
    }
  }
}

let api: Api | null = null;

async function main() {
  await connectToDatabase();
  const accounts = await UserModel.countDocuments().setOptions({ platformWide: "is the database empty?" });
  if (accounts > 0) {
    console.error(`\nsample:school only runs on an EMPTY database, and this one has ${accounts} account(s).`);
    console.error("It never mixes sample data into real schools. To start fresh on a test machine, see docs/DEMO.md (\"Reset\").\n");
    process.exitCode = 1;
    return;
  }
  if (process.env.NODE_ENV === "production" && !values["i-understand"]) {
    console.error("\nNODE_ENV is production. The sample schools belong on a test or demo installation.");
    console.error("If this really is a demo server, re-run with --i-understand.\n");
    process.exitCode = 1;
    return;
  }

  api = await startApi();
  console.log("\nBuilding the sample platform…");

  // 1. Kanavoogle: first-time setup creates the platform admin.
  const kanavoogle = new ApiSession(api);
  await kanavoogle.call("POST", "/signup/setup", { setupCode: await ensureSetupCode(), firstName: "Jordan", lastName: "Blake", email: "admin@kanavoogle.com", password: SAMPLE_PASSWORD });
  await markSample("admin@kanavoogle.com");
  await kanavoogle.signIn("admin@kanavoogle.com", SAMPLE_PASSWORD);
  for (const plan of PLANS) await kanavoogle.call("POST", "/platform/plans", plan);
  const { execSync } = await import("node:child_process");
  execSync("pnpm -s db:starter-items", { stdio: "ignore" });
  step("Kanavoogle admin (Jordan Blake), 3 plans (Starter, Standard, Premium) and the 28-question starter set");

  // 2. Riverside
  const riverside = await buildSchool(api, kanavoogle, {
    name: "Riverside High School (Sample)",
    shortName: "Riverside",
    prefix: "RVS",
    plan: "standard",
    seats: 30,
    admin: { firstName: "Alex", lastName: "Morgan", email: "schooladmin@sample.school" },
    teacher: { firstName: "Sam", lastName: "Rivera", email: "teacher@sample.school" },
    className: "10 Thinking A",
    students: RIVERSIDE_STUDENTS,
    studentEmail: (s, i) => (i === 0 ? "student@sample.school" : `${s.first.toLowerCase()}@sample.school`),
    templates: RIVERSIDE_TEMPLATES,
    aiMarking: true,
  });
  step(`Riverside: invited by Kanavoogle, set up by its school admin (Alex Morgan); teacher Sam Rivera; ${riverside.students.length} students joined with class code ${riverside.classCode}; ${riverside.imported} starter questions imported and approved`);
  for (const line of riverside.lines) step(`Riverside: ${line}`);

  // Privacy: Mia lets her teacher see her results and shares her skills.
  const mia = riverside.students[0].session;
  const teachers = (await mia.call("GET", "/me/consents")).teachers;
  await mia.call("POST", "/me/consents", { teacherId: teachers[0].id });
  const link = await mia.call("POST", "/me/verification-links", { label: "Part-time job application", skills: ["analytical-thinking", "research", "critical-thinking", "creativity"], includeAchievements: true, expiresInDays: 90 });
  // A late joiner with no results yet.
  await new ApiSession(api).call("POST", "/signup", { code: riverside.classCode, firstName: "Leo", lastName: "Rossi", email: "leo@sample.school", password: SAMPLE_PASSWORD, yearLevel: 10 });
  await markSample("leo@sample.school");
  step("Riverside: Mia gave her teacher consent and made a verification link; Leo Rossi joined late");

  // The AI drafts a few questions for Riverside's teacher to review.
  const job = await riverside.teacher.call("POST", "/ai/item-jobs", { subject: "General Capabilities", skills: ["critical-thinking", "creativity"], complexities: [2, 3], count: 4, types: "mixed", yearLevel: 10, topic: "Everyday decisions at school" });
  let aiJob: any = null;
  for (let i = 0; i < 300; i++) {
    aiJob = await riverside.teacher.call("GET", `/ai/jobs/${job.jobId}`);
    if (aiJob.status !== "running" && aiJob.status !== "queued") break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  const queuedCount = aiJob?.items?.filter((i: any) => i.status === "pending_review").length ?? 0;
  step(aiJob?.status === "succeeded" ? `Riverside: AI (${aiJob.mode === "offline" ? "offline demo" : aiJob.model}) drafted and checked questions: ${queuedCount} waiting for the teacher's review` : `Riverside: AI step skipped (${aiJob?.error ?? "no result"})`);

  // 3. Bayview: a smaller school on the Starter plan.
  const bayview = await buildSchool(api, kanavoogle, {
    name: "Bayview College (Sample)",
    shortName: "Bayview",
    prefix: "BVC",
    plan: "starter",
    seats: 10,
    admin: { firstName: "Priya", lastName: "Shah", email: "schooladmin@bayview.sample.school" },
    teacher: { firstName: "Tom", lastName: "Hughes", email: "teacher@bayview.sample.school" },
    className: "10 Thinking A", // same name as Riverside's class, on purpose
    students: BAYVIEW_STUDENTS,
    studentEmail: (s, i) => (i === 0 ? "student@bayview.sample.school" : `${s.first.toLowerCase()}@bayview.sample.school`),
    templates: BAYVIEW_TEMPLATES,
    aiMarking: false,
  });
  step(`Bayview: set up by its school admin (Priya Shah); teacher Tom Hughes; ${bayview.students.length} students; ${bayview.lines.join("; ")}`);

  // 4. Some AI usage this month, so Kanavoogle's screens have numbers (marked as sample).
  await seedUsage(riverside.schoolId as unknown as Types.ObjectId, [
    { feature: "item_author", n: 14, model: "claude-opus-5-5", input: 9000, output: 2600, cacheRead: 30000 },
    { feature: "item_validate", n: 5, model: "claude-opus-5-5", input: 4000, output: 1800, cacheRead: 0 },
    { feature: "mark_suggest", n: 36, model: "claude-sonnet-5-5", input: 2500, output: 700, cacheRead: 0 },
    { feature: "feedback_draft", n: 22, model: "claude-sonnet-5-5", input: 1500, output: 300, cacheRead: 0 },
  ]);
  await seedUsage(bayview.schoolId as unknown as Types.ObjectId, [
    { feature: "item_author", n: 4, model: "claude-opus-5-5", input: 9000, output: 2600, cacheRead: 30000 },
    { feature: "item_validate", n: 2, model: "claude-opus-5-5", input: 4000, output: 1800, cacheRead: 0 },
    { feature: "feedback_draft", n: 6, model: "claude-sonnet-5-5", input: 1500, output: 300, cacheRead: 0 },
  ]);
  step(`Sample AI usage recorded for ${periodFor("Australia/Brisbane")} (marked as sample)`);

  // 5. Write the coins to the blockchain. A network started moments ago can
  // take a little while before both organisations can endorse, so retry.
  let ledgerNote = "";
  let committed = 0;
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const report = await syncWalletEventsToLedger();
      committed += report.committed + report.alreadyOnLedger;
      if (report.failed.length === 0) {
        ledgerNote = `${committed} coin transactions written to the blockchain`;
        break;
      }
      ledgerNote = `${committed} coin transactions on the blockchain, ${report.failed.length} still waiting (run pnpm ledger:sync, or the app retries automatically): ${report.failed[0].error.slice(0, 120)}`;
    } catch (error) {
      ledgerNote = `Blockchain not reachable (${describeLedgerError(error)}). Start it with pnpm fabric:up; the app writes the coins when it can.`;
    }
    if (attempt < 6) await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
  step(ledgerNote);

  const url = values.url!.replace(/\/$/, "");
  console.log(`\n${"─".repeat(76)}`);
  console.log("SAMPLE PLATFORM ready. Open " + url + " and use the one-click buttons, or sign in with:");
  console.log("  Kanavoogle admin  admin@kanavoogle.com               (Jordan Blake: every school, plans, usage, revenue)");
  console.log("  Riverside High School (Sample)");
  console.log("    School admin    schooladmin@sample.school          (Alex Morgan)");
  console.log("    Teacher         teacher@sample.school              (Sam Rivera)");
  console.log("    Student         student@sample.school              (Mia Chen: has an assessment to sit live)");
  console.log("  Bayview College (Sample)");
  console.log("    School admin    schooladmin@bayview.sample.school  (Priya Shah)");
  console.log("    Teacher         teacher@bayview.sample.school      (Tom Hughes)");
  console.log("    Student         student@bayview.sample.school      (Ella Jones)");
  console.log(`  Password for every sample account: ${SAMPLE_PASSWORD}   (no 2FA)`);
  console.log(`\nRiverside class code ${riverside.classCode} · staff code ${riverside.staffCode} · Mia's verification link: ${url}/verify/${link.code}`);
  console.log(`${"─".repeat(76)}\n`);
}

main()
  .catch((error) => {
    console.error("\nSample setup failed:", error instanceof Error ? error.stack ?? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await api?.close().catch(() => undefined);
    await closeLedgerConnections().catch(() => undefined);
    await disconnectFromDatabase();
  });
