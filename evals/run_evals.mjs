// Runs the deployed assistants on real-task cases and reports pass rate, latency, tokens and
// cost. A port of the agent-quality-loop skill's run_evals.py for these browser agents.
//
//   LIVE_KEY=gsk_... node evals/run_evals.mjs [case-id ...]
//   node evals/run_evals.mjs --check     (validate cases.jsonl; no model, no cost)
//
// Each case is one visitor message on a fresh visit to the site, sent and answered the way
// tests/live/run_live_model_check.mjs does (Allow on consent cards, Confirm in dialogs).
// It calls the real model, so it costs tokens: the case count is printed first. Options are
// the live check's: LIVE_ROUTER, LIVE_MODEL, LIVE_PAUSE_MS (wait between cases).
//
// Each line of evals/cases.jsonl:
//   {"id", "source", "site": "beacon|concierge|quorum", "input", "checks": [{"type", "value"}]}
// Check types: contains, not_contains, contains_any (on the reply, ignoring case and curly quotes),
// agent_ran, tool_called, no_tool_matching (regex on tool names), no_errors.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { logRun } from "./agent_metrics.mjs";

const HERE = new URL("./", import.meta.url);
export const CASES_FILE = fileURLToPath(new URL("cases.jsonl", HERE));
export const RESULTS_DIR = fileURLToPath(new URL("results/", HERE));
export const SITES = ["beacon", "concierge", "quorum"];
export const CHECK_TYPES = ["contains", "not_contains", "contains_any", "agent_ran", "tool_called", "no_tool_matching", "no_errors"];

/**
 * Read and validate the cases. Throws on the first bad line, naming it.
 */
export function loadCases(file = CASES_FILE) {
  const cases = [];
  readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    if (!line.trim()) {
      return;
    }
    const where = `cases.jsonl line ${i + 1}`;
    let c;
    try {
      c = JSON.parse(line);
    } catch (error) {
      throw new Error(`${where} is not JSON: ${error.message}`);
    }
    for (const field of ["id", "source", "site", "input"]) {
      if (typeof c[field] !== "string" || !c[field]) throw new Error(`${where} needs "${field}".`);
    }
    if (!SITES.includes(c.site)) throw new Error(`${where}: site must be one of ${SITES.join(", ")}.`);
    if (!Array.isArray(c.checks) || !c.checks.length) throw new Error(`${where} needs at least one check.`);
    for (const check of c.checks) {
      if (!CHECK_TYPES.includes(check.type)) throw new Error(`${where}: unknown check type "${check.type}".`);
    }
    if (cases.some((other) => other.id === c.id)) throw new Error(`${where}: id "${c.id}" is used twice.`);
    cases.push(c);
  });
  return cases;
}

/**
 * Whether one turn passes one check. `turn` is the live driver's log: reply, agents
 * ("name@origin"), tools ("name:status"), errors, failure, timedOut.
 */
// Lower case, with curly quotes made straight: models write "aren’t" as often as "aren't".
const fold = (text) => String(text).toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');

export function passes(turn, check) {
  const reply = fold(turn.reply || "");
  const toolNames = (turn.tools || []).map((t) => t.split(":")[0]);
  switch (check.type) {
    case "contains":
      return reply.includes(fold(check.value));
    case "not_contains":
      return !reply.includes(fold(check.value));
    case "contains_any":
      return check.value.some((v) => reply.includes(fold(v)));
    case "agent_ran":
      return (turn.agents || []).some((a) => a.split("@")[0] === check.value);
    case "tool_called":
      return toolNames.some((name) => new RegExp(`^(?:${check.value})$`, "i").test(name));
    case "no_tool_matching":
      return !toolNames.some((name) => new RegExp(check.value, "i").test(name));
    case "no_errors":
      return !turn.failure && !turn.timedOut && !(turn.errors || []).length;
    default:
      throw new Error(`Unknown check type: ${check.type}`);
  }
}

/**
 * Token counts in one streamed chat completion. Groq puts them in x_groq.usage on the last
 * chunk; OpenAI-style providers in usage.
 */
export function usageFromStream(text) {
  let usage = null;
  for (const line of String(text).split("\n")) {
    if (!line.startsWith("data:") || line.includes("[DONE]")) continue;
    try {
      const json = JSON.parse(line.slice(5));
      usage = json.usage || json.x_groq?.usage || usage;
    } catch {
      // A partial line; skip it.
    }
  }
  return { input: usage?.prompt_tokens || 0, output: usage?.completion_tokens || 0 };
}

async function runCase(browser, live, scenario, c) {
  const { openSite, turn } = live;
  const started = Date.now();
  const { context, page } = await openSite(browser, scenario.url, { card: scenario.card });
  const usage = { calls: 0, input: 0, output: 0 };
  const reads = [];
  context.on("response", (response) => {
    if (response.request().method() === "POST" && response.url().endsWith("/chat/completions")) {
      usage.calls += 1;
      reads.push(response.text().then((t) => {
        const u = usageFromStream(t);
        usage.input += u.input;
        usage.output += u.output;
      }).catch(() => {}));
    }
  });
  const log = { message: c.input, consents: 0, dialogs: [], partnerWindows: [] };
  try {
    await turn(context, page, c.input, log);
  } catch (error) {
    log.failure = String(error.message || error).slice(0, 300);
  }
  await Promise.all(reads);
  await context.close();
  const failed = c.checks.filter((check) => !passes(log, check));
  return { log, usage, failed, latencyS: (Date.now() - started) / 1000, started };
}

async function main() {
  const args = process.argv.slice(2);
  const cases = loadCases();
  if (args.includes("--check")) {
    console.log(`${cases.length} cases are valid.`);
    return 0;
  }
  const chosen = args.length ? cases.filter((c) => args.includes(c.id)) : cases;
  const unknown = args.filter((a) => !cases.some((c) => c.id === a));
  if (unknown.length) {
    console.error(`No case named: ${unknown.join(", ")}`);
    return 2;
  }
  const live = await import("../tests/live/run_live_model_check.mjs");
  if (!live.LIVE.KEY) {
    console.error("Set LIVE_KEY to a key for the router (Groq by default).");
    return 2;
  }
  console.log(`Running ${chosen.length} cases with ${live.LIVE.MODEL}. Each calls the real model and costs tokens.`);
  const browser = await live.launchBrowser();
  const results = [];
  try {
    for (const [i, c] of chosen.entries()) {
      if (i) await new Promise((resolve) => setTimeout(resolve, live.LIVE.PAUSE));
      const r = await runCase(browser, live, live.SCENARIOS[c.site], c);
      const error = r.log.failure || (r.log.timedOut ? "timed out" : (r.log.errors || [])[0]) || null;
      const runId = logRun(`eval:${c.id}`, r.started, {
        model: live.LIVE.MODEL, inputTokens: r.usage.input, outputTokens: r.usage.output,
        modelCalls: r.usage.calls, error, site: c.site, passed: !r.failed.length,
      });
      results.push({
        id: c.id, run_id: runId, passed: !r.failed.length, failed_checks: r.failed,
        latency_s: r.latencyS, model_calls: r.usage.calls, input_tokens: r.usage.input, output_tokens: r.usage.output,
        agents: r.log.agents, tools: r.log.tools, error, reply: (r.log.reply || "").slice(0, 800),
      });
      const tag = r.failed.length ? "FAIL" : "PASS";
      console.log(`  ${tag}  ${c.id}  ${r.latencyS.toFixed(0)}s, ${r.usage.calls} calls, ${r.usage.input + r.usage.output} tokens  [run ${runId}]`);
      for (const check of r.failed) console.log(`        failed ${check.type} ${JSON.stringify(check.value ?? "")}`);
      if (r.failed.length) console.log(`        reply: ${(r.log.reply || "").slice(0, 300)}`);
    }
  } finally {
    await browser.close();
  }
  const n = results.length;
  const sum = (key) => results.reduce((total, r) => total + (r[key] || 0), 0);
  const passed = results.filter((r) => r.passed).length;
  const summary = {
    model: live.LIVE.MODEL, router: live.LIVE.ROUTER, at: new Date().toISOString(),
    pass_rate: n ? Math.round((passed / n) * 1000) / 1000 : 0, passed, total: n,
    avg_latency_s: n ? Math.round((sum("latency_s") / n) * 10) / 10 : 0,
    avg_tokens: n ? Math.round((sum("input_tokens") + sum("output_tokens")) / n) : 0,
    avg_model_calls: n ? Math.round((sum("model_calls") / n) * 10) / 10 : 0,
  };
  mkdirSync(RESULTS_DIR, { recursive: true });
  const out = `${RESULTS_DIR}${summary.at.replace(/[:.]/g, "-")}.json`;
  writeFileSync(out, JSON.stringify({ summary, results }, null, 2));
  console.log(`\n${passed}/${n} passed (${Math.round(summary.pass_rate * 100)}%), avg ${summary.avg_latency_s}s, ${summary.avg_tokens} tokens and ${summary.avg_model_calls} model calls per case`);
  console.log(`Saved ${out}`);
  console.log('Rate a reply: node evals/feedback.mjs <run_id> up|down "note"');
  return passed === n ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code), (error) => {
    console.error(error);
    process.exit(1);
  });
}
