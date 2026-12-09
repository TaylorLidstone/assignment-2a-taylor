import { UserModel, type SchoolDocument } from "../db/models";
import { ApiError } from "../api/data";

/** Active students in a school. */
export function activeStudents(schoolId: SchoolDocument["_id"]) {
  return UserModel.countDocuments({ school: schoolId, role: "student", status: "active" });
}

/**
 * A school pays per student: new student accounts stop at the licensed seats
 * plus any grace seats. (Two sign-ups at the same instant can go one over;
 * sign-up is rate-limited.) Schools without a licence count (0) aren't limited.
 */
export async function assertSeatAvailable(school: SchoolDocument) {
  const licensed = school.subscription?.seatsLicensed ?? 0;
  if (!licensed) return;
  const limit = licensed + (school.subscription?.graceSeats ?? 0);
  if ((await activeStudents(school._id)) >= limit) {
    throw new ApiError(409, "seat_limit_reached", "Your school has used all its student places. Ask your teacher or school admin to contact Kanavoogle.");
  }
}
