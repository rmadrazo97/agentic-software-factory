# Cursor Bugbot: findings, severity, review limits, Autofix modes and loop caps, rules and acceptance analytics (+ "Closing the code review loop with Bugbot Autofix")

> **Source record**
> - **ID:** S-279
> - **Author / org:** Cursor (Anysphere); blog post by Jon Kaplan
> - **Type:** platform/repository (official product documentation) + article
> - **Date:** docs unknown (living docs, retrieved 2026-11-29); blog post 2026-02-26
> - **URL:** https://cursor.com/docs/bugbot (read as https://cursor.com/docs/bugbot.md) (+ https://cursor.com/blog/bugbot-autofix)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read
> - **Cited in:** —
> - **Agenda:** Q25
> - **Content policy:** notes only (copyrighted)

## Summary
Bugbot is a review agent whose output is *findings* (bugs, security and quality issues) on pull requests, and with Autofix it turns its own findings into code by spawning cloud agents. It is a good model of a reviewer that raises work inside an existing change rather than opening new tickets. Noise and volume controls are explicit: PRs above a size limit are skipped with a request to split; reviews of bot-authored PRs are capped per team; findings are neutral (non-blocking) by default; Autofix defaults to a new branch and is capped at 3 attempts per PR when it commits to the existing branch; and the repo config is read from the base branch so a PR cannot loosen its own review. Rules carry acceptance-rate analytics, and Cursor reports a resolution rate that rose from 52% to 76% as it tuned for "bugs that get fixed".

## Detailed notes

**What it raises and with what evidence**
- Reviews PR diffs on every update (or once per PR, or only on `cursor review` / `bugbot run`) and leaves comments with an explanation and a fix suggestion, plus "Fix in Cursor" / "Fix in Web" links.
- Reads existing PR comments (top-level and inline) to **avoid duplicate suggestions** and build on earlier feedback. Incremental review (default) looks only at changes since its last review.
- Findings carry a **severity** (the analytics API shows `high`, `medium`), a resolution status, file/line locations, and a cost per review.
- Optional PR summary with a risk score (`prSummary.riskScore`).

**Volume limits**
- PRs over the default review-size limit (changed lines and diff characters) are skipped; Bugbot comments asking to split the change, and no usage is recorded. Generated files (`linguist-generated`) don't count.
- **Bot-authored PRs:** a per-team cap on how many reviews run on PRs opened by bot accounts; every review counts, including repeats. Bugbot also ignores `cursor review` commands posted by bots or GitHub Apps.
- Public repos: a team switch decides whether automatic reviews cover outside contributors and bots (off by default for teams created since 2026-10-22).
- Effort levels (low/default/high/"smart") trade cost against bugs found; "smart" picks the level from team instructions and the PR's title, author, repo and diff.
- API: triggering reviews is rate limited (30/min per team; 10/min for dry runs). **Dry-run** mode runs the full analysis and stores findings without posting anything to the PR.

**Gating and approval**
- Check statuses: `success` (no issues and no unresolved earlier findings), `neutral` (findings by default), `failure` only if the org enables fail-on-unresolved-issues. Requiring the check alone does not block merges.
- Config file `.cursor/config/bugbot.yaml` is read from the **base branch**, never the PR head; control edits to it with code review and CODEOWNERS. Precedence: author's personal overrides > repo file > team dashboard. `autofix.mode` in the file can **lower** the dashboard's Autofix mode but never raise it.
- Repos turned on by non-admins stay off until an admin approves a "Request access" email.

**Autofix (agent turns findings into fixes)**
- When findings are found, spawns a Cloud Agent (own VM) to analyse and fix, pushes to a new branch or the existing PR branch, and comments the result on the PR.
- Modes: Off / Create New Branch (recommended) / Commit to Existing Branch (**max 3 attempts per PR to prevent loops**). On stacked PRs it never pushes to your branch; the fix lands on a new branch and is applied with `@cursor push <sha>`.
- Needs paid usage; billed as Cloud Agent usage. The separate Autofix check only reports `success` or `neutral`.
- Blog: over 35% of Autofix changes are merged into the base PR; average issues found per run nearly doubled in six months while the resolution rate (bugs resolved by users before merge) rose from 52% to 76%. Next steps named: verifying its own findings, deep research on complex issues, and continuously scanning the codebase.

**Learning and rule analytics**
- Rules: team rules → project `.cursor/BUGBOT.md` (nested by path) → learned rules → manual rules; per-rule 30,000-character and combined 100,000-character caps; `verbose=true` shows which rules ran.
- Learned rules come from team activity on merged/closed PRs and `@cursor remember`; Cursor enables or disables rules as it learns.
- Each rule shows issues found, PRs reviewed, **accepted issues and acceptance rate**, which gives a measurable precision per rule.
- Example rules show the shape of a finding: blocking vs non-blocking "Bug", title, body, labels, assignment to the PR author, and auto-resolve when a TODO already references a tracked issue.

**Pre-push sync**
- `/review-bugbot` in the agent stores the patch ID of the reviewed diff; when the same diff later appears as a PR, Bugbot skips it and says it was already reviewed (dedupe across local and remote review).

## Key quotes
1. "Bugbot does not read the PR head version, so a PR cannot change how Bugbot reviews itself." (Docs, Repository config file)
2. "Requiring the status alone does not block merges on findings because findings default to `neutral`." (Docs, CI check statuses)
3. "max 3 attempts per PR to prevent loops" (Docs, Autofix configuration)
4. "Over 35% of Bugbot Autofix changes are merged into the base PR." (Blog)
5. "Bugbot Autofix is an early example of agents running automatically based on an event like PR creation." (Blog, What's next)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-006: a model can only push a change up to more review, never down | Repo config can lower Autofix mode but not raise it; config is read from the base branch | ✅ consistent (same "can only tighten" pattern) |
| F-003: the factory should fix its own review comments before a person sees them | Autofix pushes fixes for its own findings, capped at 3 attempts | ✅ confirmed, with a loop cap |

## Relevance to our framework
- **(a) What agents may raise:** reviewer agents raise *findings attached to the change under review*, not new backlog items. Each finding needs a title, explanation, location, severity and a suggested fix. Findings outside the PR's scope should go to the observer channel, not the PR.
- **(b) Dedupe and noise control:** read prior comments before posting; review incrementally; skip oversized PRs and ask to split; cap reviews of bot-authored PRs per team; and skip a diff that was already reviewed (patch ID). Track **acceptance rate per rule** and switch off rules that are not accepted (ties to I-020 shadow then promote; dry-run mode is a shadow mode).
- **(c) Prioritisation and budgets:** severity per finding, effort levels as a cost dial, and per-team caps on bot-triggered reviews. Budget autofix attempts (3 per PR).
- **(d) Human triage and approval:** findings are advisory (neutral) unless an admin makes them blocking; config is read from the protected base branch and can only tighten. A PR must never be able to change its own reviewer's rules.
- **(e) Routing into lanes and tiers:** autofix to a **new branch** by default (a proposal) rather than the author's branch; the PR author or reviewer pulls it in. For our lanes, reviewer-found fixes stay inside the same work item and lane as the PR; they do not create new items.
