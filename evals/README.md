# Agent evals

Answers "did this change make the assistants better?" with numbers. It follows the
agent-quality-loop skill: real-task cases, per-run metrics, a feedback log and a measured
improve-and-re-run loop.

| File | What it is |
| --- | --- |
| `cases.jsonl` | The cases. Each is a real visitor message to Beacon, the Concierge or Quorum, from a live run or a failure in [`docs/LESSONS.md`](../docs/LESSONS.md), with deterministic checks. |
| `run_evals.mjs` | Runs the cases against the deployed sites with a real model, as the [live check](../tests/live/README.md) does. |
| `agent_metrics.mjs` | `logRun` and `logFeedback`: one JSON line per run in `logs/runs.jsonl` (latency, tokens, model calls, cost, error) and per rating in `logs/feedback.jsonl`. |
| `feedback.mjs` | Rates a run from the command line. |
| `results/` | One JSON file per eval run: the summary and every case's reply, agents and tools. |

`logs/` and `results/` are not committed: replies can repeat what a visitor typed.

## Run

```bash
node evals/run_evals.mjs --check
```

That only validates the cases, with no model and no cost. The unit test
`tests/evals/run_evals.test.mjs` does the same in the normal test run.

```bash
LIVE_KEY=gsk_... LIVE_PAUSE_MS=65000 node evals/run_evals.mjs
```

That runs every case. Name case ids to run only those. Each case is a fresh visit and one
message, and it calls the real model, so it costs tokens. Groq's free tier allows 8,000
tokens a minute, hence the minute's pause between cases. `LIVE_ROUTER` and `LIVE_MODEL`
pick another provider or model.

Each case prints its run id. To record what you thought of a reply:

```bash
node evals/feedback.mjs <run_id> down "said it didn't know about dogs"
```

Cost is `null` until you set `PRICE_PER_MTOK` in `agent_metrics.mjs` from your provider's
pricing page. Token counts are read from the provider's own responses, so they are always
logged.

## Check types

The first two lines of checks look at the assistant's final reply. They ignore case and
treat curly and straight quotes alike, since models write both.

- `contains`, `not_contains`: one phrase.
- `contains_any`: any of a list of phrases, for answers a model can word several ways.
- `agent_ran`: the named agent ran during the turn, on any site.
- `tool_called`, `no_tool_matching`: a regular expression on the names of the tools called.
- `no_errors`: the turn finished with no error and did not time out.

Prefer a check on agents and tools over one on wording: it tests what the assistant did.

## Improving an assistant

Never change a prompt, tool or model because it feels better.

1. **Baseline.** Run the evals and note the pass rate, time and tokens per case.
2. **Diagnose.** Read the failing cases and the 👎 entries in `logs/feedback.jsonl`, and
   group them by cause. Add each new real failure to `cases.jsonl` first.
3. **Change one thing,** and say which failure group it is for.
4. **Re-run**, after deploying the change (the cases run against the live sites).
5. **Keep it** only if the pass rate rises, or stays equal at lower cost or time, and no
   case that passed now fails. Otherwise revert it.
6. **Record it** in [`docs/DECISIONS.md`](../docs/DECISIONS.md) with the numbers before
   and after.

A model may propose a change; a person decides whether to apply it.

Keep the cases honest: eight cases and many tweaks will overfit them, so add fresh real
cases as visitors find new problems. A model's answers vary from run to run, so treat a
single failure as a reason to look, and re-run a case before concluding.
