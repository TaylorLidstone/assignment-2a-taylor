import { Schema, model, type HydratedDocumentFromSchema, type InferSchemaType } from "../mongoose";
import { tenantScoped } from "../plugins/tenant-scoped";

/** A teaching group, e.g. "Year 11 Science, Ms Chen, Term 4 2026". */
const classGroupSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    subject: { type: String, required: true, trim: true, maxlength: 80 },
    school: { type: Schema.Types.ObjectId, ref: "School", required: true, immutable: true },
    yearLevel: { type: Number, min: 1, max: 12 },
    academicYear: { type: Number, required: true, min: 2000, max: 2100 },
    term: { type: Number, min: 1, max: 4 },
    teachers: {
      type: [{ type: Schema.Types.ObjectId, ref: "User" }],
      validate: [(v: unknown[]) => v.length > 0, "A class needs at least one teacher"],
    },
    students: { type: [{ type: Schema.Types.ObjectId, ref: "User" }], default: [] },
    archived: { type: Boolean, default: false },
    /** Students sign up (or join) with this code, e.g. "K7Q2M9XD". Shown to the class's teachers. */
    joinCode: { type: String, trim: true, uppercase: true, maxlength: 16 },
    joinEnabled: { type: Boolean, default: false },
  },
  { timestamps: true, collection: "classes" },
);

classGroupSchema.index({ school: 1, archived: 1, name: 1 });
classGroupSchema.index({ school: 1, teachers: 1, archived: 1 });
classGroupSchema.index({ students: 1, archived: 1 });
classGroupSchema.index({ joinCode: 1 }, { unique: true, partialFilterExpression: { joinCode: { $type: "string" } } });

// Join codes are unique across schools: sign-up looks them up before anyone is signed in (platformWide).
tenantScoped(classGroupSchema, { name: "ClassGroup" });

export type ClassGroup = InferSchemaType<typeof classGroupSchema>;
export type ClassGroupDocument = HydratedDocumentFromSchema<typeof classGroupSchema>;
export const ClassGroupModel = model("ClassGroup", classGroupSchema);
