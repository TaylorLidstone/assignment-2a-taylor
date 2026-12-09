import { SCHOOL_STATUSES } from "../constants";
import { Schema, model, type HydratedDocumentFromSchema, type InferSchemaType } from "../mongoose";

/**
 * A school on the platform. Kanavoogle (platform admins) adds schools and
 * invites each school's admin, who then sets the school up. The school's plan
 * sets its price, student seats and monthly AI allowance.
 *
 * Every school's coins are issued on the Fabric network by the SchoolMSP
 * organisation, which Kanavoogle runs on behalf of the schools it hosts.
 */
const schoolSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    shortName: { type: String, trim: true, maxlength: 40 },
    address: { type: String, trim: true, maxlength: 300 },
    contactEmail: { type: String, trim: true, lowercase: true, maxlength: 254 },
    timezone: { type: String, default: "Australia/Brisbane", maxlength: 60 },
    academicYear: { type: Number, min: 2000, max: 2100 },
    term: { type: Number, min: 1, max: 4 },
    /** Prefix for new wallet IDs, e.g. "RVS" gives RVS-2026-JS-4821. Unique across schools; locked once wallets exist. */
    walletPrefix: { type: String, required: true, uppercase: true, trim: true, match: /^[A-Z]{2,6}$/ },
    status: { type: String, enum: SCHOOL_STATUSES, default: "setup" },
    trialEndsAt: { type: Date },
    setupCompletedAt: { type: Date },
    /** Staff sign-up code (encrypted with server/security/secrets.ts) so the admin can see it again. */
    staffCode: { type: String, select: false },
    /** Keyed hash of the staff code, for looking a code up across schools without decrypting every one. */
    staffCodeHash: { type: String, select: false },
    staffCodeEnabled: { type: Boolean, default: false },
    /** The school's own opt-in: let the AI suggest marks and draft feedback (anonymised answers). */
    aiMarkingEnabled: { type: Boolean, default: false },
    subscription: {
      plan: { type: Schema.Types.ObjectId, ref: "Plan" },
      seatsLicensed: { type: Number, min: 0, default: 0 },
      graceSeats: { type: Number, min: 0, default: 0 },
      /** Copied from the plan when the subscription starts, so later plan price changes don't reprice it. */
      pricePerStudentPerYearCents: { type: Number, min: 0, default: 0 },
      currency: { type: String, default: "AUD", maxlength: 3 },
      periodStart: { type: Date },
      periodEnd: { type: Date },
      billingContact: {
        name: { type: String, trim: true, maxlength: 200 },
        email: { type: String, trim: true, lowercase: true, maxlength: 254 },
      },
      notes: { type: String, trim: true, maxlength: 2000 },
    },
    /** What the plan allows (copied from the plan). aiMarkingEnabled above is the school's own opt-in on top. */
    features: {
      aiQuestions: { type: Boolean, default: true },
      aiMarking: { type: Boolean, default: true },
      aiFeedback: { type: Boolean, default: true },
    },
    /**
     * AI allowance counters for the current month, in millionths of a US
     * dollar of Claude cost (1 credit = US$0.01 = 10,000 micros). Fast
     * counters for enforcement; the AiUsage records are the source of truth.
     */
    ai: {
      period: { type: String, default: "" }, // "YYYY-MM"
      allowanceMicros: { type: Number, default: 0 },
      usedMicros: { type: Number, default: 0 },
      /** Top-up balance left (carries over month to month until the subscription ends). */
      topUpMicros: { type: Number, default: 0 },
      /** Held for AI question jobs that are still running. */
      reservedMicros: { type: Number, default: 0 },
    },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, collection: "school" },
);

schoolSchema.index({ walletPrefix: 1 }, { unique: true });
schoolSchema.index({ staffCodeHash: 1 }, { unique: true, sparse: true });
schoolSchema.index({ status: 1, name: 1 });

export type School = InferSchemaType<typeof schoolSchema>;
export type SchoolDocument = HydratedDocumentFromSchema<typeof schoolSchema>;
export const SchoolModel = model("School", schoolSchema);
