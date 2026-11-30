# Devin Review (+ Autoapprover): a review UI built for agent-scale PRs

> **Source record**
> - **ID:** S-143
> - **Author / org:** Cognition (The Cognition Team)
> - **Type:** platform/repository (product launch post + product documentation)
> - **Date:** launch post 2026-01-21; documentation undated, read as current on 2026-11-29
> - **URL:** https://cognition.com/blog/devin-review (launch post; old URL cognition.ai/blog/devin-review redirects here) + https://docs.devin.ai/work-with-devin/devin-review (docs; read from its `.md` version)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the launch post; the long documentation page was read in its relevant sections (opening a review, reading a review, Bug Catcher, scoped rules and exclusions, posting settings, Autoapprover, permissions); sections on keyboard shortcuts, other Git providers and billing details were skimmed only; the embedded demo video was not watched
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
Cognition launched Devin Review on the premise that code review, not code generation, is now the bottleneck: agents raise PR count and PR size past what maintainers can understand, producing a "Lazy LGTM" problem. The product re-presents a PR for a human: it groups logically related hunks across files, orders and explains them, collapses moved/copied code, offers in-context chat with codebase knowledge, and layers severity-ranked bug, flag and security findings. The documentation adds a PR inbox with states and one-key approve/merge, scoped rules for which PRs get reviewed (including "originated by Devin"), and **Autoapprover (beta)**: a rubric-based approver with a shadow mode, always-approve/always-deny rules, and repository policy files (`APPROVAL_POLICY.md`) read only from the target branch. It is one of the most complete public designs of "send humans only what needs them, with the right information".

## Detailed notes
**Problem framing (launch post).** As coding agents proliferate, PR count rises, quality is mixed, and PR size grows beyond maintainers' understanding. Small PRs are easy to discuss; large ones get rubber-stamped ("Lazy LGTM"). GitHub's review model has barely changed in 15 years.

**Reading better (launch post + docs).**
- **Guide view / intelligent diff organization:** groups logically connected changes (possibly across files), orders hunks and explains each so a reviewer reads top to bottom, instead of GitHub's alphabetical file order. A file-tree view keeps ungrouped diffs.
- **Move/copy detection:** moved or renamed code is shown as a move, not a full delete plus full add.
- **Overview first:** the docs tell reviewers to start with an overview of what behavior the PR changes.
- **Ask Devin:** inline chat about the diff with whole-codebase context, launchable from any comment, bug or flag.

**Findings (Bug Catcher).**
- **Bugs**, severity-marked (red = severe, investigate first; orange = less severe), with an optional "Learn more" failure scenario and fix.
- **Flags**: *Investigate* (a question to check) or *Informational* (explains a change, no fix needed).
- **Security** findings (injection, auth flaws, secrets exposure and more), Critical or Warning.
- Posting defaults: bugs and security findings are posted as PR comments; investigate and informational flags are **not** posted by default (keeps PR noise down). Admins can toggle each type and override per repository.
- On later pushes, earlier findings are carried forward, de-duplicated and marked resolved when addressed; users can mark findings fixed or invalid (with a reason).
- Optional Auto-Fix: a Devin session fixes what it can on PRs it opened and posts the rest as comments.

**Review queue.** The Review list shows each open PR's state (CI failing, Changes requested, Review required, Ready to merge). Keyboard flow: `j`/`k` to move, `a` approves and advances, `m` merges or enqueues and advances. A banner shows when commits arrived after the last analysis.

**Which PRs get reviewed (scoped rules).** Rules target orgs, repos or users, narrowed by author, author type (User, Bot, Devin), **"Originated by Devin"**, label, title, branches, changed files and changed-line count. Trigger on PR creation or ready-for-review; review once or on every push; "Normal" or "Ultra" effort. Exclusions beat rules. Files marked `linguist-generated` in `.gitattributes` don't count toward the diff-size limit. A `Devin Review` CI check can pass on "review completed", "threads resolved" or "no findings".

**Instructions.** `REVIEW.md` files at any directory level, plus `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`; custom reviewers (beta) are named checks with their own instructions.

**Autoapprover (beta).**
- Decides whether an enrolled PR can be approved without a human: approves the reviewed commit or leaves it for a person (posting a comment review with its reasoning). It never merges, but its approval can unlock an existing auto-merge or merge queue.
- Built-in rubric: **intent** (does the change match the author's stated intent?), **code quality** (maintainable, easy to review?), **incident risk** (could it cause a reliability or security incident?), considered together with the review's findings.
- **Shadow mode:** posts "would have approved" verdicts without approving; an Approvals card shows recent verdicts and outcomes. Docs advise a narrow scope first and inspecting decisions before expanding.
- **Always approve** rules (approve without judgment unless a finding is open or the PR changes the approval policy; a file condition must match every changed file) and **Always deny** rules (which win).
- **Policy files:** `APPROVAL_POLICY.md` (formerly `AUTOAPPROVE.md`) at repo root and in changed directories and their parents, read from the **target branch** so a PR cannot write its own approval rules; any PR that changes a policy file always needs human review. Free-text instructions guide judgment but are not enforced as exact rules; hard "never auto-approve" conditions (e.g. `.github/`, large diffs) belong in exclusions. Instructions that depend on things it cannot verify (e.g. CI status) are skipped and the skip is explained.
- Re-evaluates on every push; can withdraw an earlier approval when the decision changes.
- GitHub forbids authors approving their own PRs, so Devin must open PRs under the user's linked identity for its approval to count.

## Key quotes
1. "code review—not code generation—is now the bottleneck to shipping great products." (launch post, intro)
2. "We call this the 'Lazy LGTM problem'." (launch post; inner quotes changed to single quotes, The Birth and Stagnation of Code Review)
3. "It's as if a smart colleague was walking you through the PR." (launch post, Reading better)
4. "Autoapprover reads the files from the PR's target branch, so a PR cannot write its own approval rules" (docs, Optional Custom Instructions)
5. "Start with a narrow scope and inspect its decisions before expanding." (docs, Autoapprover warning)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003 / I-011: AI may approve the lowest risk tier; sensitive paths need humans | Autoapprover approves only enrolled PRs, with always-deny rules and exclusions that override it, and forces human review for policy-file changes | ✅ confirmed, with a concrete mechanism |
| S-069 (Intercom): AI approval of small PRs, any engineer can demand human review | Same direction; Devin adds shadow mode and repo-level policy files as the rollout and tuning mechanism | ✅ consistent |
| F-003: review capacity caps throughput | The product exists because customers report review is the bottleneck | ✅ consistent (vendor framing) |

## Relevance to our framework
- **(a) Deciding human vs. auto:** adopt the three-layer split. (1) **Hard rules** that are enforced exactly (exclusions / always-deny: CI, infra, policy files, size caps). (2) A **rubric judge** (intent match, maintainability, incident risk) for the middle. (3) **Always-approve** rules for trivially safe classes. Policy lives in versioned `APPROVAL_POLICY.md` files read from the base branch, so an agent can never relax its own gate.
- **(b) Learning criteria:** **shadow mode** is the calibration loop we need: run the approver in "would have approved" mode, compare its verdicts with what managers actually did, and widen the scope only when agreement is high. Findings marked "invalid" with a reason are labelled data for tuning.
- **(c) Keeping review sustainable:** give reviewers a **guided, grouped walkthrough** instead of an alphabetical diff; collapse moved code; post only high-severity findings by default and keep informational flags in the UI; one inbox with PR states and one-key approve-and-advance. The factory's "Needs you" view (I-009) should look like this.
