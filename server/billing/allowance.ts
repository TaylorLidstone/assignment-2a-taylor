// The monthly AI allowance: how much Claude use a school's plan includes,
// how much it has used, top-ups, and the checks that pause AI when it's gone.
// Counters on the School are updated atomically (no transactions needed).
import type { Request } from "express";
import type { Types } from "mongoose";
import { PlanModel, SchoolModel, type SchoolDocument } from "../db/models";
import { ApiError } from "../api/data";
import { schoolOf } from "../tenancy/scope";
import { creditsToMicros, microsToCredits } from "./prices";
import { activeStudents } from "./seats";

export type AiAllowanceFeature = "aiQuestions" | "aiMarking" | "aiFeedback";

/** "YYYY-MM" for now in the school's time zone. */
export function periodFor(timezone: string | undefined, at = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone || "Australia/Brisbane", year: "numeric", month: "2-digit" }).formatToParts(at);
    return `${parts.find((p) => p.type === "year")!.value}-${parts.find((p) => p.type === "month")!.value}`;
  } catch {
    return at.toISOString().slice(0, 7);
  }
}

/** The first day of the next month (when the allowance resets), as YYYY-MM-DD. */
export function resetsOn(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

/** The plan's monthly allowance for this school, in micros. */
async function monthlyAllowanceMicros(school: SchoolDocument): Promise<number> {
  if (!school.subscription?.plan) return 0;
  const plan = await PlanModel.findById(school.subscription.plan).lean();
  if (!plan) return 0;
  return creditsToMicros((plan.includedMonthlyCredits ?? 0) + (plan.includedCreditsPerSeat ?? 0) * (school.subscription.seatsLicensed ?? 0));
}

/**
 * Starts a new month's allowance the first time AI is used in a new month.
 * The condition on ai.period makes it happen exactly once, even with several
 * servers. Top-ups carry over; running jobs' reservations are kept.
 */
export async function rollPeriod(school: SchoolDocument): Promise<SchoolDocument> {
  const period = periodFor(school.timezone ?? undefined);
  if (school.ai?.period === period) return school;
  const allowance = await monthlyAllowanceMicros(school);
  const updated = await SchoolModel.findOneAndUpdate(
    { _id: school._id, "ai.period": { $ne: period } },
    { $set: { "ai.period": period, "ai.allowanceMicros": allowance, "ai.usedMicros": 0 } },
    { returnDocument: "after" },
  );
  return updated ?? (await SchoolModel.findById(school._id))!;
}

/** Recalculates this month's allowance after a plan or seat change. */
export async function refreshAllowance(schoolId: Types.ObjectId) {
  const school = await SchoolModel.findById(schoolId);
  if (!school) return;
  const allowance = await monthlyAllowanceMicros(school);
  await SchoolModel.updateOne({ _id: schoolId }, { $set: { "ai.period": periodFor(school.timezone ?? undefined), "ai.allowanceMicros": allowance } });
}

/** What's left: this month's allowance not yet used, plus top-ups, minus what running jobs hold. */
export function availableMicros(school: Pick<SchoolDocument, "ai">): number {
  const ai = school.ai ?? { allowanceMicros: 0, usedMicros: 0, topUpMicros: 0, reservedMicros: 0 };
  const allowanceLeft = Math.max(0, (ai.allowanceMicros ?? 0) - (ai.usedMicros ?? 0));
  return Math.max(0, allowanceLeft + (ai.topUpMicros ?? 0) - (ai.reservedMicros ?? 0));
}

/** The same calculation as an aggregation expression, for atomic conditional updates. */
const AVAILABLE_EXPR = {
  $subtract: [
    { $add: [{ $max: [0, { $subtract: [{ $ifNull: ["$ai.allowanceMicros", 0] }, { $ifNull: ["$ai.usedMicros", 0] }] }] }, { $ifNull: ["$ai.topUpMicros", 0] }] },
    { $ifNull: ["$ai.reservedMicros", 0] },
  ],
};

/**
 * Charges a school for Claude use: the month's allowance first, then the
 * top-up balance. One atomic pipeline update.
 */
export async function chargeSchool(schoolId: Types.ObjectId, micros: number) {
  if (micros <= 0) return;
  await SchoolModel.updateOne({ _id: schoolId }, [
    {
      $set: {
        "ai.topUpMicros": {
          $max: [
            0,
            {
              $subtract: [
                { $ifNull: ["$ai.topUpMicros", 0] },
                { $max: [0, { $subtract: [{ $add: [{ $ifNull: ["$ai.usedMicros", 0] }, micros] }, { $max: [{ $ifNull: ["$ai.usedMicros", 0] }, { $ifNull: ["$ai.allowanceMicros", 0] }] }] }] },
              ],
            },
          ],
        },
        "ai.usedMicros": { $add: [{ $ifNull: ["$ai.usedMicros", 0] }, micros] },
      },
    },
  ], { updatePipeline: true });
}

/** Holds credits for an AI question job, only if the school has that much left. */
export async function reserve(schoolId: Types.ObjectId, micros: number): Promise<boolean> {
  const updated = await SchoolModel.findOneAndUpdate(
    { _id: schoolId, $expr: { $gte: [AVAILABLE_EXPR, micros] } },
    { $inc: { "ai.reservedMicros": micros } },
    { returnDocument: "after" },
  );
  return Boolean(updated);
}

/** Releases held credits (never below zero). */
export async function release(schoolId: Types.ObjectId, micros: number) {
  if (micros <= 0) return;
  await SchoolModel.updateOne({ _id: schoolId }, [
    { $set: { "ai.reservedMicros": { $max: [0, { $subtract: [{ $ifNull: ["$ai.reservedMicros", 0] }, micros] }] } } },
  ], { updatePipeline: true });
}

/** Rough costs used for checks before a request (real costs are recorded after). */
export const ESTIMATES = {
  /** A question job: per question, plus a base for reading the bank and the validator. */
  jobPerQuestionMicros: creditsToMicros(10),
  jobBaseMicros: creditsToMicros(10),
  /** One Opus call in a job (checked before each call). */
  jobCallMicros: creditsToMicros(4),
  /** One Sonnet marking suggestion or feedback draft. */
  markingCallMicros: creditsToMicros(2),
};

const FEATURE_NAMES: Record<AiAllowanceFeature, string> = {
  aiQuestions: "AI question writing",
  aiMarking: "AI marking help",
  aiFeedback: "AI feedback drafts",
};

/** The message teachers see when the allowance is used up. */
export function exhaustedMessage(school: Pick<SchoolDocument, "ai">) {
  const period = school.ai?.period || periodFor(undefined);
  const date = new Date(`${resetsOn(period)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "long" });
  return `Your school's AI allowance for this month is used up. It resets on ${date}, or your school admin can ask Kanavoogle for a top-up.`;
}

/**
 * Checks a school can use an AI feature right now: open (not suspended), the
 * plan includes the feature, and there's allowance left for `minMicros`.
 * Throws 402 ai_allowance_exhausted when it's used up.
 */
export async function assertAiAvailable(req: Request, feature: AiAllowanceFeature, minMicros: number): Promise<SchoolDocument> {
  let school = await schoolOf(req);
  if (req.tenant?.readOnly) throw new ApiError(403, "school_suspended", "Your school's access is paused, so AI is off. Your school admin can contact Kanavoogle.");
  if (school.features && school.features[feature] === false) {
    throw new ApiError(403, "feature_not_in_plan", `${FEATURE_NAMES[feature]} isn't included in your school's plan.`);
  }
  school = await rollPeriod(school);
  // Always need something left, even for requests that cost nothing (the offline demo), so a used-up allowance pauses AI.
  if (availableMicros(school) < Math.max(minMicros, 1)) throw new ApiError(402, "ai_allowance_exhausted", exhaustedMessage(school));
  return school;
}

/** The school's plan and usage, for School Settings, the overview banners and AI buttons. */
export async function schoolPlanSummary(input: SchoolDocument) {
  const school = await rollPeriod(input);
  const plan = school.subscription?.plan ? await PlanModel.findById(school.subscription.plan).lean() : null;
  const ai = school.ai!;
  const allowance = ai.allowanceMicros ?? 0;
  const used = ai.usedMicros ?? 0;
  const available = availableMicros(school);
  const total = allowance + (ai.topUpMicros ?? 0);
  const state = available <= ESTIMATES.markingCallMicros ? "exhausted" : total > 0 && available < total * 0.2 ? "low" : "ok";
  return {
    plan: plan ? { code: plan.code, name: plan.name } : null,
    status: school.status,
    trialEndsAt: school.trialEndsAt ? school.trialEndsAt.toISOString().slice(0, 10) : null,
    readOnly: school.status === "suspended" || Boolean(school.status === "trial" && school.trialEndsAt && school.trialEndsAt.getTime() < Date.now()),
    seats: {
      licensed: school.subscription?.seatsLicensed ?? 0,
      grace: school.subscription?.graceSeats ?? 0,
      used: await activeStudents(school._id),
    },
    ai: {
      period: ai.period,
      resetsOn: resetsOn(ai.period || periodFor(school.timezone ?? undefined)),
      allowanceCredits: Math.floor(microsToCredits(allowance)),
      usedCredits: Math.ceil(microsToCredits(Math.min(used, allowance))),
      topUpCredits: Math.floor(microsToCredits(ai.topUpMicros ?? 0)),
      availableCredits: Math.floor(microsToCredits(available)),
      state,
    },
    features: {
      aiQuestions: school.features?.aiQuestions !== false,
      aiMarking: school.features?.aiMarking !== false,
      aiFeedback: school.features?.aiFeedback !== false,
    },
  };
}
