// Per-run metrics and feedback, as JSON lines in logs/. Node's standard library only.
// A port of the agent-quality-loop skill's agent_metrics.py.
//
//   const runId = logRun("concierge", startMs, { model, inputTokens, outputTokens });
//   logFeedback(runId, false, "listed the room twice");
import { appendFileSync, mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The log folder, read on each write so AGENT_LOG_DIR can redirect it (as the tests do).
export const logDir = () => process.env.AGENT_LOG_DIR || fileURLToPath(new URL("../logs/", import.meta.url));

// USD per million tokens. Fill in from your provider's current pricing page for the model
// you run. Left as null, cost is not computed; tokens are still logged.
export const PRICE_PER_MTOK = { input: null, output: null };

function append(file, record) {
  mkdirSync(logDir(), { recursive: true });
  appendFileSync(path.join(logDir(), file), `${JSON.stringify(record)}\n`);
}

/**
 * The cost of a run in US dollars, or null when no price is set.
 */
export function costUsd(inputTokens, outputTokens, price = PRICE_PER_MTOK) {
  if (price.input == null || price.output == null) {
    return null;
  }
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}

/**
 * Append one run to logs/runs.jsonl.
 *
 * :param name: What ran, such as a site or an eval case.
 * :param startMs: Date.now() when the run started.
 * :param fields: model, inputTokens, outputTokens, modelCalls, error, and anything else to keep.
 * :return: The run's id, for logFeedback.
 */
export function logRun(name, startMs, { model = null, inputTokens = 0, outputTokens = 0, error = null, ...extra } = {}) {
  const runId = randomUUID().replace(/-/g, "").slice(0, 12);
  append("runs.jsonl", {
    run_id: runId,
    ts: new Date().toISOString(),
    name,
    model,
    latency_s: Math.round(Date.now() - startMs) / 1000,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cost_usd: costUsd(inputTokens, outputTokens),
    error,
    ...extra,
  });
  return runId;
}

/**
 * Record a person's thumbs up (good = true) or thumbs down on a run.
 */
export function logFeedback(runId, good, note = "") {
  append("feedback.jsonl", { run_id: runId, ts: new Date().toISOString(), good: Boolean(good), note });
}
