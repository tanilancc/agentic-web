// The eval harness itself, without a model: the cases are valid and cite where they came
// from, the checks decide as intended, token counts are read from both providers' streams,
// and a run and its feedback land in the logs.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { loadCases, passes, usageFromStream } from "../../evals/run_evals.mjs";

test("every case is valid, comes from a real task, and has a check", () => {
  const cases = loadCases();
  assert.ok(cases.length >= 5 && cases.length <= 20, `5 to 20 cases, not ${cases.length}`);
  for (const c of cases) {
    assert.match(c.source, /LESSONS\.md|Live run/, `${c.id} says where it came from`);
  }
});

test("each check type passes and fails as intended", () => {
  const turn = {
    reply: "Dogs are welcome in the Garden Room.",
    agents: ["concierge@https://oaw-concierge.pages.dev", "plan_auditor@https://oaw-quorum.pages.dev"],
    tools: ["tidewhistle_guesthouse:ok", "plan_trip:ok"],
    errors: [],
  };
  assert.ok(passes(turn, { type: "contains", value: "garden room" }));
  assert.ok(!passes(turn, { type: "not_contains", value: "GARDEN" }));
  assert.ok(passes(turn, { type: "contains_any", value: ["cats", "dogs are welcome"] }));
  assert.ok(passes({ reply: "Dogs aren\u2019t allowed." }, { type: "contains", value: "aren't allowed" }), "a curly apostrophe counts as a straight one");
  assert.ok(passes(turn, { type: "agent_ran", value: "plan_auditor" }));
  assert.ok(!passes(turn, { type: "agent_ran", value: "plan" }), "an agent name matches whole, not as a prefix");
  assert.ok(passes(turn, { type: "tool_called", value: "plan_trip" }));
  assert.ok(!passes(turn, { type: "tool_called", value: "plan" }));
  assert.ok(passes(turn, { type: "no_tool_matching", value: "pay|charge" }));
  assert.ok(!passes(turn, { type: "no_tool_matching", value: "guesthouse" }));
  assert.ok(passes(turn, { type: "no_errors" }));
  assert.ok(!passes({ ...turn, timedOut: true }, { type: "no_errors" }));
  assert.ok(!passes({ ...turn, errors: ["boom"] }, { type: "no_errors" }));
});

test("token counts are read from Groq's and OpenAI's streams", () => {
  const groq = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}],"x_groq":{"usage":{"prompt_tokens":2400,"completion_tokens":80}}}\n\ndata: [DONE]\n';
  const openai = 'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":3}}\n\ndata: [DONE]\n';
  assert.deepEqual(usageFromStream(groq), { input: 2400, output: 80 });
  assert.deepEqual(usageFromStream(openai), { input: 10, output: 3 });
  assert.deepEqual(usageFromStream("data: {not json"), { input: 0, output: 0 });
});

test("a run and its feedback are written to the logs", async () => {
  process.env.AGENT_LOG_DIR = mkdtempSync(path.join(tmpdir(), "agent-logs-"));
  const { logRun, logFeedback, costUsd } = await import("../../evals/agent_metrics.mjs");
  const runId = logRun("eval:test", Date.now() - 1500, { model: "m", inputTokens: 1000, outputTokens: 50 });
  logFeedback(runId, false, "listed the room twice");
  const run = JSON.parse(readFileSync(path.join(process.env.AGENT_LOG_DIR, "runs.jsonl"), "utf8"));
  const feedback = JSON.parse(readFileSync(path.join(process.env.AGENT_LOG_DIR, "feedback.jsonl"), "utf8"));
  assert.equal(run.run_id, runId);
  assert.equal(run.input_tokens, 1000);
  assert.ok(run.latency_s >= 1.5);
  assert.equal(run.cost_usd, null, "no price set, so no cost");
  assert.deepEqual({ ...feedback, ts: undefined }, { run_id: runId, ts: undefined, good: false, note: "listed the room twice" });
  assert.equal(costUsd(1_000_000, 1_000_000, { input: 0.15, output: 0.6 }), 0.75);
});
