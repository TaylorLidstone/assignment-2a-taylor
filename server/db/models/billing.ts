import { Schema, model, type HydratedDocumentFromSchema, type InferSchemaType } from "../mongoose";
import { appendOnly } from "../plugins/append-only";

/**
 * A plan Kanavoogle sells to schools: a price per student per year, a monthly
 * AI allowance (in credits; 1 credit = US$0.01 of Claude cost) and top-up packs.
 * Platform admins edit plans; a school's price is copied when it subscribes.
 */
const planSchema = new Schema(
  {
    code: { type: String, required: true, unique: true, lowercase: true, trim: true, match: /^[a-z0-9-]{2,30}$/ },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, trim: true, maxlength: 500 },
    currency: { type: String, default: "AUD", maxlength: 3 },
    pricePerStudentPerYearCents: { type: Number, required: true, min: 0 },
    includedMonthlyCredits: { type: Number, default: 0, min: 0 },
    includedCreditsPerSeat: { type: Number, default: 0, min: 0 },
    topUpPack: {
      credits: { type: Number, default: 1000, min: 0 },
      priceCents: { type: Number, default: 2000, min: 0 },
    },
    defaultSeats: { type: Number, default: 100, min: 0 },
    graceSeats: { type: Number, default: 0, min: 0 },
    trialDays: { type: Number, default: 30, min: 0 },
    features: {
      aiQuestions: { type: Boolean, default: true },
      aiMarking: { type: Boolean, default: true },
      aiFeedback: { type: Boolean, default: true },
    },
    aiLimits: {
      maxItemsPerJob: { type: Number, default: 10, min: 1, max: 50 },
      dailyJobsPerUser: { type: Number, default: 20, min: 1, max: 1000 },
    },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export type Plan = InferSchemaType<typeof planSchema>;
export type PlanDocument = HydratedDocumentFromSchema<typeof planSchema>;
export const PlanModel = model("Plan", planSchema);

export const AI_FEATURES = ["item_author", "item_validate", "mark_suggest", "feedback_draft"] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

/**
 * One record per Claude response: who, which school, which feature, which
 * model actually answered, the tokens and what it cost (millionths of a US
 * dollar at list price). Append-only: the source of truth for billing.
 */
const aiUsageSchema = new Schema(
  {
    /** Empty for Kanavoogle's own use (e.g. writing starter questions). */
    school: { type: Schema.Types.ObjectId, ref: "School" },
    user: { type: Schema.Types.ObjectId, ref: "User" },
    feature: { type: String, enum: AI_FEATURES, required: true },
    job: { type: Schema.Types.ObjectId, ref: "AiJob" },
    attempt: { type: Schema.Types.ObjectId, ref: "AssessmentAttempt" },
    requestedModel: { type: String, required: true, maxlength: 60 },
    servedModel: { type: String, required: true, maxlength: 60 },
    fallbackUsed: { type: Boolean, default: false },
    stopReason: { type: String, maxlength: 30 },
    tokens: {
      input: { type: Number, default: 0 },
      output: { type: Number, default: 0 },
      cacheRead: { type: Number, default: 0 },
      cacheWrite5m: { type: Number, default: 0 },
      cacheWrite1h: { type: Number, default: 0 },
    },
    costMicros: { type: Number, required: true, min: 0 },
    priceVersion: { type: String, maxlength: 20 },
    mode: { type: String, enum: ["claude", "offline"], default: "claude" },
    period: { type: String, required: true }, // "YYYY-MM"
    sample: { type: Boolean, default: false },
    at: { type: Date, default: Date.now },
  },
  { versionKey: false },
);
appendOnly(aiUsageSchema, { name: "AiUsage" });
aiUsageSchema.index({ school: 1, period: 1, at: -1 });
aiUsageSchema.index({ period: 1, feature: 1 });

export type AiUsage = InferSchemaType<typeof aiUsageSchema>;
export const AiUsageModel = model("AiUsage", aiUsageSchema);

/** Running totals per school, month, feature and model, for cheap dashboards. */
const aiUsageMonthlySchema = new Schema(
  {
    school: { type: Schema.Types.ObjectId, ref: "School" },
    period: { type: String, required: true },
    feature: { type: String, enum: AI_FEATURES, required: true },
    model: { type: String, required: true },
    calls: { type: Number, default: 0 },
    fallbacks: { type: Number, default: 0 },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    cacheReadTokens: { type: Number, default: 0 },
    costMicros: { type: Number, default: 0 },
  },
  { versionKey: false, collection: "aiusagemonthly" },
);
aiUsageMonthlySchema.index({ school: 1, period: 1, feature: 1, model: 1 }, { unique: true });
aiUsageMonthlySchema.index({ period: 1 });
export const AiUsageMonthlyModel = model("AiUsageMonthly", aiUsageMonthlySchema);

/** AI credits a school bought on top of its monthly allowance (invoiced outside the app). */
const creditTopUpSchema = new Schema(
  {
    school: { type: Schema.Types.ObjectId, ref: "School", required: true },
    credits: { type: Number, required: true, min: 1 },
    priceCents: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: "AUD", maxlength: 3 },
    invoiceRef: { type: String, trim: true, maxlength: 100 },
    note: { type: String, trim: true, maxlength: 500 },
    addedBy: { type: Schema.Types.ObjectId, ref: "User" },
    at: { type: Date, default: Date.now },
  },
  { versionKey: false },
);
appendOnly(creditTopUpSchema, { name: "CreditTopUp" });
creditTopUpSchema.index({ school: 1, at: -1 });
creditTopUpSchema.index({ at: -1 });
export const CreditTopUpModel = model("CreditTopUp", creditTopUpSchema);

/** Platform-wide settings (one document). */
const platformSettingsSchema = new Schema(
  {
    key: { type: String, default: "platform", unique: true },
    /** For showing Claude's US$ cost next to A$ revenue. */
    usdToAud: { type: Number, default: 1.5, min: 0.1, max: 10 },
    defaultPlan: { type: Schema.Types.ObjectId, ref: "Plan" },
    /** The school whose audit chain starts with the entries from before multi-school (set by the migration). */
    legacyAuditSchool: { type: Schema.Types.ObjectId, ref: "School" },
  },
  { timestamps: true, collection: "platformsettings" },
);
export const PlatformSettingsModel = model("PlatformSettings", platformSettingsSchema);

export async function platformSettings() {
  return (await PlatformSettingsModel.findOne({ key: "platform" })) ?? (await PlatformSettingsModel.create({ key: "platform" }));
}
