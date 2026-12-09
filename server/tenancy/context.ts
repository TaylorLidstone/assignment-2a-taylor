// The school a request (or background job) is working in. Set once per
// request by resolveTenant; also kept in AsyncLocalStorage so background work
// started by the request, and the query guard, can see it.
import { AsyncLocalStorage } from "node:async_hooks";
import type { Types } from "mongoose";

export type TenantContext = { schoolId: Types.ObjectId | null };

export const tenantStore = new AsyncLocalStorage<TenantContext>();

/** The school the current request or job is working in, if any. */
export function contextSchool(): Types.ObjectId | null {
  return tenantStore.getStore()?.schoolId ?? null;
}

/** Runs fn with `schoolId` as the current school (scripts and background jobs). */
export function runInSchool<T>(schoolId: Types.ObjectId | null, fn: () => T): T {
  return tenantStore.run({ schoolId }, fn);
}
