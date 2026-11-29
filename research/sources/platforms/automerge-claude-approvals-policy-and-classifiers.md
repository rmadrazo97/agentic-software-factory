# Claude Approvals: policy file reference, classifiers, and GitHub rules

> **Source record**
> - **ID:** S-125
> - **Author / org:** Anthropic (Claude Code documentation)
> - **Type:** platform/repository (official product documentation)
> - **Date:** unknown (living docs; Claude Approvals is in public beta)
> - **URL:** https://code.claude.com/docs/en/approvals-policy (+ https://code.claude.com/docs/en/approvals-classifiers, https://code.claude.com/docs/en/approvals-github-rules, https://code.claude.com/docs/en/approvals-setup; read as the `.md` versions of each page)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (policy reference, classifiers and GitHub-rules pages in full; setup page read for observe/enforce steps only)
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
The official reference for `.claude/approvals.yml`, the policy file that decides who must approve a GitHub pull request and when Claude itself may approve. A rule matches paths and sets a verdict (`claude: approves | comments | blocks`, plus `seats`, the number of people needed); conditions can read facts about the PR (size, authors, base branch, who approved) and **classifiers**, which are model-judged questions such as "is Code Review passing?" or a custom "change risk: low/medium/high". The strictest verdict across all changed files wins; a missing classifier answer falls back to the rule's strict verdict. The docs are unusually candid about the ways a PR can merge with no human at all (seats 0/1, bots, machine users, author text steering a classifier) and recommend one non-author human on every path as the safe baseline. S-015 (Osmani) described the rollout; this record adds the full rule semantics, the classifier mechanism and the threat list.

## Detailed notes

**Rule anatomy (policy reference)**
- Top level: `version: 1`, `rules`, optional `mode: observe|enforce` (default enforce), `nested`, `run`, `locals`. Rule order doesn't matter.
- Each rule: `purpose` (required, one line on why it exists), `paths` (globs; `"!x"` excludes), and at least one of `verdict`, `advisory`, `findings`, `reuse`. Optional `if`, `override` (list, first true one wins), `use` (copy locals), per-rule `mode`, `nested`, `run`.
- `verdict`: `claude` = `approves` (Claude may post an approving review once the check passes), `comments` (never approves) or `blocks` (check fails whoever approves); `seats` = 0–16 people, or up to 8 sets like `{count: 1, from: [acme/payments, "!pr/authors"]}`; optional `max_age` after which results expire.
- Facts usable in conditions: `pr/files_changed`, `pr/files_added/removed`, `pr/diff_lines`, `rule/files_changed` (files this rule matched), `pr/authors`, `pr/opened_by`, `pr/approved_by`, `pr/base`. `ANY`/`ALL` on lists, with guidance: use `ALL` where the condition relaxes the rule, `ANY` where it tightens it.
- People lists: `humans` (includes machine users driven by scripts/agents, excludes the `claude` account), `bots`, `everyone`, logins, teams, `bot:dependabot`, `"!pr/authors"`.
- **Combination:** per changed file, the nearest enforcing policy file decides (subdirectory files can be *looser* than root unless root rules say `nested: inherit`); within it, all applying rules count and the strictest verdict wins (`blocks` > `comments` > `approves`, every rule's seats must be filled). Claude approves only if every applying rule says `approves` and every changed file is covered. A covered file where no rule applies fails the check; so the docs say to cover all paths with root rules that have no `if`.
- **Author seat:** the author can fill one seat without approving (so `seats: 1` can be the author alone). Exclude with `"!pr/authors"`. A machine user counts as a person and can hold the author seat.
- **After a push:** if diff text is unchanged, approvals keep counting; if it changes, they stop, unless `reuse` keeps them under a condition such as `claude/diff <= same_intent AND claude/code_review = pass`. Approvals asks GitHub to dismiss Claude's own approval on each new evaluation.
- `findings.resolution`: who may close a classifier's findings (e.g. leads minus authors). Closing a finding changes no code, so it can turn a failed review into a pass with nothing fixed: "keep the lists short".
- **Protected files** (built in): every policy file, `.claude/classifiers/**`, root `REVIEW.md`, `.gitmodules`, `.gitattributes`, symlinks, submodule pointers, `CODEOWNERS`. A change to one normally needs a person. Claude never approves `.gitattributes`, symlink or submodule changes. Docs say not to assume `.github/`, `CLAUDE.md`, `AGENTS.md`, `.mcp.json` are protected; write rules for them.
- Limits: ≤16 seats, ≤512 rules per file, ≤16 overrides per rule; PRs with ≥2,000 changed files get "Change too large to evaluate".

**Classifiers (model-judged conditions)**
- A rule can decide from paths, facts and classifiers; classifiers are for "what paths and facts can't express".
- Built in: `claude/code_review` (`pass` = no Important finding open; also `.severity` none/minimal/high; can be run at `level=quick|standard|deep`) and `claude/diff` (`trivial | same_intent | different`, used to decide whether approvals survive a push).
- Custom: `.claude/classifiers/<name>/def.yml` with `description`, `model`, `prompt` (or `prompt.md`), `outputs` (`criteria`, `ordinal` least-first, or `numeric`), optional `inputs`, `tools` (`findings`, `comment`, `code` read-only, `labels`, `reviewers`), `budget` (time ≤3,600 s, cost ≤ $10). The doc's example `change_risk` prompt: high if sign-in, billing or data migration; medium if user-visible behavior; low otherwise; "when two ratings fit, pick the higher".
- **Recommended adoption path:** define the classifier, list it under `advisory` (it runs, is billed, decides nothing, answer shows in Claude's comment), read its answers on real PRs, then "once you trust the answers" move it into an override's `if`. Keep the strict verdict on the rule itself, because that is what applies when the run gives no answer (`incomplete`/`error`).
- Only the default branch's definition runs; a PR's own copy never runs. Classifier sessions have read-only GitHub access and cannot read `CLAUDE.md`, `AGENTS.md`, `.claude/`, `.mcp.json`.
- A `reviewers` tool lets a classifier add up to 8 reviewers by login, and the check can then wait for their approval on top of `seats`: risk-based routing to specific people.
- Cost: each custom-classifier run is billed, including in observe mode and under `advisory`; monthly spend limit at org level.

**GitHub rules interplay**
- The check blocks only where GitHub requires it. Claude's approving review can satisfy a GitHub "1 approval" rule. Recommended: require ≤1 approval in GitHub and put extra people in `seats`; turn on stale-approval dismissal.
- **Ways a PR can merge with no human besides the author, or none at all:** `seats: 0`; `seats: 1` filled by the author; `from` lists that admit bots; machine users; `reuse` that keeps seats; uncovered files (neutral check counts as passing); any condition reading a classifier, because PR text can steer it. With auto-merge or a merge queue, such PRs merge "without anyone acting".
- Baseline the docs recommend: one root rule on `**`, `nested: inherit`, `claude: comments`, `seats: [{count: 1, from: [humans, "!pr/authors"]}]`, with `advisory: [claude/code_review]`.
- Merge queues: Approvals doesn't evaluate merge-group commits; it stamps them passed ("Stamped for merge queue").
- Anyone who can merge to the default branch can change the policy (it's a protected file, but the needed person can be the author).

**Observe → enforce (setup page)**
- Start with `mode: observe`: the check shows what the policy would decide and normally counts as passing. Enforce "once the Claude Approvals check titles that you see in observe mode match what your reviewers decide". Then delete the `mode` line, rerun on open PRs, and make the check required.

## Key quotes
1. "Use one for what paths and facts can't express" (classifiers page, on when to use a classifier)
2. "Keep the strict verdict on the rule itself, because the rule's verdict applies when a run gives no answer." (classifiers page, Read a classifier's answer from a rule)
3. "A run reads text that the pull request's author wrote, and that text can try to steer the classifier's answer." (classifiers page, What a classifier run can read and change)
4. "Closing a finding changes no code, so people can lower `.severity` and pass a failed review with nothing fixed." (policy reference, findings)
5. "If you use GitHub auto-merge or a merge queue with a policy that doesn't require a person's approval, a change can merge without anyone acting." (GitHub rules page, Auto-merge and merge queues)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-015: `approvals.yml` supports observe mode, seats, overrides, `nested: inherit` and custom classifiers | All confirmed, plus `reuse`, `findings`, `locals`, `max_age`, `blocks`, protected files and a full fact list | ✅ confirmed (more detail here) |
| S-015: "strictest matching rule wins" | Strictest of the verdicts that *apply* (rule matches, enforced, `if` true), per changed file, then across the PR; nearest enforcing policy file decides per file | ✅ confirmed, with nuance |
| I-011: "the person who prompted a change can never be its only approver" | Not the default: the author can fill one seat, and a machine user counts as a person. It must be configured with `"!pr/authors"` (and `"!<machine-user>"`) | ⚠️ differs: possible, not built in |
| I-011: "CI and path rules decide each change's tier" | Paths, PR facts *and* model classifiers decide; classifier answers are explicitly steerable by PR text | ⚠️ partly: adds model judgment and its risk |

## Relevance to our framework
- **(a) Deciding human vs. auto:** adopt the rule grammar almost as-is for the factory's approval policy: path globs + PR facts + classifier answers → verdict (AI approves / comments / blocks) + human seats from named sets. Two design rules worth copying verbatim: *strict verdict on the rule, relaxation only in overrides* (fail closed when the model gives no answer), and *always-human paths in rules with no classifier* (because author/agent text can steer classifiers, and in an agent factory the "author" is our own agent).
- **(b) Learning criteria:** the advisory → override ladder is a concrete learning loop: a new risk classifier first runs in shadow (`advisory`), its answers are compared with what humans actually did, and only then may it lower the bar. Observe mode does the same for whole policies. Classifier definitions live in the repo and are protected files, so changing a criterion is itself a reviewed change.
- **(c) Sustainable review:** `reuse` with `claude/diff <= same_intent` keeps approvals across trivial pushes (fewer re-reviews); the `reviewers` tool routes risky changes to named experts instead of everyone; `max_age` and protected files bound drift. The explicit list of "merges with no human" paths is a ready-made threat checklist for our governance plane.
