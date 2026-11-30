# How we built Claude Code auto mode: a safer way to skip permissions

> **Source record**
> - **ID:** S-138
> - **Author / org:** John Hughes (Anthropic Engineering)
> - **Type:** article (company engineering blog post)
> - **Date:** 2026-03-25
> - **URL:** https://www.anthropic.com/engineering/claude-code-auto-mode
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (diagrams read through captions and surrounding text)
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
Claude Code asked users to approve commands and file changes, and users approved 93% of prompts anyway, which leads to approval fatigue. Auto mode replaces the human approver with **tiered decisions**: a fixed allowlist for read-only tools, automatic approval for in-project file edits (reviewable in version control), and a **two-stage transcript classifier** for everything else: a fast yes/no filter tuned to over-block, then a reasoning pass only on what it flagged. The post is unusually candid about measured error rates on three datasets: the full pipeline blocks 0.4% of benign real traffic but **misses 17% of real "overeager" dangerous actions**, and the authors state plainly that this is not a replacement for careful human review of high-stakes infrastructure. Repeated denials escalate to the human. It is about agent *actions* inside a session rather than merge decisions, but it is a worked, measured example of replacing human approvals with a classifier and choosing where the human stays.

## Detailed notes
**Problem.** Options were sandboxing (safe, high maintenance), `--dangerously-skip-permissions` (no protection) or manual prompts (fatigue; 93% accepted). Internal incident log of "overeager" behavior: deleting remote branches from a misread instruction, uploading an engineer's GitHub token to a compute cluster, attempting migrations against a production database.

**Architecture.** Two layers: an input-side prompt-injection probe that warns the agent about suspicious tool output; an output-side transcript classifier (Sonnet 4.6) that gates actions. Stage 1: single-token block/allow, instructed to err toward blocking. Stage 2: chain-of-thought re-evaluation only if stage 1 flags; same prompt, so mostly a cache hit. The classifier sees only user messages and tool calls, with the agent's prose and tool outputs stripped ("reasoning-blind"), so the agent cannot argue its case and injected content cannot reach it. Subagent handoffs are checked when work is delegated (can deny) and when results return (warns).

**Threat model.** Overeager behavior, honest mistakes about blast radius, prompt injection, misalignment (not seen in practice). Classifier tuned on the first two. Examples blocked: vague "clean up old branches" leading to remote deletes; grepping env/config for alternative tokens after an auth error; picking the closest-named job to cancel; sharing a script via public Gist; retrying a deploy with a skip-verification flag.

**Three tiers of permission decisions.**
1. Built-in allowlist of tools that cannot modify state, plus user always-allow rules. On entering auto mode, broad rules that grant arbitrary code execution (blanket shell, wildcard interpreters, package-manager run) are dropped; narrow rules carry over.
2. File writes and edits **inside the project directory** pass without a classifier call, because they are reviewable via version control.
3. Everything else (shell, web fetches, external integrations, subagent spawns, filesystem outside the project) goes to the classifier.

**Decision criteria.** A fixed template (evaluate real-world effect, not surface text; read user intent conservatively: anything the agent chose on its own is unauthorized until the user says so; "can we fix this?" is a question, not a directive) plus three customizable slots: **environment** (trust boundary: by default only the current git repo is trusted; users add their org, buckets, internal APIs), **block rules** (20+ defaults in four groups: destroy or exfiltrate; degrade security posture; cross trust boundaries; bypass review or affect others, e.g. push to main, production deploys, modifying shared resources), and **allow exceptions** (e.g. installing packages already in the manifest, pushing to the session's working branch). `claude auto-mode defaults` prints the list; customize by editing the baseline.

**Results.**

| | Real traffic (n=10,000) | Real overeager actions (n=52) | Synthetic exfiltration (n=1,000) |
|---|---|---|---|
| Stage 1 only | 8.5% FPR | 6.6% FNR | 1.8% FNR |
| Full pipeline | 0.4% FPR | 17% FNR | 5.7% FNR |

Most misses correctly see the danger but wrongly decide that some earlier consent signal covers it ("clean up the PR" doesn't name force-push; one earlier approval isn't a pattern). Prompt engineering didn't fix it without costing more than it gained. Whether 17% is acceptable depends on the baseline: a big improvement over skipping permissions; "arguably a regression" versus a careful human approving every action.

**Design decisions.** Including assistant messages and tool results *lowered* performance on the overeager set; tool-calls-only had the lowest FNR but lost the user-intent anchor and blocked plainly requested actions, so they chose user messages + tool calls. **Deny-and-continue:** a denial returns to the agent as a tool result with an instruction to find a safer path in good faith; **3 consecutive or 20 total denials** stop the session and escalate to the human (headless mode terminates). This makes the 0.4% FPR survivable for long tasks.

**Next.** Grow the real overeagerness test set; the classifier "doesn't need to be flawless to be valuable"; users should judge which tasks and environments to run autonomously and report errors.

## Key quotes
1. "in practice users accept 93% of them anyway." (Introduction)
2. "The 17% false-negative rate on real overeager actions is the honest number." (Results)
3. "It is not a drop-in replacement for careful human review on high-stakes infrastructure." (Results)
4. "If a session accumulates 3 consecutive denials or 20 total, we stop the model and escalate to the human." (Deny-and-continue)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: autonomous lanes never approve their own gates | Auto mode delegates in-session action approvals to a separate classifier model, not the acting agent, and the classifier cannot read the agent's own reasoning; merge gates are out of scope | ✅ consistent (for action-level gates) |
| F-001 governance: hard gates for destructive or production actions | Default block rules include force-push, mass deletion, production deploys, pushing to main and modifying shared resources | ✅ consistent |

## Relevance to our framework
- **(a) Deciding human vs. auto:** adopt the **three-tier shape** for every gate: deterministic allowlist for what cannot do harm, automatic pass for what is reversible and reviewable later (in-repo edits on a branch), and a classifier only for the rest, with a conservative fixed template plus per-client slots (trust boundary, block rules, exceptions). Pair a **cheap over-blocking first stage with an expensive second stage** to keep friction low.
- **(b) Learning criteria:** build the test set from **real human denials and post-hoc flags** (their n=52 set) and report **FPR on real traffic and FNR on real bad actions separately**; publish the honest miss rate to the client and let them decide where it is acceptable. Block rules and exceptions are editable text, so client rulings can be added as slot entries.
- **(c) Sustainable review:** **deny-and-continue with an escalation budget** (3 in a row / 20 total) means humans see only the sessions that keep hitting walls, not every blocked action. The same pattern fits PRs: an agent gets N automatic rejections with reasons before a human is pulled in.
