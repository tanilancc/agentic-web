# Decisions

Changes to the assistants' prompts, tools or models, each with the eval numbers before and
after. How to run the evals and when to keep a change: [`evals/README.md`](../evals/README.md).

## 2026-11-30: Baseline

The first eval run, before any change measured this way. Model `openai/gpt-oss-120b` on
Groq's free tier, against the deployed sites.

| Measure | Value |
| --- | --- |
| Pass rate | 8 / 8 (100%) |
| Time per case | 24 s on average; 6 s to 99 s |
| Tokens per case | about 8,000 on average; 2,500 to 20,300 |
| Model calls per case | 4.1 on average; 1 to 11 |
| Cost | Not computed: no price set in `agent_metrics.mjs` |

Notes:

- The first run scored 7 / 8. The failure was in the check, not the assistant: it replied
  "regular dogs aren’t allowed on the Seal Rocks Cruise" with a curly apostrophe, and the
  check only matched a straight one. Text checks now treat both alike. The case passed on
  a re-run.
- The costliest case is Quorum's "would this order work?": 11 model calls and 20,000
  tokens in 99 s, because the question goes through the plan auditor and its checker
  (LESSONS.md 5). On Groq's free tier, 8,000 tokens a minute, a visitor waits through rate
  limits on this turn. It is the first place to look for a cheaper path that still keeps
  the checker in charge.
- Eight cases are few. Add a case whenever a visitor or a live run finds a new failure.
