// Walkthrough helper: use up (or restore) a school's AI allowance.
//   npx tsx server/tests/ui/allowance.mts exhaust RVS | restore RVS     (from the repo root)
// Refuses to run in production.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import "../../scripts/load-env";
const { connectToDatabase, disconnectFromDatabase } = await import("../../db/connect");
const { SchoolModel } = await import("../../db/models");
if (process.env.NODE_ENV === "production") throw new Error("Test helper: not for production");

const [action, prefix] = process.argv.slice(2);
if (!["exhaust", "restore"].includes(action) || !/^[A-Z]{2,6}$/.test(prefix ?? "")) throw new Error("Usage: allowance.mts exhaust|restore <wallet prefix>");
const saved = `${tmpdir()}/dsw-allowance-${prefix}.json`;
await connectToDatabase();
const school = await SchoolModel.findOne({ walletPrefix: prefix });
if (!school) throw new Error(`no school ${prefix}`);
if (action === "exhaust") {
  writeFileSync(saved, JSON.stringify({ usedMicros: school.ai?.usedMicros ?? 0, topUpMicros: school.ai?.topUpMicros ?? 0 }));
  await SchoolModel.updateOne({ _id: school._id }, { $set: { "ai.usedMicros": school.ai?.allowanceMicros ?? 0, "ai.topUpMicros": 0 } });
  console.log(`${prefix}: allowance used up (was ${Math.round((school.ai?.usedMicros ?? 0) / 10_000)} of ${Math.round((school.ai?.allowanceMicros ?? 0) / 10_000)} credits)`);
} else if (action === "restore" && existsSync(saved)) {
  const before = JSON.parse(readFileSync(saved, "utf8"));
  await SchoolModel.updateOne({ _id: school._id }, { $set: { "ai.usedMicros": before.usedMicros, "ai.topUpMicros": before.topUpMicros } });
  console.log(`${prefix}: allowance restored to ${Math.round(before.usedMicros / 10_000)} credits used`);
}
await disconnectFromDatabase();
