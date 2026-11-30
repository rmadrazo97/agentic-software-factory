# A practical guide to shipping with Claude Code

> **Source record**
> - **ID:** S-015
> - **Author / org:** Addy Osmani (Anthropic, Claude Code team), published on the claude.dev blog
> - **Type:** article
> - **Date:** 2026-11-24 (category "Playbooks", 16 min read)
> - **URL:** https://claude.dev/blog/the-work-after-you-open-a-pr/ · also published as an X article (the link in your original source list; same guide, ~3,700 words, 2026-11-25): https://x.com/addyosmani/status/2125492213903978917 · (markdown version: https://claude.dev/blog/the-work-after-you-open-a-pr.md). Companion post also read for context: "How the Claude Code team does code review" (Osmani, Morgan Westlee Lunt, Qing Wang, 2026-10-15), https://claude.dev/blog/solving-code-review-at-anthropic/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (embedded figures/PNGs not inspected; all text, tables and code blocks read)
> - **Cited in:** landscape/04 §1, landscape/06 (source matrix row "A practical guide to shipping with Claude Code"), indirectly landscape/05 §2 (comprehension debt is a separate record: `addy-osmani-comprehension-debt.md`)
> - **Content policy:** notes only (copyrighted)

## Summary
The post is a hands-on playbook for handing the follow-up work after opening a pull request (failing CI, review comments, merge conflicts) to Claude Code. It walks through the three agents of the "Claude Ship" launch: Code Review (GA), PR Steward (beta) and Claude Approvals (beta). It also covers the local commands `/code-review`, `/ship` and `/steward`, the repo files that encode team rules (CLAUDE.md, REVIEW.md, verify and steward skills), and a staged rollout of a declarative approval policy in `.claude/approvals.yml`, from observe mode to enforcement. The recurring themes are that humans stay accountable for every change, that rule files are themselves governed, and that the local watch has trust limits. For us it is a concrete, production-grade reference design for the post-PR "verification and delivery" plane: risk-tiered approval as code, bounded retries with escalation, and agent-proof rule files.

## Detailed notes

**Intro / motivation**
- After a PR opens there are many small follow-up tasks (CI fails, review comments, conflicts after a main merge). Each one breaks the author's focus. On the Claude Code team an agent commonly does this, so the author often returns to a PR that has already been updated once.
- The post builds on two earlier posts: the team's code-review process and its verification approach.
- Audience: a developer or tech lead on GitHub *without* admin rights. You can start alone with a few commands and record what you learn in repo files. Admins are needed only for automated, team-wide agents.
- The human remains "the architect of the process": what to build, how, and the bar for merging.

**The post-PR process (three jobs, three agents)**
- Jobs: find issues, address issues, decide whether the change can merge.
- Claude Ship consists of three agents: **Code Review** (generally available), **PR Steward** (beta) and **Claude Approvals** (beta).
- `/ship` is a command you run in your own Claude Code session. It ships with the latest Claude Code and works before any admin enables the agents.
- Mapping table: find bugs → `/code-review` (your session); open a PR, review it and keep working on feedback → `/ship` (your session); look after an already-open PR → `/steward` (your session); do this across a team's PRs automatically → Claude Ship (Anthropic's cloud by default, set up by the team).

**On your own PRs: `/code-review`**
- Reviews the branch's commits plus uncommitted changes for correctness bugs.
- Variants: an effort level plus PR number (`/code-review high 1234`), `--fix` (apply findings to the working tree), `--comment` (post findings on the PR), `ultra` (deeper review in the cloud).
- Effort ranges from low to max. Low shows only the most confident findings; higher levels show more, including less certain ones. The last level is remembered.
- Caveats: `ultra` runs in the cloud, needs a claude.ai login and may be billed separately. `--fix` edits during a background review may not be caught by `/rewind`, so commit first. Local `/code-review` reads CLAUDE.md but **not** REVIEW.md.
- Advice: run it several times first to learn what it catches and what it gets wrong.

**`/ship` for your next PR**
- If no PR exists yet, it: (1) commits pending changes as if `git add -A` (respects .gitignore), creating a branch if needed and writing the commit message, with a notice and an Esc abort; (2) pushes and opens the PR as you; (3) runs `/code-review` unless that commit was already reviewed, and fixes findings it judges valid; (4) **watches the PR for up to seven days**, working on failing checks, conflicts and review comments, and exits when the PR is merged or closed.
- Run `git status` first because of the `add -A` behavior.
- It will **not** commit files whose names look like secrets, or rule-setting files (CLAUDE.md, REVIEW.md, anything under `.claude/` or `.github/`). Those must be committed by hand. In public repos it commits nothing for you.
- Options: effort level (`/ship high`), PR number (`/ship 41`), extra bots to read (`/ship +my-lint-bot`), `/ship stop`. By default it reads comments from you, people with write access and the Claude GitHub App. Comments from a named extra bot are treated as assertions to check against the code.

**Letting Claude watch the PR (operational and security constraints)**
- The watch runs as you, on your machine, on your quota. Closing the laptop stops it. It requires `gh auth login` and only watches PRs you opened.
- Outside auto mode, the watch stops at every permission prompt. It refuses to run in bypass-permissions mode. On Windows the watch does not start.
- It needs its own checkout (use a separate worktree if you continue working). It fails to start if the repo has PreToolUse or PermissionRequest hooks on Bash in `.claude/settings.json`, though the review still runs.
- It consumes model turns while you are away, so watch usage the first time.
- **Trust boundary:** the watch merges the base branch and runs your tests, so anyone who can land on the base branch can run commands on your machine. Only use it where you trust all such people.
- Claude is told never to merge, and Claude Code constrains the gh/git commands available in unattended turns (no direct merge, no force-push). The watch's commits exclude rule files (.github/, CODEOWNERS, CLAUDE.md, .claude/, git hooks).
- Residual risks: the test script runs under your credentials; typing a message mid-turn lifts the constraints for that turn; auto-merge can let a watch fix trigger a merge; git hooks do not apply to the watch's commits, so required checks belong in CI and branch rules. `/ship terms` shows the full terms.

**`/steward` for existing PRs**
- `/steward 41` runs only the watch part of `/ship` (no review first). Without a number it uses the current branch's PR. It takes the same `+bot` options and has the same caveats.
- It does not run locally if the PR already has the `Steward` label. Stop it with `/steward stop` or `/ship stop`. One watch per session.
- Not to be confused with **PR Steward**, the team service that runs as `claude[bot]` once an admin enables it.
- Good candidates: PRs with red checks or stuck in conflict loops. Bad candidates: PRs in the middle of a design debate ("that's your debate to settle").

**Escalation**
- The watch makes small changes and escalates bigger calls: redesign requests (new API, larger scope) and security issues it could not resolve.
- It **pushes at most 3 times for a given issue**, then reports the attempted solutions and escalates to the author. This mirrors the verification post: if the same check keeps failing after three rounds, the approach is probably wrong.

**In your repo: turning repetition into rule files**
- Signals: the same reviewer comment, setup instructions Claude keeps rediscovering, flaky checks.
- Where each kind of rule goes and who reads it: conventions → `CLAUDE.md` (Claude Code, local `/code-review`, Code Review, PR Steward); review rules → `REVIEW.md` (Code Review and PR Steward, not local `/code-review`); how to start and exercise the app → `.claude/skills/verify/SKILL.md` (Claude Code when verifying); PR housekeeping → `.claude/skills/steward/SKILL.md` (`/ship`, `/steward`, PR Steward).
- Example REVIEW.md sections: what "Important" means here, an "Always check" list (tenant-scoped queries, integration tests for new routes), and "Keep it quiet" (at most five nits, skip generated files, behavior claims need file and line). Code Review does not read REVIEW.md from the PR under review, and some instructions (path exclusions, nit limits) apply only when the default branch is protected.
- Team bar: a pattern must recur on **at least 2 PRs** before it becomes a rule, a person approves the rule PR, and rules should also be deleted.
- Example verify skill: start the stack, wait for a health endpoint, sign in with a seeded account, exercise the flow and screenshot it, and report the steps actually run ("don't report success without them"). Fix flakiness, because people ignore verification they don't trust.
- Example steward skill (frontmatter `user-invocable: false`, `disable-model-invocation: true` keeps it out of the slash menu and auto-selection): regenerate the lockfile instead of editing it, re-run a known-flaky job once, run tests and lint before pushing, leave API-design comments to the author. The local watch reads it from the working directory, while the cloud PR Steward reads it from the default branch. It cannot change the watch's restrictions, but anyone who can merge can edit it, so review it like CI changes.

**Across your team's PRs: rollout with admins**
- Ask for one repo, a few volunteers and a time box. Agree on a budget. Protect the default branch (PR plus approval on the latest push; the Claude GitHub App not on the bypass list). Enable Code Review. Enable PR Steward in **Manual** mode (triggered by `@claude steward`, stopped by `@claude stop`). Create an **observe-mode** approval policy, cleared with an Owner because merging it enables Approvals.
- PR Steward is designed not to approve or merge, so branch protection must require the approvals you want. It can be fooled by comment text, so use it only with trusted collaborators.

**First approval policy (`.claude/approvals.yml`, read from the default branch)**
- Structure: `version`, `mode: observe`, and a list of `rules`, each with `purpose`, `paths` (globs), optional `nested: inherit`, a `verdict` (`claude: comments | approves`, `seats: N`), plus `advisory` or `override`.
- Example: every path needs two people, with `advisory: [claude/code_review]`. A second rule covers rule files (`.claude/**`, REVIEW.md, CLAUDE.md, CODEOWNERS, `.github/**`) with `nested: inherit`, also two people.
- `seats` is the number of approving people. The author can fill one seat. After the watch merges the base branch, the head commit is a merge commit with nobody in the author seat, so the author must comment `@claude approve`.
- `claude: comments` means Claude never approves. The strictest matching rule wins. In observe mode the check only reports what it would have decided.
- Keep the `advisory` line: once a policy exists, Code Review auto-runs only on PRs matching a rule that names it. Advisory reviews do not change the verdict. A policy naming Code Review can start billed reviews even where Code Review is off.
- An `override` (e.g. if `claude/code_review = pass` then `claude: approves, seats: 1`) lowers the requirement when Claude's review passes. Warning: PR text can sway Claude's review, so this lowers the bar for that PR. Always-human paths belong in rules without overrides. Billing applies even in observe mode.
- Custom classifiers live in `.claude/classifiers/<name>/def.yml` on the default branch, and each run is billed.

**Monitoring and moving to enforcement**
- The Claude Code team uses the same observe-mode approach for its own commit gate. Observe mode is only worth having if someone reviews its decisions after 1–2 weeks.
- A decision table compares the policy's call with reviewers' behavior: would approve + reviewers had nothing → keep; would approve + reviewers asked for changes → add a human path rule or fix REVIEW.md (top priority); needs two + rubber-stamped → consider narrowing; needs two + real questions → keep.
- Claude's approvals count as real GitHub approvals, so read the policy and the branch rules together. Auto-merge combined with author-satisfiable policies can merge PRs with no human action, so decide this per path and write it down.
- Lock-down order: (1) add a rule with no `if`/override for always-human paths (example: auth, billing and `.github/**` need one human who is not a PR author, via `seats: [{count: 1, from: [humans, "!pr/authors"]}]`); (2) remove `mode: observe` and merge; (3) about five minutes later comment `@claude approvals rerun` on open PRs; (4) have an admin make the Claude Approvals check required, sourced from the Claude app.
- Keep existing tests, scanners and reviewers, because AI can miss bugs.

**Things to try this week**
- Principle: the person who invoked the agent is responsible for the change, as if they had typed it. The team owns scope, design, evidence and merge rules.
- Today: run `/code-review` and note misses. Next PR: try `/ship` in a trusted repo and `/steward` on an existing PR in a separate checkout. By Friday: commit your most repeated rule manually and share it with an observe-mode policy.

**Related context from the companion code-review post (2026-10-15)** (useful for claims attributed to "Code Review")
- Several agents look for bugs in parallel. A separate group votes on each finding, and it is posted only if enough agree. Style-only findings are dropped. Findings are tagged Important / Nit / Pre-existing.
- Risk tiers set by a classifier from the change, not the author: low (none required after green automated checks), medium (one person), high (two people). CI workflow files always need a person. An agent's approval never fills a human slot.
- Convergence: one PR went through more than 50 overnight review/fix rounds. They now have a **round cap: after three rounds the reviewer asks the author to reconsider the approach**, plus diff-only re-review and no repeated findings.

> Text cross-checked on 2026-11-29 against a full copy of the X article you provided; the notes above match it. The replies under the post have nothing relevant.

## Key quotes
1. "Claude Ship is three agents that tackle this work: Code Review, PR Steward (beta), and Claude Approvals (beta)." (The post-PR process)
2. "It also pushes at most 3 times for a given issue, and then reports the attempted solutions." (Claude escalates bigger calls to you)
3. "Only run the watch locally on a repo where you trust everyone who can land changes on the base branch." (Only run the watch on repos you trust)
4. "PR Steward is designed not to approve or merge pull requests, so make sure you use branch protection to require the approvals you want before merging." (Standardizing the post-PR process)
5. "One thing to know before you enforce: Claude's approvals count as real approvals on GitHub." (Monitoring and transitioning to enforcement)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Title "A practical guide to shipping with Claude Code" by Addy Osmani (landscape/04 §1, landscape/06) | Exact title, Osmani sole author, claude.dev blog, 2026-11-24 | ✅ confirmed |
| Main components of "Claude Ship": Code Review, PR Steward, Claude Approvals | Same three agents. Code Review is GA; the other two are beta | ✅ confirmed |
| Code Review = "deep PR inspection through multiple analytical lenses with adversarial verification" | This post doesn't describe Code Review internals. The companion code-review post describes parallel bug-hunting agents plus a separate voting group that verifies findings. "Lenses" and "adversarial" are our wording | ⚠️ differs (paraphrase drawn from another post) |
| PR Steward keeps PRs green (fixes CI, resolves conflicts, applies review feedback) without being credited with approval or merge | It watches PRs, fixes checks, conflicts and comments, and "is designed not to approve or merge" | ✅ confirmed |
| Claude Approvals applies declarative team policies in `.claude/approvals.yml` | Yes, read from the default branch. Supports observe mode, seats, overrides, `nested: inherit` and custom classifiers | ✅ confirmed (our doc omits observe mode and the seats/override model) |
| `/code-review` runs local or cloud reviews (`high`, `ultra`, `--fix`, `--comment`) | All four variants appear; `ultra` is the cloud one | ✅ confirmed |
| `/ship` consolidates pending changes, creates the branch, publishes the PR, runs the review and starts a watch of up to 7 days | Yes. It also refuses to commit secrets and rule files, commits nothing in public repos, and the watch runs locally as the user | ✅ confirmed |
| `/steward` supervises and iterates on an existing PR to resolve CI failures or conflicts | Yes: the watch only, with no initial review | ✅ confirmed |
| Required config files: CLAUDE.md, REVIEW.md, `.claude/skills/steward/SKILL.md`, `.claude/skills/verify/SKILL.md` | All four are named, but as optional places to record repeated patterns, not "required". Local `/code-review` ignores REVIEW.md | ⚠️ differs ("required" overstates it) |
| Escalation: if a check fails repeatedly after 3 attempts, the agent stops retrying and escalates to the human author | "pushes at most 3 times for a given issue, and then reports the attempted solutions" and escalates to the author. It also escalates redesign requests and unresolved security issues immediately | ✅ confirmed (nuance: counted per issue, in pushes) |
| "Addy Osmani (Claude Code team)" | Osmani co-authors Claude Code team posts on claude.dev. The post describes "the Claude Code team" practices in the first person | ✅ consistent |

## Relevance to our framework
- **Verification / governance plane:** `approvals.yml` is a working example of *policy-as-code for merge authority*: risk by path, seats, "strictest rule wins", always-human paths that no classifier can override, and an observe→enforce rollout with a false-positive review table. This is a strong template for our factory control-repo approval policies.
- **Agent-proof control files:** `/ship` and the watch never commit rule files (CLAUDE.md, `.claude/`, `.github/`, CODEOWNERS, hooks), and the policy requires two humans for them. This is the same "agents must not edit their own controls" concern the Instant Software Factories paper documents empirically.
- **Loop design:** bounded retries (3 pushes per issue), escalation classes (scope/design, unresolved security) and a 7-day watch limit are concrete loop parameters. The code-review post adds a review-round cap of 3.
- **Threat model our docs missed:** a local agent that merges the base branch and runs tests gives code execution to anyone who can land on that branch. Comment text can steer PR Steward and Claude's review, and an override can lower the human bar for that PR. Auto-merge can combine with author-satisfiable rules to merge PRs with no human action.
- **Rule hygiene:** the ≥2-PR bar before creating a rule, human approval of rule PRs, and deleting stale rules all feed our learning plane, guarding against the spec bloat that Langfuse also warns about.
