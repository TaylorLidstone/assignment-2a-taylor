import { Schema, model, type HydratedDocumentFromSchema, type InferSchemaType } from "../mongoose";

/**
 * A one-time link for a new school admin. Only the SHA-256 hash of the token
 * is stored; the link is shown once to the Kanavoogle admin who made it.
 */
const schoolInviteSchema = new Schema(
  {
    school: { type: Schema.Types.ObjectId, ref: "School", required: true },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    firstName: { type: String, required: true, trim: true, maxlength: 100 },
    lastName: { type: String, required: true, trim: true, maxlength: 100 },
    tokenHash: { type: String, required: true, unique: true },
    status: { type: String, enum: ["pending", "used", "revoked"], default: "pending" },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

schoolInviteSchema.index({ school: 1, status: 1 });
schoolInviteSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { status: "pending" } });

export type SchoolInvite = InferSchemaType<typeof schoolInviteSchema>;
export type SchoolInviteDocument = HydratedDocumentFromSchema<typeof schoolInviteSchema>;
export const SchoolInviteModel = model("SchoolInvite", schoolInviteSchema);
