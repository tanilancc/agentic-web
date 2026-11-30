// Record a thumbs up or down on a run, after reading its reply in run_evals' output.
//   node evals/feedback.mjs <run_id> up|down ["what was wrong or right"]
import { logFeedback } from "./agent_metrics.mjs";

const [runId, verdict, ...note] = process.argv.slice(2);
if (!runId || !["up", "down"].includes(verdict)) {
  console.error('Usage: node evals/feedback.mjs <run_id> up|down ["note"]');
  process.exit(2);
}
logFeedback(runId, verdict === "up", note.join(" "));
console.log(`Recorded ${verdict === "up" ? "👍" : "👎"} for ${runId}.`);
