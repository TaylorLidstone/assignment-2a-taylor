// Tests the move from a single-school database to multi-school: builds an
// old-style database by hand, runs the migration, and checks the result.
//
//   pnpm test:migration
//
// WIPES THE DATABASE it points at (test installations only; needs --wipe).
import "../scripts/load-env";
import { Types } from "mongoose";

const { connectToDatabase, disconnectFromDatabase } = await import("../db/connect");
const { AuditLogModel, SchoolModel, UserModel, computeAuditHash, AUDIT_GENESIS_HASH, chainFor, verifyAuditChain, setLegacyChainSchool, appendAuditLog } = await import("../db/models");
const { encryptSecret } = await import("../security/secrets");
const { migrateMultiSchool, needsMultiSchoolMigration } = await import("../scripts/migrate-multi-school");
const { wipeDatabase } = await import("./lib/db");

if (!process.argv.includes("--wipe") || process.env.NODE_ENV === "production") {
  console.error("This test wipes the database. Run it on a test installation with --wipe (pnpm test:migration).");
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
    console.log(`  ✗ ${name}`, detail === undefined ? "" : JSON.stringify(detail).slice(0, 400));
  }
}

await connectToDatabase({ autoIndex: false });
await wipeDatabase();
const db = UserModel.db;

console.log("\nAn old single-school database");
const schoolId = new Types.ObjectId();
const adminId = new Types.ObjectId();
const studentId = new Types.ObjectId();
await db.collection("school").insertOne({ _id: schoolId, name: "Old School", walletPrefix: "OLD", staffCode: encryptSecret("ABCDEFGHJKLM"), staffCodeEnabled: true, createdAt: new Date() });
await db.collection("users").insertMany([
  { _id: adminId, email: "admin@old.test", passwordHash: "x", role: "admin", firstName: "Old", lastName: "Admin", school: "Old School", status: "active" },
  { _id: studentId, email: "s@old.test", passwordHash: "x", role: "student", firstName: "Old", lastName: "Student", school: "Old School", walletId: "OLD-2026-OS-1234", status: "active" },
]);
await db.collection("classes").insertOne({ name: "Old Class", subject: "GC", school: "Old School", academicYear: 2026, teachers: [adminId], students: [studentId] });
await db.collection("walletevents").insertOne({ student: studentId, skill: "research", type: "issued", coins: 10, ledger: { status: "committed" }, createdAt: new Date() });
// Three old audit entries, hash-chained the old way (no chain field).
let prev = AUDIT_GENESIS_HASH;
for (let seq = 1; seq <= 3; seq++) {
  const entry: Record<string, unknown> = { seq, at: new Date(), prevHash: prev, actor: adminId, actorRole: "admin", action: "auth.login", status: "success", details: { label: `old ${seq}` } };
  entry.hash = computeAuditHash(entry);
  prev = entry.hash as string;
  await db.collection("auditlogs").insertOne(entry);
}
check("it needs migrating", await needsMultiSchoolMigration());

console.log("\nMigrating");
await migrateMultiSchool({ dryRun: true });
check("a dry run changes nothing", (await db.collection("users").findOne({ _id: adminId }))?.role === "admin");
await migrateMultiSchool({ yes: true });
const school = await SchoolModel.findById(schoolId).select("+staffCodeHash");
check("the school is active, on the default plan, with a staff code hash", school?.status === "active" && school.subscription?.plan && school.staffCodeHash, school?.toObject());
const admin = await db.collection("users").findOne({ _id: adminId });
check("admins became school admins, with the school's id", admin?.role === "school_admin" && String(admin.school) === String(schoolId), admin);
check("students got the school's id", String((await db.collection("users").findOne({ _id: studentId }))?.school) === String(schoolId));
check("classes got the school's id", String((await db.collection("classes").findOne({}))?.school) === String(schoolId));
check("wallet events got the school's id", String((await db.collection("walletevents").findOne({}))?.school) === String(schoolId));
check("seats cover the current students", (school?.subscription?.seatsLicensed ?? 0) >= 1);
check("nothing left to migrate", !(await needsMultiSchoolMigration()));

console.log("\nThe old audit log is kept as the start of the school's chain");
setLegacyChainSchool(undefined); // forget the cached value, so it is read again from the settings
let chain = await verifyAuditChain(chainFor(schoolId), { full: true });
check("old entries plus the migration entry verify as one chain", chain.ok && chain.checked === 4, chain);
await appendAuditLog({ school: schoolId, actorRole: "system", action: "test.after", status: "success" });
const newest = await AuditLogModel.findOne({ chain: String(schoolId) }).sort({ seq: -1 }).lean();
check("new entries continue the old numbering", newest?.seq === 5, newest?.seq);
chain = await verifyAuditChain(chainFor(schoolId), { full: true });
check("…and the chain still verifies", chain.ok && chain.checked === 5, chain);
const loaded = await UserModel.findOne({ _id: studentId, school: schoolId });
check("migrated records load through the models (with the school guard)", loaded?.school && String(loaded.school) === String(schoolId));

console.log("\nRunning it again");
await migrateMultiSchool({ yes: true });
check("a second run changes nothing", (await AuditLogModel.countDocuments({ chain: String(schoolId) })) + 3 === 5);

await disconnectFromDatabase();
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
