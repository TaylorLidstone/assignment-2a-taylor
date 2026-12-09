// Moves a database from the single-school version of the app to multi-school.
// Back up first (mongodb/backup.sh). Safe to run more than once.
//
//   pnpm db:migrate-multi-school --dry-run   # show what would change
//   pnpm db:migrate-multi-school --yes       # do it
//
// The one existing school gets the default plan and becomes "active"; every
// record gets that school's id; "admin" accounts become school admins. Old
// audit entries are never changed: they become the start of that school's
// audit chain. Afterwards create a Kanavoogle admin (pnpm admin:create --platform ...).
import "./load-env";
import { parseArgs } from "node:util";
import { Types } from "mongoose";
import { connectToDatabase, disconnectFromDatabase } from "../db/connect";
import {
  AchievementModel,
  AiJobModel,
  AssessmentAttemptModel,
  AssessmentItemModel,
  AssessmentTemplateModel,
  ClassGroupModel,
  ConsentModel,
  PlanModel,
  SchoolModel,
  TeacherNoteModel,
  UserModel,
  VerificationLinkModel,
  WalletEventModel,
  allModels,
  appendAuditLog,
  platformSettings,
  setLegacyChainSchool,
} from "../db/models";
import { decryptSecret, lookupHash } from "../security/secrets";
import { creditsToMicros } from "../billing/prices";

const OWNED = [UserModel, ClassGroupModel, AssessmentItemModel, AssessmentTemplateModel, AssessmentAttemptModel, WalletEventModel, AchievementModel, ConsentModel, VerificationLinkModel, TeacherNoteModel, AiJobModel];

/** True if this database still has data from before multi-school. */
export async function needsMultiSchoolMigration(): Promise<boolean> {
  const db = UserModel.db;
  if (await db.collection("users").findOne({ role: "admin" })) return true;
  if (await db.collection("school").findOne({ status: { $exists: false } })) return true;
  if (await db.collection("users").findOne({ role: { $ne: "platform_admin" }, school: { $not: { $type: "objectId" } } })) return true;
  return false;
}

async function main() {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean", default: false }, yes: { type: "boolean", default: false } } });
  await connectToDatabase({ autoIndex: false });
  await migrateMultiSchool({ dryRun: values["dry-run"], yes: values.yes });
}

/** The migration itself (exported for the tests). */
export async function migrateMultiSchool(values: { dryRun?: boolean; yes?: boolean }) {
  const db = UserModel.db;
  if (!(await needsMultiSchoolMigration())) {
    console.log("Nothing to migrate: this database is already multi-school (or empty).");
    return;
  }
  const schools = await db.collection("school").find().toArray();
  if (schools.length !== 1) throw new Error(`Expected exactly one school in a single-school database, found ${schools.length}.`);
  const old = schools[0];
  const schoolId = old._id as Types.ObjectId;
  const counts: Record<string, number> = {};
  for (const model of OWNED) counts[model.collection.collectionName] = await model.collection.countDocuments({ school: { $not: { $type: "objectId" } } });
  const admins = await db.collection("users").countDocuments({ role: "admin" });
  console.log(`School: ${old.name} (${schoolId})`);
  console.log("Records that will get the school's id:", counts);
  console.log(`Accounts that will become school admins: ${admins}`);
  if (values.dryRun) return;
  if (!values.yes) {
    console.error("\nBack up first (mongodb/backup.sh), then run again with --yes.");
    process.exitCode = 1;
    return;
  }

  // A plan for the existing school.
  let plan = await PlanModel.findOne({ code: "standard" });
  plan ??= await PlanModel.create({ code: "standard", name: "Standard", pricePerStudentPerYearCents: 1500, includedMonthlyCredits: 2000, includedCreditsPerSeat: 10, defaultSeats: 200, trialDays: 30 });
  const settings = await platformSettings();
  settings.defaultPlan ??= plan._id;
  settings.legacyAuditSchool = schoolId;
  await settings.save();
  setLegacyChainSchool(String(schoolId));

  const students = await db.collection("users").countDocuments({ role: "student", status: "active" });
  const now = new Date();
  const staffCode = old.staffCode ? decryptSecret(String(old.staffCode)) : null;
  await SchoolModel.collection.updateOne(
    { _id: schoolId },
    {
      $set: {
        status: "active",
        walletPrefix: old.walletPrefix || "DSW",
        setupCompletedAt: old.createdAt ?? now,
        "subscription.plan": plan._id,
        "subscription.seatsLicensed": Math.max(students, plan.defaultSeats ?? 0),
        "subscription.graceSeats": plan.graceSeats ?? 0,
        "subscription.pricePerStudentPerYearCents": plan.pricePerStudentPerYearCents,
        "subscription.currency": plan.currency ?? "AUD",
        "subscription.periodStart": now,
        "subscription.periodEnd": new Date(now.getTime() + 365 * 86_400_000),
        features: { aiQuestions: true, aiMarking: true, aiFeedback: true },
        ai: { period: "", allowanceMicros: creditsToMicros(plan.includedMonthlyCredits ?? 0), usedMicros: 0, topUpMicros: 0, reservedMicros: 0 },
        ...(staffCode ? { staffCodeHash: lookupHash("staff-code", staffCode) } : {}),
      },
    },
  );
  // Raw updates on purpose: this sets `school` on records that don't have one
  // yet (the guard and the append-only rules would refuse it).
  for (const model of OWNED) {
    await model.collection.updateMany({ school: { $not: { $type: "objectId" } } }, { $set: { school: schoolId } });
  }
  await db.collection("users").updateMany({ role: "admin" }, { $set: { role: "school_admin" } });

  // Indexes: e.g. the audit log's unique { seq } becomes { chain, seq }.
  for (const model of allModels) await model.syncIndexes();

  await appendAuditLog({ school: schoolId, actorRole: "system", action: "platform.migration", status: "success", details: { label: `Moved to multi-school: ${old.name} is now on the ${plan.name} plan` } });
  console.log(`\nDone. ${old.name} is on the ${plan.name} plan with ${Math.max(students, plan.defaultSeats ?? 0)} student places.`);
  if (!(await db.collection("users").findOne({ role: "platform_admin" }))) {
    console.log("No Kanavoogle admin yet: run `pnpm admin:create --platform --email ... --first ... --last ...` (or use the setup code the server prints).");
  }
}

if (process.argv[1]?.includes("migrate-multi-school")) {
  main()
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => disconnectFromDatabase());
}
