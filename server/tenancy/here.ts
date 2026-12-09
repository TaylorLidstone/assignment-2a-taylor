import type { Types } from "mongoose";
import { ApiError } from "../api/data";
import { contextSchool } from "./context";

/**
 * The school the current request (or background job) is working in, from the
 * request context. Throws if there is none. Use it in query filters:
 * `ItemModel.find({ school: here(), status: "approved" })`.
 */
export function here(): Types.ObjectId {
  const id = contextSchool();
  if (!id) throw new ApiError(400, "school_required", "Choose a school first");
  return id;
}
