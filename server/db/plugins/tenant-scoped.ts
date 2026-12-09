import type { Query, Schema } from "../mongoose";
import { contextSchool } from "../../tenancy/context";

/**
 * Guards a school-owned collection: every query and update must name the
 * school it works in (`{ school: <id> }`, `$eq` or `$in`, at the top level or
 * in a top-level `$and`). A query without one throws, so a forgotten filter
 * fails loudly instead of showing one school's data to another.
 *
 * Deliberate platform-wide queries (sign-in by email, code lookups, ledger
 * sync, Kanavoogle dashboards) opt out with a reason:
 *
 *   UserModel.findOne({ email }).setOptions({ platformWide: "sign-in by email" })
 *
 * The guard also refuses a query for a different school than the request's.
 * TENANT_GUARD=warn logs instead of throwing (only for finding call sites;
 * ignored in production).
 */
type Filter = Record<string, unknown> | null | undefined;

const isId = (value: unknown): boolean =>
  (typeof value === "object" && value !== null && (value as { _bsontype?: string })._bsontype === "ObjectId") ||
  (typeof value === "string" && /^[a-f0-9]{24}$/i.test(value));

/** The school ids a filter is limited to, or null if it isn't limited. */
export function schoolsInFilter(filter: Filter): string[] | null {
  if (!filter || typeof filter !== "object") return null;
  if ("school" in filter) {
    const value = filter.school;
    if (isId(value)) return [String(value)];
    if (value && typeof value === "object") {
      const condition = value as { $eq?: unknown; $in?: unknown };
      if (isId(condition.$eq)) return [String(condition.$eq)];
      if (Array.isArray(condition.$in) && condition.$in.length > 0 && condition.$in.every(isId)) return condition.$in.map(String);
    }
    return null;
  }
  if (Array.isArray(filter.$and)) {
    for (const part of filter.$and as Filter[]) {
      const found = schoolsInFilter(part);
      if (found) return found;
    }
  }
  return null;
}

function violation(model: string, what: string) {
  const message = `[tenancy] ${model}: ${what}. Add { school } to the filter, or opt out with setOptions({ platformWide: "<reason>" }).`;
  // Never relaxed in production, whatever the setting says.
  if (process.env.TENANT_GUARD === "warn" && process.env.NODE_ENV !== "production") {
    console.warn(message);
    return;
  }
  throw new Error(message);
}

function check(model: string, filter: Filter, options: { platformWide?: unknown }) {
  if (options?.platformWide) return;
  const schools = schoolsInFilter(filter);
  if (!schools) return violation(model, "query has no school condition");
  const current = contextSchool();
  if (current && schools.some((id) => id !== String(current))) violation(model, "query names a different school from the request's");
}

const QUERY_OPS = [
  "find",
  "findOne",
  "countDocuments",
  "distinct",
  "updateOne",
  "updateMany",
  "deleteOne",
  "deleteMany",
  "findOneAndUpdate",
  "findOneAndDelete",
  "findOneAndReplace",
  "replaceOne",
] as const;

export function tenantScoped(schema: Schema, { name }: { name: string }): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const loose = schema as any;
  loose.pre(QUERY_OPS, function (this: Query<unknown, unknown>) {
    check(name, this.getFilter() as Filter, this.getOptions() as { platformWide?: unknown });
  });
  loose.pre("estimatedDocumentCount", function (this: Query<unknown, unknown>) {
    if (!(this.getOptions() as { platformWide?: unknown }).platformWide) violation(name, "estimatedDocumentCount counts every school");
  });
  loose.pre("aggregate", function (this: { pipeline(): Record<string, unknown>[]; options: { platformWide?: unknown } }) {
    if (this.options?.platformWide) return;
    const first = this.pipeline()[0] as { $match?: Filter } | undefined;
    check(name, first?.$match, {});
  });
}

/**
 * Query options for a deliberate platform-wide query, e.g.
 * `UserModel.updateOne(filter, update, platformWide("own account"))`.
 * Typed as {} so it fits every Mongoose options parameter.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export function platformWide(reason: string): {} {
  return { platformWide: reason };
}
