// Tests the AI agents' Claude code paths with a scripted stand-in for the
// Claude client, so no API key or API credit is needed:
//
//   pnpm test:ai
//
// Needs MongoDB (pnpm db:up). Questions it saves use the subject below and
// are deleted at the start and end.
import "../scripts/load-env";
import { Types } from "mongoose";
import { connectToDatabase, disconnectFromDatabase } from "../db/connect";
import { AssessmentItemModel } from "../db/models";
import { generateItems, type ClaudeClient, type ItemRequest } from "../ai/item-agent";
import { draftFeedback, suggestMarks } from "../ai/marking-agent";
import { AiError, DEFAULT_MARKING_MODEL, DEFAULT_MODEL, FALLBACK, fallbackFor } from "../ai/provider";

const SUBJECT = "AI agent test (delete me)";
/** A made-up school id: everything this test saves belongs to it. */
const TEST_SCHOOL = new Types.ObjectId();
let passed = 0;
let failed = 0;
function check(name: string, ok: unknown, detail?: unknown) {
  if (ok) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.log(`  ✗ ${name}`, detail === undefined ? "" : JSON.stringify(detail).slice(0, 600));
  }
}

// ------------------------------------------------------------- scripted client

type Call = { kind: "create" | "parse"; params: Record<string, any> };
type Reply = Record<string, unknown>;

/** A stand-in for client.beta.messages that returns scripted replies in order and records each request. */
function scriptedClient(createReplies: Reply[], parseReplies: Reply[]) {
  const calls: Call[] = [];
  const client = {
    beta: {
      messages: {
        create: async (params: Record<string, unknown>) => {
          calls.push({ kind: "create", params: structuredClone(params) });
          const reply = createReplies.shift();
          if (!reply) throw new Error("scripted client: no create reply left");
          return reply;
        },
        parse: async (params: Record<string, unknown>) => {
          calls.push({ kind: "parse", params: structuredClone({ ...params, output_config: { ...(params.output_config as object), format: "(schema)" } }) });
          const reply = parseReplies.shift();
          if (!reply) throw new Error("scripted client: no parse reply left");
          return reply;
        },
      },
    },
  } as unknown as ClaudeClient;
  return { client, calls };
}

const usage = { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const toolUse = (id: string, name: string, input: Record<string, unknown>) => ({ type: "tool_use", id, name, input });
const turn = (content: unknown[], stop_reason = "tool_use") => ({ content, stop_reason, stop_details: null, usage });

const mc = (skill: string, complexity: number, prompt: string, correctOption = "B") => ({
  skill, complexity, type: "multiple_choice", prompt,
  options: ["The first option, which is wrong", "The second option, which is right", "The third option, also wrong", "The fourth option, wrong too"],
  correctOption, modelAnswer: "", rubric: "", points: 1,
});
const sr = (skill: string, complexity: number, prompt: string) => ({
  skill, complexity, type: "short_response", prompt, options: [], correctOption: "",
  modelAnswer: "A clear answer naming two factors and a fair test.", rubric: "1 mark per factor (max 2). 1 mark for a fair test.", points: 3,
});
const verdict = (index: number, ok: boolean, issues: string[] = []) => ({
  index, passed: ok, answerKeyCorrect: ok, singleBestAnswer: ok, skillAlignment: ok ? "strong" : "weak",
  complexityEstimate: 2, ageAppropriate: true, issues, suggestedFix: ok ? "" : "Make option C clearly wrong.",
});

// ------------------------------------------------------------- tests

await connectToDatabase();
await AssessmentItemModel.deleteMany({ school: TEST_SCHOOL, subject: SUBJECT });
const teacher = new Types.ObjectId();
const steps: string[] = [];
const log = (actor: string, text: string) => void steps.push(`${actor}: ${text}`);

console.log("\nQuestion generator: author agent, validator agent and one revision");
{
  const request: ItemRequest = { school: TEST_SCHOOL, subject: SUBJECT, targets: [{ skill: "critical-thinking", complexity: 2, count: 2 }, { skill: "creativity", complexity: 3, count: 1 }], types: "mixed", yearLevel: 9, topic: "the school fete" };
  const thinking = { type: "thinking", thinking: "", signature: "sig-1" };
  const { client, calls } = scriptedClient(
    [
      // 1: look at the bank and check a draft for duplicates
      turn([thinking, toolUse("t1", "search_item_bank", { skill: "critical-thinking", complexity: 2 }), toolUse("t2", "check_similarity", { prompt: "Which claim about the fete raffle needs the most evidence?" })]),
      // 2: one submission with a bad answer key (rejected), one good
      turn([toolUse("t3", "submit_item", mc("critical-thinking", 2, "Which claim about the fete raffle needs the most evidence before you believe it?", "Z")), toolUse("t4", "submit_item", mc("critical-thinking", 2, "Which claim about the fete raffle needs the most evidence before you believe it?"))]),
      // 3: the other two
      turn([toolUse("t5", "submit_item", mc("critical-thinking", 2, "A stallholder says their cakes sold out because of a new sign. What should you check first?")), toolUse("t6", "submit_item", sr("creativity", 3, "Suggest two new ways to raise money at the fete without selling food, and explain how you would test one."))]),
      // 4: the revision of the question that failed review
      turn([toolUse("t7", "submit_item", mc("critical-thinking", 2, "Someone claims the fete made more money because the weather was good. What evidence would test this claim?"))]),
    ],
    [
      { parsed_output: { verdicts: [verdict(0, true), verdict(1, false, ["Option C could also be correct."]), verdict(2, true)] }, stop_reason: "end_turn", stop_details: null, usage },
      { parsed_output: { verdicts: [verdict(0, true)] }, stop_reason: "end_turn", stop_details: null, usage },
    ],
  );

  const result = await generateItems({ request, requestedBy: teacher, log, mode: "claude", client });
  const creates = calls.filter((c) => c.kind === "create");
  const parses = calls.filter((c) => c.kind === "parse");

  check("3 questions queued for review after one revision", result.queued.length === 3 && result.drafts.length === 0, result);
  const saved = await AssessmentItemModel.find({ school: TEST_SCHOOL, subject: SUBJECT }).select("+answer").lean();
  check("saved as pending_review, source ai, with the validator's result", saved.length === 3 && saved.every((i) => i.status === "pending_review" && i.source === "ai" && i.generation?.validation?.passed === true && i.generation?.model === DEFAULT_MODEL), saved.map((i) => [i.status, i.source, i.generation?.model]));
  check("the revised question replaced the one that failed", saved.some((i) => i.prompt.startsWith("Someone claims the fete")) && !saved.some((i) => i.prompt.startsWith("A stallholder")), saved.map((i) => i.prompt.slice(0, 30)));
  check("short-response question kept its model answer and guide", saved.some((i) => i.type === "short_response" && i.answer?.modelAnswer && i.answer?.rubric));

  const firstToolResults = creates[1].params.messages.at(-1).content;
  check("bank searched and similarity checked (tool results returned)", firstToolResults.length === 2 && firstToolResults.every((r: any) => r.type === "tool_result" && !r.is_error), firstToolResults);
  const secondToolResults = creates[2].params.messages.at(-1).content;
  check("bad answer key sent back to the model as an error", secondToolResults[0].is_error === true && /correctOption/.test(secondToolResults[0].content) && !secondToolResults[1].is_error, secondToolResults);
  const echoed = creates[1].params.messages[1];
  check("assistant turns passed back unchanged (thinking block kept)", echoed.role === "assistant" && echoed.content.length === 3 && JSON.stringify(echoed.content[0]) === JSON.stringify(thinking) && echoed.content[1].id === "t1" && echoed.content[2].id === "t2", echoed);
  check("history only grows (earlier turns never edited)", JSON.stringify(creates[2].params.messages.slice(0, 3)) === JSON.stringify(creates[1].params.messages));

  const a = creates[0].params;
  check("author: refusal fallback sent", a.fallbacks === "default" && a.betas?.includes("server-side-fallback-2026-07-01"), { fallbacks: a.fallbacks, betas: a.betas });
  check("author: effort high, tool_choice auto, strict tools", a.output_config?.effort === "high" && a.tool_choice?.type === "auto" && a.tools.every((t: any) => t.strict === true && t.input_schema.additionalProperties === false));
  check("author: no thinking or sampling parameters sent", a.thinking === undefined && a.temperature === undefined && a.top_p === undefined);
  check("author: system prompt and conversation cached", a.system[0].cache_control?.type === "ephemeral" && a.cache_control?.type === "ephemeral");
  check("author: model is the default", a.model === DEFAULT_MODEL, a.model);

  const v = parses[0].params;
  check("validator sees only the finished questions", v.messages.length === 1 && typeof v.messages[0].content === "string" && !v.messages[0].content.includes("tool_use") && v.messages[0].content.includes("Key: B"));
  check("validator: structured output, effort high, fallback", v.output_config?.format && v.output_config?.effort === "high" && v.fallbacks === "default");
  check("revision brief includes the reviewer's issues", creates[3].params.messages[0].content.includes("Option C could also be correct."));
  check("usage tallied across all calls", result.usage.inputTokens === 600 && result.usage.outputTokens === 300, result.usage);
  check("steps logged for the live timeline", steps.some((s) => s.startsWith("author: Read")) && steps.some((s) => s.startsWith("validator: Question 2 failed")) && steps.some((s) => s.includes("now passes")), steps);
}

console.log("\nQuestion generator: a turn with no tool call, refusals and cut-off answers");
{
  const request: ItemRequest = { school: TEST_SCHOOL, subject: SUBJECT, targets: [{ skill: "research", complexity: 1, count: 1 }], types: "multiple_choice" };
  const { client, calls } = scriptedClient(
    [turn([{ type: "text", text: "I'll write it now." }], "end_turn"), turn([toolUse("n1", "submit_item", mc("research", 1, "Which source is best for checking the date of a local council election?"))])],
    [{ parsed_output: { verdicts: [verdict(0, true)] }, stop_reason: "end_turn", stop_details: null, usage }],
  );
  const result = await generateItems({ request, requestedBy: teacher, log, mode: "claude", client });
  const second = calls[1].params.messages;
  check("a turn without a tool call gets a 'please continue' nudge", result.queued.length === 1 && second.at(-1).role === "user" && /Please continue/.test(second.at(-1).content), second.at(-1));

  for (const [stop, pattern] of [["refusal", /declined/], ["max_tokens", /cut off/]] as const) {
    const scripted = scriptedClient([turn([], stop)], []);
    let error: unknown = null;
    try {
      await generateItems({ request, requestedBy: teacher, log, mode: "claude", client: scripted.client });
    } catch (e) {
      error = e;
    }
    check(`stop_reason ${stop} → a plain-words error`, error instanceof AiError && pattern.test(error.message), String(error));
  }
}

console.log("\nFallback only for models that support it");
{
  check("sent for the default model", fallbackFor(DEFAULT_MODEL) === FALLBACK);
  check("left out for a model without it (Haiku)", Object.keys(fallbackFor("claude-haiku-5-5")).length === 0);
  const previous = process.env.AI_MARKING_MODEL;
  process.env.AI_MARKING_MODEL = "claude-haiku-5-5";
  const { client, calls } = scriptedClient([], [{ parsed_output: { feedback: "Well done." }, stop_reason: "end_turn", stop_details: null, usage }]);
  await draftFeedback({ assessment: "Check-in", percent: 70, skills: [], questions: [] }, "claude", client);
  check("a Haiku request carries no fallbacks or betas", calls[0].params.model === "claude-haiku-5-5" && calls[0].params.fallbacks === undefined && calls[0].params.betas === undefined, calls[0].params);
  if (previous === undefined) delete process.env.AI_MARKING_MODEL;
  else process.env.AI_MARKING_MODEL = previous;
}

console.log("\nMarking suggestions and feedback drafts");
{
  const questions = [
    { itemId: "q1", skill: "Research", prompt: "Give three checks for a trustworthy website.", modelAnswer: "Author, evidence, date.", rubric: "1 mark per check (max 3).", maxPoints: 3, answer: "Who wrote it, whether it cites evidence and how recent it is." },
    { itemId: "q2", skill: "Creativity", prompt: "Suggest two ideas.", modelAnswer: "Two ideas.", rubric: "1 mark per idea.", maxPoints: 2, answer: "One idea." },
    { itemId: "q3", skill: "Collaboration", prompt: "Describe a time...", modelAnswer: "...", rubric: "...", maxPoints: 3, answer: "   " },
  ];
  const { client, calls } = scriptedClient([], [
    { parsed_output: { suggestions: [{ itemId: "q1", points: 2.3, rationale: "Two checks named.", confidence: "high" }, { itemId: "q2", points: 7, rationale: "One idea.", confidence: "medium" }] }, stop_reason: "end_turn", stop_details: null, usage },
    { parsed_output: { feedback: "  You explained your checks clearly. Next, add a third.  " }, stop_reason: "end_turn", stop_details: null, usage },
  ]);
  const marks = await suggestMarks(questions, "claude", client);
  const byId = Object.fromEntries(marks.map((m) => [m.itemId, m]));
  check("marks rounded to half marks and kept within the maximum", byId.q1.points === 2.5 && byId.q2.points === 2, marks);
  check("a blank answer gets 0 without being sent to the AI", byId.q3.points === 0 && !calls[0].params.messages[0].content.includes("q3"));
  check("marking: effort medium, structured output, fallback", calls[0].params.output_config.effort === "medium" && calls[0].params.output_config.format && calls[0].params.fallbacks === "default");
  check("marking uses the marking model (Sonnet by default)", calls[0].params.model === DEFAULT_MARKING_MODEL && DEFAULT_MARKING_MODEL === "claude-sonnet-5-5", calls[0].params.model);
  const feedback = await draftFeedback({ assessment: "Check-in", percent: 72, skills: [{ skill: "Research", percent: 80 }], questions: [{ skill: "Research", prompt: "Give three checks.", answer: "Author and date.", points: 2, maxPoints: 3 }] }, "claude", client);
  check("feedback draft returned, trimmed", feedback === "You explained your checks clearly. Next, add a third.", feedback);
  check("feedback: effort low, room for the answer", calls[1].params.output_config.effort === "low" && calls[1].params.max_tokens >= 16000);

  const refused = scriptedClient([], [{ parsed_output: null, stop_reason: "refusal", stop_details: { category: null }, usage }]);
  let error: unknown = null;
  try {
    await suggestMarks(questions, "claude", refused.client);
  } catch (e) {
    error = e;
  }
  check("a refused marking request → a plain-words error", error instanceof AiError, String(error));
}

await AssessmentItemModel.deleteMany({ school: TEST_SCHOOL, subject: SUBJECT });
await disconnectFromDatabase();
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
