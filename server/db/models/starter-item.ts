import { ITEM_TYPES, MAX_COMPLEXITY, MIN_COMPLEXITY, SKILL_KEYS } from "../constants";
import { Schema, model, type HydratedDocumentFromSchema, type InferSchemaType } from "../mongoose";
import { answerSchema, optionSchema } from "./assessment-item";

/**
 * The Kanavoogle starter question set. Platform admins look after it; schools
 * import published questions into their own bank (as pending review), so a
 * school's teachers still approve everything their students see.
 */
const starterItemSchema = new Schema(
  {
    subject: { type: String, required: true, trim: true, maxlength: 80 },
    skill: { type: String, enum: SKILL_KEYS, required: true },
    complexity: { type: Number, required: true, min: MIN_COMPLEXITY, max: MAX_COMPLEXITY },
    type: { type: String, enum: ITEM_TYPES, required: true },
    prompt: { type: String, required: true, trim: true, maxlength: 5_000 },
    options: { type: [optionSchema], default: [] },
    answer: { type: answerSchema, select: false },
    points: { type: Number, default: 1, min: 0, max: 100 },
    published: { type: Boolean, default: true },
    /** Bumped on every edit, so schools can see their copy is older. */
    version: { type: Number, default: 1 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

starterItemSchema.index({ published: 1, subject: 1, skill: 1, complexity: 1 });
starterItemSchema.index({ subject: 1, prompt: 1 }, { unique: true });

export type StarterItem = InferSchemaType<typeof starterItemSchema>;
export type StarterItemDocument = HydratedDocumentFromSchema<typeof starterItemSchema>;
export const StarterItemModel = model("StarterItem", starterItemSchema);
