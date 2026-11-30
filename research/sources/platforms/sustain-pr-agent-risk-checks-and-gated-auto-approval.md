# PR-Agent ("The Original Open-Source PR Reviewer"): review effort labels, deterministic risk checks, merge recommendation and gated auto-approval

> **Source record**
> - **ID:** S-145
> - **Author / org:** The PR Agent project (open source; originally Qodo's PR-Agent)
> - **Type:** platform/repository
> - **Date:** repository read at commit `1507afe` (2026-11-29)
> - **URL:** https://github.com/The-PR-Agent/pr-agent (cloned via github.com/qodo-ai/pr-agent, which resolved to this repository; docs at https://docs.pr-agent.ai/). Files read: `pr_agent/settings/configuration.toml` (`[pr_reviewer]`, `[pr_description]`), `docs/docs/commands/review.md` (labels, structural reach, deterministic risk checks, merge recommendation, gated auto-approval), `docs/docs/commands/describe.md` (overview, walkthrough, diagram)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the files listed; the Python implementation was not audited, so behavior is as documented
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (the repository is MIT-licensed, so fuller excerpts would be allowed; notes are kept for brevity)

## Summary
PR-Agent is a widely used open-source AI PR reviewer (`/describe`, `/review`, `/improve`). Its current configuration shows a careful design for **deciding how much human review a PR needs**. `/describe` writes the reviewer-facing summary, a per-file walkthrough and a diagram. `/review` adds a 1–5 "review effort" label, a security label, optional "priority files" for the human to read first, failure scenarios, and a **structural reach** row computed from build-graph facts. An opt-in **merge recommendation** (`no_concerns_found` / `needs_review` / `changes_required`) is computed mostly from **deterministic checks** that fail closed (CI green on the reviewed head, branch current, all-human authors, no sensitive paths or risky shapes, diff under a line cap); the model can only veto, never upgrade. Only a `no_concerns_found` verdict can trigger the host-only, off-by-default **gated auto-approval**, which is withdrawn on every new push.

## Detailed notes
**Reviewer-facing information.**
- `/describe`: PR title, type, summary, **file-by-file walkthrough** with short summaries, labels and (default on) a Mermaid flowchart of the change.
- `/review` (default fields): tests review, **estimated effort to review (1–5)**, security review, ticket compliance. Opt-in: overall score, "can be split" (suggests up to 3 sub-PRs), TODO scan, **risk assessment** (low/medium/high), **merge recommendation**, **failure modes** (up to three concrete scenarios: what breaks, where, trigger, how it would be detected, whether a test covers it; explicitly a guide for human review, not a gate), **priority files** ("the files a human reviewer should inspect first"), CI-artifact findings with verified quotes.
- Labels: `Review effort N/5` and `Possible security concern` by default. The docs suggest blocking merge on labels via a CI action; when an authorized user removes such a label, the override is recorded in the PR discussion.
- Noise control: max 6 findings by default, optional confidence threshold, persistent finding state across runs with a "since the last review" section (addressed / reappeared / still open / new).

**Structural reach (deterministic risk band).** A build-graph tool (Nx, Bazel, Gradle, Turborepo, or a bundled tree-sitter reverse-import script) writes a JSON file in CI. The review then shows a band computed without the model: wide reach (>25 projects) → at least Moderate; cross-domain → at least Moderate; any **sensitive domain** (e.g. auth, payments, secrets) → at least High; sensitive and wide → Critical. "A one-line auth change outranks a wide styling sweep." Size is deliberately excluded because the effort score covers it. The row never blocks a review if it can't be computed.

**Deterministic risk checks (on by default).** No model calls. Flags changes to `sensitive_paths` (default list: CI/CD workflows and actions, CODEOWNERS, the tool's own config, package manifests and lockfiles, Dockerfiles, Terraform/HCL, DB migrations), **risky diff shapes** (destructive SQL, auth/secrets keywords, cache invalidations, removed function signatures, removed config defaults, prompt-file changes, plus custom regexes) and deleted files. Custom regexes are host-only and time-limited. Clean PRs get no row at all.

**Merge recommendation.** Deterministic checks: CI passing on the reviewed head; head current with base; **all authors human** (bot or unlinked authors fail closed); no risk-check findings; changed lines ≤ `max_changed_lines` (default 100). Model inputs are veto-only (a `needs_review`/`changes_required` recommendation or `medium`/`high` risk blocks `no_concerns_found`). Any check that can't be evaluated fails closed. The verdict can be published as a SHA-scoped check (`PR Agent - Review`): `needs_review` is neutral (doesn't block), `changes_required` fails and blocks when required.

**Gated auto-approval.** Host-only (`config.enable_auto_approval`; a repo's `.pr_agent.toml` or a comment can't turn it on), off by default, and PR-Agent never merges. It approves the exact reviewed commit only if the verdict is `no_concerns_found`, both merge recommendation and risk level were produced, the review covered the whole PR (no incremental review, no filtered/truncated files, no failed parts) and finding state was saved. Every run first withdraws its previous approval; pushes, base-branch changes and (GitHub) reopens dismiss it. Required repo settings include "dismiss stale approvals on new commits". **Suggested rollout:** publish the verdict status first and verify it on representative PRs, then enable approval for a limited scope or pilot, confirm dismissals work, monitor, expand gradually.

## Key quotes
1. "The model can only make the verdict more cautious" (review.md, Merge recommendation)
2. "If any deterministic check cannot be evaluated, the verdict fails closed." (review.md, Merge recommendation)
3. "A one-line auth change outranks a wide styling sweep." (review.md, Structural reach)
4. "These scenarios guide human review; they do not gate merging or prove that the PR is safe." (review.md, configuration table, `require_failure_modes`)
5. "`enable_auto_approval` is host-only: a repository `.pr_agent.toml` or a comment argument cannot turn it on." (review.md, Gated auto-approval)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003 / I-011: CI and path rules set the tier; AI may approve the lowest tier; sensitive paths need humans | Exactly this structure: deterministic path/shape/size/CI checks set the ceiling, the model can only veto, and only the cleanest verdict may auto-approve | ✅ confirmed, with an open-source reference implementation |
| S-077 (Lethain): the approval skill can only approve or stay silent | PR-Agent's approval is withdrawn at the start of every run and re-granted only on a clean full review; otherwise it stays silent | ✅ consistent |
| F-003: the person who prompted a change can never be its only approver | Default merge-recommendation check requires all-human authors, so agent-authored (bot) PRs never reach `no_concerns_found` | ⚠️ stricter: out of the box PR-Agent never auto-approves bot-authored PRs |

## Relevance to our framework
- **(a) Deciding human vs. auto:** copy the **"deterministic ceiling, model veto only"** rule: hard, fail-closed checks (CI on the exact head, freshness, sensitive paths, risky diff shapes, size cap, structural reach/sensitivity band) decide the maximum lane a change can reach; the LLM can only push a PR toward more review. Approval is bound to a commit SHA and auto-withdrawn on push. Note the all-human-authors check: an agent-PR lane needs an explicit, separately governed policy rather than reusing a default built for human PRs.
- **(b) Learning criteria:** the label-override audit trail (who removed a "security concern" label and why) and persistent findings (addressed vs. dismissed) are the signals to tune `sensitive_paths`, risky shapes and the line cap per client. The documented rollout (publish verdict only → pilot → expand) is a ready-made calibration process.
- **(c) Keeping review sustainable:** give the human a **review brief**, not a diff: effort 1–5, risk band with the factor that set it, priority files to read first, up to three failure scenarios with detection/coverage, and a "since last review" delta. Clean reviews add no rows. The effort label also enables ordering a review queue by effort and risk.
