// Wraps the Claude client so every response is metered: an AiUsage record,
// the month's running totals, and the school's allowance counters.
import type { Types } from "mongoose";
import { AiUsageModel, AiUsageMonthlyModel, type AiFeature } from "../db/models";
import type { ClaudeClient } from "../ai/item-agent";
import { chargeSchool, periodFor, release, reserve } from "./allowance";
import { PRICE_VERSION, priceResponse } from "./prices";

export type MeterContext = {
  schoolId: Types.ObjectId | null;
  timezone?: string;
  userId?: Types.ObjectId;
  /** Which feature a request is for. Question jobs make two kinds of call, told apart by their parameters. */
  feature: AiFeature | ((params: Record<string, unknown>) => AiFeature);
  jobId?: Types.ObjectId;
  attemptId?: Types.ObjectId;
  sample?: boolean;
  /** Called before each request with its model; throw to stop (e.g. the allowance ran out mid-job). */
  beforeCall?: (model: string) => Promise<void> | void;
  /** Called after each request with its cost. */
  afterCall?: (micros: number) => Promise<void> | void;
};

/** Thrown before a request when the school can't afford it. Callers keep the work already paid for. */
export class AllowanceExhaustedError extends Error {}

export async function recordUsage(ctx: MeterContext, params: Record<string, unknown>, response: { model?: string; stop_reason?: string | null; usage?: unknown }) {
  const requestedModel = String(params.model ?? "unknown");
  const priced = priceResponse(requestedModel, response as never);
  const feature = typeof ctx.feature === "function" ? ctx.feature(params) : ctx.feature;
  const period = periodFor(ctx.timezone);
  await AiUsageModel.create({
    school: ctx.schoolId ?? undefined,
    user: ctx.userId,
    feature,
    job: ctx.jobId,
    attempt: ctx.attemptId,
    requestedModel,
    servedModel: priced.servedModel,
    fallbackUsed: priced.fallbackUsed,
    stopReason: response.stop_reason ?? undefined,
    tokens: priced.tokens,
    costMicros: priced.costMicros,
    priceVersion: PRICE_VERSION,
    mode: "claude",
    period,
    sample: Boolean(ctx.sample),
  });
  await AiUsageMonthlyModel.updateOne(
    { school: ctx.schoolId ?? null, period, feature, model: priced.servedModel },
    {
      $inc: {
        calls: 1,
        fallbacks: priced.fallbackUsed ? 1 : 0,
        inputTokens: priced.tokens.input + priced.tokens.cacheWrite5m + priced.tokens.cacheWrite1h,
        outputTokens: priced.tokens.output,
        cacheReadTokens: priced.tokens.cacheRead,
        costMicros: priced.costMicros,
      },
    },
    { upsert: true },
  );
  if (ctx.schoolId) await chargeSchool(ctx.schoolId, priced.costMicros);
  await ctx.afterCall?.(priced.costMicros);
  return priced;
}

/** A Claude client whose every create/parse call is metered (and can be stopped by beforeCall). */
export function meteredClient(base: ClaudeClient, ctx: MeterContext): ClaudeClient {
  const messages = base.beta.messages;
  const wrap = <F extends (params: never, options?: never) => Promise<unknown>>(fn: F) =>
    (async (params: Record<string, unknown>, options?: unknown) => {
      await ctx.beforeCall?.(String(params.model ?? ""));
      const response = (await (fn as unknown as (p: unknown, o?: unknown) => Promise<{ model?: string; stop_reason?: string | null; usage?: unknown }>)(params, options));
      await recordUsage(ctx, params, response);
      return response;
    }) as unknown as F;
  return {
    beta: {
      ...base.beta,
      messages: {
        ...messages,
        create: wrap(messages.create.bind(messages)),
        parse: wrap(messages.parse.bind(messages)),
      },
    },
  } as unknown as ClaudeClient;
}

/**
 * A question job's budget: credits held when it starts, released as real
 * costs are charged, and the rest released when it ends. Before each Claude
 * call it checks the school can still afford one.
 */
export class JobBudget {
  private held: number;
  constructor(
    private schoolId: Types.ObjectId,
    reserved: number,
    private callEstimate: number,
  ) {
    this.held = reserved;
  }
  /** Before a Claude call: make sure the job holds enough for one more call, topping up the hold if the school has it. */
  async beforeCall() {
    if (this.held >= this.callEstimate) return;
    const need = this.callEstimate - this.held;
    if (!(await reserve(this.schoolId, need))) throw new AllowanceExhaustedError("AI allowance ran out");
    this.held += need;
  }
  /** After a call: its real cost has been charged, so free that much of the hold. */
  async afterCall(micros: number) {
    const freed = Math.min(this.held, micros);
    this.held -= freed;
    await release(this.schoolId, freed);
  }
  /** When the job ends: free whatever is still held. */
  async settle() {
    const rest = this.held;
    this.held = 0;
    await release(this.schoolId, rest);
  }
}
