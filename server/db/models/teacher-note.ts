import { Schema, model, type HydratedDocumentFromSchema, type InferSchemaType } from "../mongoose";
import { tenantScoped } from "../plugins/tenant-scoped";

/** A teacher's note on a student's progress (Individual Results screen). */
const teacherNoteSchema = new Schema(
  {
    /** The school this record belongs to. Every query must name it (see plugins/tenant-scoped.ts). */
    school: { type: Schema.Types.ObjectId, ref: "School", required: true, immutable: true },
    student: { type: Schema.Types.ObjectId, ref: "User", required: true },
    author: { type: Schema.Types.ObjectId, ref: "User", required: true },
    body: { type: String, required: true, trim: true, maxlength: 2_000 },
  },
  { timestamps: true },
);

teacherNoteSchema.index({ school: 1, student: 1, createdAt: -1 });

tenantScoped(teacherNoteSchema, { name: "TeacherNote" });

export type TeacherNote = InferSchemaType<typeof teacherNoteSchema>;
export type TeacherNoteDocument = HydratedDocumentFromSchema<typeof teacherNoteSchema>;
export const TeacherNoteModel = model("TeacherNote", teacherNoteSchema);
