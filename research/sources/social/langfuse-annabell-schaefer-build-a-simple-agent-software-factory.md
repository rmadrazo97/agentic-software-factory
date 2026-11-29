# Build a simple "agent software factory"

> **Source record**
> - **ID:** S-034
> - **Author / org:** Annabell Schäfer (@annabellschfr), Langfuse
> - **Type:** social post (X article) + companion blog article
> - **Date:** X article 2026-11-25. Companion Langfuse blog post 2026-11-24
> - **URL:** https://x.com/annabellschfr/status/2125652173312651327 (X article id 2125647869138939904, read via https://api.fxtwitter.com/annabellschfr/status/2125652173312651327). Companion: https://langfuse.com/blog/2026-11-24-simplest-software-factory-loop ("Build a simple 'software factory' loop for your agent")
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (all text and both embedded markdown code blocks; the five embedded images, i.e. the loop diagram, enriched-trace illustration, Secrets card screenshot, sample digest screenshot and cover, were not inspected)
> - **Cited in:** landscape/04 §2, landscape/06 (source matrix), deep-dives/observability-and-learning/production-tracing §1–§7, deep-dives/observability-and-learning/living-context-and-trace-sweeps §1–§3, deep-dives/agent-design/agent-specs-and-constitution §2 and §5, deep-dives/economics/roi-and-maintenance-economics §5, deep-dives/delivery-workflow/git-and-version-history (trace links in PRs)
> - **Content policy:** notes only (copyrighted). The two short template code blocks are paraphrased/summarized, not reproduced

## Summary
Schäfer proposes a smaller, high-ROI alternative to fully autonomous software factories: an "agent improver." This is a scheduled coding agent wired to an AI product's production traces (Langfuse) that sweeps production daily, brings the human a few clear issues plus 2–3 gray-area examples to judge, folds the human's verdicts into a living quality doc (`docs/agent-quality.md`), and opens PRs only after approval. The two levers are richer traces (topics, feedback signals, releases, prompt versions) rather than heavier bots, and "error analysis over time," i.e. daily taste calibration instead of one big upfront pass. Over time, reviewed traces graduate into a Langfuse Dataset, and an experiment must pass before a PR is opened. Note the scope: the "factory" here improves an *AI agent product* from its production traces, not a general SDLC.

## Detailed notes

**Framing**
- Many software-factory setups aim for fully autonomous feature delivery. A smaller start is an agent improver: a scheduled coding agent connected to Langfuse traces that sweeps production daily, calibrates taste on gray areas and turns approved fixes into PRs.
- The X version says they had seen a user doing this and it resonated, hence the write-up.

**Five parts of a minimal factory**
1. *Production traces:* full traces of what the agent did (prompts, tool calls, outputs), inspectable step by step by human and bot.
2. *A way to pick traces:* on day one the bot just samples recent traces. As volume grows, signals (errors, latency/cost spikes, topics, user feedback) narrow thousands of runs to a handful.
3. *A written sense of "good":* a short living doc of expectations and edge cases that starts tiny and grows from feedback.
4. *A scheduled sweep:* a daily routine that checks recent traces against the doc and reports clear issues plus gray areas.
5. *An agent that can act and verify:* repo access to update its written context from replies, run tests/experiments to validate fixes, and open PRs once approved.

**Lever 1: richer traces, simpler bot** (second in the blog version)
- People try to fix a "blind" bot with more prompts and sub-agents. The leverage is usually on the data side.
- Topics on traces show trends across thousands of runs (new intents, spikes, topics with higher error rates). Conversation signals and user feedback (disagreement, thumbs-down) catch silent failures. Releases, sessions, prompt versions and clean tool I/O let the bot trace a regression to the exact change.
- Punchline: you don't need a heavier bot, just richer traces.

**Lever 2: error analysis over time; calibrate taste daily**
- Classic error analysis (read a batch of traces and write down all failure modes upfront) works but stalls teams.
- Lightweight version: start with hard signals (errors, latency/cost spikes, tool loops) plus an open-ended sample, and tell the bot to bring 2–3 examples whenever it is unsure, updating its context daily from your feedback.
- False alarm → you explain why, and it updates its instructions so it doesn't flag the same thing tomorrow. Real issue → you greenlight and it opens a PR.

**Wiring it up with Langfuse and Grok Bot** (the author says the pattern works with any observability tool and scheduled coding agent)
1. Connect Langfuse (API keys; Grok Bot shows masked "Secrets" cards in chat) and install the Langfuse agent skill (`npx skills add langfuse/skills --skill "langfuse"`) so it queries traces, topics and scores via the Langfuse CLI. Connect GitHub (branches, PRs) and optionally Slack (digests). "Grok Bot" links to x.ai's "Grok Bot 1.0" announcement, so it is a real product reference.
2. Drop a starter spec `docs/agent-quality.md`. Template sections: *What to sweep (last 24h)* (telemetry anomalies with a sample threshold like p95 > 12s, token/cost spikes, repeated identical tool calls; new or spiking topics; optional conversation signals; an open-ended sample of 10–20 traces including error-free ones); *How to handle gray areas* (pull 2–3 trace links and ask; fold verdicts into rules); *What good looks like* (commented examples: check a policy tool before answering, ask clarifying questions, escalate out-of-scope requests); *Known non-issues*; *PR guardrails* (open as draft, link the production trace(s), never open without explicit approval, optionally run a configured eval command like `npm run eval:run` and include the before/after score delta).
   - Warning on spec bloat: daily updates for a month can make the doc long and contradictory. Prune rules periodically as recurring cases graduate into dataset items/experiments or automated tests.
3. Run one sweep and save it as a skill. The sweep prompt tells the agent to read the spec, run the sweep over 24h of traces, and say "All clear" and stop if nothing is worth flagging ("don't invent nitpicks"). Otherwise it posts a digest with (1) trending topics, (2) at most 3 clear issues with trace links, suspected root cause and proposed fix, (3) 2–3 gray areas, then waits. It updates the doc daily and only branches/opens a PR after approval.
   - The "All clear" exit ramp matters: without it an agent reviewing 10–20 traces daily invents nitpicks and causes alert fatigue. A sample digest shows direct links back to traces.
4. Schedule it: every weekday at 9:00 AM run the sweep for the last 24h and post it, "Never open a PR without my ok." Click Test once.

**Next step: daily reviews → dataset**
- Reviewed traces are the best raw material for an eval dataset. Add tricky edge cases, recurring failures and gray-area calls to a Langfuse Dataset.
- Loop: (1) save reviewed traces as dataset items, keeping the real input as-is; (2) edit the expected output as taste evolves, and update or prune items when the bar changes; (3) run an experiment before opening a PR. Update `docs/agent-quality.md` so the bot runs the experiment script (or CI does) and attaches a before/after score comparison to the PR.
- This closes the loop against regressions: today's fix must pass every case you cared about yesterday.
- Closing advice: start with traces, a daily sweep and 2–3 examples to judge; "simplicity rules."

**Differences between X and blog versions:** the blog version (Nov 24) orders the two levers the other way (error analysis first) and words a few sentences slightly differently ("many teams struggle to find time"). Otherwise the content, templates and steps match.

### The loop diagram (provided by you, 2026-11-29)
The article's workflow diagram, redrawn here as text (the original image is not committed because this repo is public):

```mermaid
flowchart LR
    WI["Written instructions<br/>(updated daily from feedback)"] -- reads --> SA
    LF["Langfuse<br/>(traces, signals & scores)"] -- reads --> SA
    SA["Scheduled agent, e.g. Grok Bot<br/>(daily issues + gray areas)"] --> HR{"Human review"}
    HR -- "False alarm or your call" --> AU["agent updates"] -.-> WI
    HR -- "Approved fix" --> EX["Run experiment (optional)<br/>Langfuse dataset check"]
    EX --> PR["Open PR<br/>(trace links + fix)"]
    PR -- "new traces" --> LF
```

**Reading it:** two inputs (the living spec and the traces) feed one scheduled agent. A single human gate splits the outcome: *rejections* update the written instructions (the dashed taste-calibration path), and *approvals* go through an optional regression experiment before a PR. The PR's effect shows up as new traces, closing the loop. This is the minimal shape of our **Learning plane** (F-001 §2).

### Discussion under the post (replies, 2026-11-26)
- **Paired eval cases (Javier, @AngleRelay):** when a gray-area failure goes into the eval set, also add a near-identical case where the behavior was *fine*, changing one fact between the two. Running both before merge shows the fix catches the failure without breaking the good case. *Worth adopting in our graduation protocol.*
- **Hard gates in code (Gerard Sans, @gerardsans):** links his post arguing that policy must be enforced in code (e.g. staged AST checks) that no agent can override, even after a human clicks "Approve". "Let the prompt explain a rule, never enforce one." *Supports our deterministic-first principle.*

> Text cross-checked on 2026-11-29 against a full copy you provided; the notes above match it.

## Key quotes
1. "A smaller, high-ROI starting point is an agent improver: a scheduled coding agent connected to your Langfuse traces that sweeps production daily, calibrates taste on gray areas, and turns approved fixes into PRs." (intro)
2. "You don't need a heavier bot to get better PRs. Just richer traces." (Lever 1)
3. "Whenever you're unsure whether a behavior is good or bad, bring me 2–3 examples to judge, and update your context daily with my feedback." (Lever 2)
4. "without it, an agent reviewing 10–20 traces every day will invent nitpicks just to fill the digest and create alert fatigue." (on the "All clear" exit ramp)
5. "a fix for today's failure has to pass every case you already cared about yesterday." (dataset loop)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Improver-agent loop: a scheduled agent (e.g. "Grok Bot") connected to Langfuse production traces (landscape/04 §2). Landscape/04's source card flags "Grok Bot" as a synthesis artifact | "Grok Bot" really is the scheduled coding agent used in the walkthrough (linked to x.ai's Grok Bot 1.0 announcement). It is not a synthesis artifact | ✅ confirmed (our reliability note is wrong on this point) |
| Five base elements: complete traces; trace selection by anomalies and feedback; written quality spec `docs/agent-quality.md`; daily sweep; verification-and-action agent | Same five parts, in the same order | ✅ confirmed |
| Gray-area calibration: agent shows 2–3 examples, and the human's answer updates `docs/agent-quality.md` | Yes | ✅ confirmed |
| Reviews graduate into Langfuse Datasets used to run experiments via SDK before any PR | Yes (experiment script or CI, before/after scores in the PR) | ✅ confirmed |
| "The original refers to an accompanying diagram that was not included" | The article has several images (loop diagram, digest screenshot, etc.) | ✅ consistent |
| Digest: trending topics, max 3 clear issues, 2–3 gray areas; "All clear" exit to avoid alert fatigue (living-context §2, agent-specs §5) | Yes, matches the sweep prompt | ✅ confirmed |
| PR guardrails: draft PRs, trace links in the PR, `npm run eval:run` with score delta (production-tracing §3, git-and-version-history) | Yes (the eval command is given as an optional example) | ✅ confirmed |
| Quote in economics §5: "Whenever you're unsure … bring 2–3 examples to judge, and update your context daily with my feedback." | Original: "bring **me** 2–3 examples to judge" | ✅ confirmed (minor wording) |
| Date "Nov 2026" (production-tracing §6) | X article 2026-11-25. Blog 2026-11-24 | ✅ confirmed |
| "Enriched traces … allow simple scheduled agents to replace heavy multi-agent swarms" (production-tracing §6) | Says people add "more prompts and sub-agents" and that richer traces beat a "heavier bot." "Multi-agent swarms" is our overstatement | ⚠️ differs (paraphrase stretched) |
| "Observation levels" and the Trace/Span/Generation/Score hierarchy attributed to this setup (production-tracing §1, §6, §7) | Not mentioned. These are general Langfuse product concepts, not part of this article | ❌ not in source |
| Rules crystallize into "deterministic AST linters" (agent-specs §5; living-context §3) | The article only says rules graduate into dataset items, experiments or automated tests. No linters | ❌ not in source (our extension) |
| A rule graduates once "validated across 3–5 instances" (agent-specs §6) | No such threshold | ❌ not in source |
| Section names "What Good Is" / "Known Non-Issues" | The template uses "What good looks like (grown from past reviews)" and "Known non-issues (don't flag again)" | ⚠️ minor wording |
| Langfuse Datasets used as "CI regression tests" / "Golden Evaluation Datasets" | Dataset plus experiment before PR "or run it in CI." "Golden" is our term | ✅ broadly consistent |

## Relevance to our framework
- **Learning / observability plane:** the cleanest minimal design for a trace→spec→dataset flywheel. Key parameters worth adopting: an explicit "All clear" exit, caps on findings (≤3 issues, 2–3 gray areas), human approval before any PR, and pruning the spec as cases graduate.
- **Scope caution:** the source targets improving an *LLM agent product* from production traces. Our docs generalize it to the whole factory (including the factory's own agents). That's reasonable, but it is our extrapolation.
- **Vendor neutrality:** the pattern is explicitly tool-agnostic ("works with any observability tool and scheduled coding agent"), which supports our OTel-neutral ADR. The Langfuse-specific parts are topics, scores, datasets/experiments and the CLI skill.
- **Data over agents:** the "enrich traces before adding sub-agents" principle is a useful design heuristic for our observer agents.
