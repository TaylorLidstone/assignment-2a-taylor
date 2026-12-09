// Claude list prices, used to work out what each AI request cost. Update
// PRICE_VERSION whenever a price changes; every usage record stores it.
// US$ per million tokens. Cache reads ~0.05-0.1x input; cache writes 1.25x
// input (5-minute) or 2x input (1-hour).
export const PRICE_VERSION = "2026-11";

type Price = { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number };

const price = (input: number, output: number, cacheRead: number): Price => ({ input, output, cacheRead, cacheWrite5m: input * 1.25, cacheWrite1h: input * 2 });

export const PRICES: Record<string, Price> = {
  "claude-opus-5-5": price(4, 20, 0.2),
  "claude-sonnet-5-5": price(2, 10, 0.1),
  // Models a refusal fallback can land on, and other models AI_MODEL may name.
  "claude-opus-5": price(5, 25, 0.5),
  "claude-opus-4-8": price(5, 25, 0.5),
  "claude-sonnet-5": price(2, 10, 0.2),
  "claude-haiku-5-5": price(0.1, 0.5, 0.01),
  "claude-fable-5-2": price(8, 40, 0.2),
  "claude-fable-5-1": price(10, 50, 0.25),
};

/** Unknown models are priced at the most expensive row (and logged), so costs are never under-counted. */
function priceFor(model: string): Price {
  const known = PRICES[model];
  if (known) return known;
  console.warn(`[billing] No price for model "${model}"; charging the highest rate. Add it to server/billing/prices.ts.`);
  return Object.values(PRICES).reduce((a, b) => (a.output >= b.output ? a : b));
}

export type TokenCounts = { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number };

/** Cost in millionths of a US dollar (rounded up). */
export function costMicros(model: string, tokens: TokenCounts): number {
  const p = priceFor(model);
  // tokens × (US$ per million tokens) = millionths of a dollar
  const micros = tokens.input * p.input + tokens.output * p.output + tokens.cacheRead * p.cacheRead + tokens.cacheWrite5m * p.cacheWrite5m + tokens.cacheWrite1h * p.cacheWrite1h;
  return Math.ceil(micros);
}

type UsageLike = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null;
  iterations?: unknown;
};

export function tokensOf(usage: UsageLike | null | undefined): TokenCounts {
  const write1h = usage?.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const write5m = usage?.cache_creation?.ephemeral_5m_input_tokens ?? Math.max(0, (usage?.cache_creation_input_tokens ?? 0) - write1h);
  return {
    input: usage?.input_tokens ?? 0,
    output: usage?.output_tokens ?? 0,
    cacheRead: usage?.cache_read_input_tokens ?? 0,
    cacheWrite5m: write5m,
    cacheWrite1h: write1h,
  };
}

/**
 * Prices one response. With a server-side refusal fallback, usage.iterations
 * lists each model's share; each share is priced at the model that produced it.
 */
export function priceResponse(requestedModel: string, response: { model?: string; usage?: UsageLike | null }) {
  const servedModel = response.model || requestedModel;
  const iterations = Array.isArray(response.usage?.iterations) ? (response.usage!.iterations as (UsageLike & { type?: string; model?: string })[]) : [];
  const fallbackUsed = iterations.some((it) => it?.type === "fallback_message");
  if (iterations.length > 0 && iterations.every((it) => typeof it === "object" && it !== null && ("input_tokens" in it || "output_tokens" in it))) {
    let micros = 0;
    const total: TokenCounts = { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 };
    for (const it of iterations) {
      const t = tokensOf(it);
      micros += costMicros(it.model || (it.type === "fallback_message" ? servedModel : requestedModel), t);
      for (const k of Object.keys(total) as (keyof TokenCounts)[]) total[k] += t[k];
    }
    return { servedModel, fallbackUsed, tokens: total, costMicros: micros };
  }
  const tokens = tokensOf(response.usage);
  return { servedModel, fallbackUsed, tokens, costMicros: costMicros(servedModel, tokens) };
}

/** 1 credit = US$0.01 of Claude cost = 10,000 micros. */
export const MICROS_PER_CREDIT = 10_000;
export const creditsToMicros = (credits: number) => Math.round(credits * MICROS_PER_CREDIT);
export const microsToCredits = (micros: number) => micros / MICROS_PER_CREDIT;
