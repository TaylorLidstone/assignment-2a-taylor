import { Schema, model, type HydratedDocumentFromSchema, type InferSchemaType } from "../mongoose";
import { tenantScoped } from "../plugins/tenant-scoped";

/** One step of an agent run, shown to the teacher as a timeline. */
const stepSchema = new Schema(
  {
    at: { type: Date, default: Date.now },
    actor: { type: String, enum: ["author", "validator", "system"], required: true },
    text: { type: String, required: true, maxlength: 1_000 },
  },
  { _id: false },
);

/**
 * A run of the AI question generator. The teacher watches its steps live,
 * then reviews the questions it queued (nothing is used until approved).
 */
const aiJobSchema = new Schema(
  {
    /** The school this record belongs to. Every query must name it (see plugins/tenant-scoped.ts). */
    school: { type: Schema.Types.ObjectId, ref: "School", required: true, immutable: true },
    kind: { type: String, enum: ["generate_items"], required: true },
    status: { type: String, enum: ["queued", "running", "succeeded", "failed", "stopped_allowance"], default: "queued" },
    /** AI allowance held for this job while it runs (released as costs are charged). */
    reservedMicros: { type: Number, default: 0 },
    requestedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    params: { type: Schema.Types.Mixed },
    mode: { type: String, enum: ["claude", "offline"], required: true },
    model: { type: String },
    steps: { type: [stepSchema], default: [] },
    queuedItems: { type: [{ type: Schema.Types.ObjectId, ref: "AssessmentItem" }], default: [] },
    draftItems: { type: [{ type: Schema.Types.ObjectId, ref: "AssessmentItem" }], default: [] },
    usage: { inputTokens: { type: Number, default: 0 }, outputTokens: { type: Number, default: 0 } },
    error: { type: String, maxlength: 2_000 },
    finishedAt: { type: Date },
  },
  { timestamps: true },
);

aiJobSchema.index({ school: 1, requestedBy: 1, createdAt: -1 });

tenantScoped(aiJobSchema, { name: "AiJob" });

export type AiJob = InferSchemaType<typeof aiJobSchema>;
export type AiJobDocument = HydratedDocumentFromSchema<typeof aiJobSchema>;
export const AiJobModel = model("AiJob", aiJobSchema);
