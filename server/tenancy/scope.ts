// Helpers for keeping every request inside its school. Use these in routes
// instead of building school filters by hand.
import type { Request } from "express";
import type { Model, Types } from "mongoose";
import { ApiError } from "../api/data";
import { SchoolModel, type SchoolDocument } from "../db/models/school";

/** The school the request works in. Throws 400 when there is none (a Kanavoogle admin who hasn't picked a school). */
export function schoolIdOf(req: Request): Types.ObjectId {
  const id = req.tenant?.schoolId;
  if (!id) throw new ApiError(400, "school_required", "Choose a school first");
  return id;
}

/** `filter` limited to the request's school. */
export function inSchool<T extends Record<string, unknown>>(req: Request, filter?: T): T & { school: Types.ObjectId } {
  return { ...(filter ?? ({} as T)), school: schoolIdOf(req) };
}

/** The request's school document (loaded once per request). */
export async function schoolOf(req: Request): Promise<SchoolDocument> {
  const id = schoolIdOf(req);
  if (req.tenant?.school && String(req.tenant.school._id) === String(id)) return req.tenant.school;
  const school = await SchoolModel.findById(id);
  if (!school) throw new ApiError(404, "school_not_found", "School not found");
  if (req.tenant) req.tenant.school = school;
  return school;
}

/**
 * Finds a record by id inside the request's school. A record in another
 * school is treated as missing (404), so ids from other schools reveal nothing.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function findInSchool<M extends Model<any>>(model: M, id: unknown, req: Request): ReturnType<M["findOne"]> {
  return model.findOne({ _id: id, school: schoolIdOf(req) }) as ReturnType<M["findOne"]>;
}

/** Checks every id in `ids` is a record of `model` in `schoolId`; throws 400 naming `label` otherwise. */
export async function assertIdsInSchool<T>(model: Model<T>, ids: unknown[], schoolId: Types.ObjectId, label: string) {
  const unique = [...new Set(ids.map(String))];
  if (unique.length === 0) return;
  const found = await model.countDocuments({ _id: { $in: unique }, school: schoolId } as never);
  if (found !== unique.length) throw new ApiError(400, "not_in_school", `Some ${label} aren't in this school`);
}
