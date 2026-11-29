# Review B (thinness) — New Product draft v0

> Reviewer B · 2026-11-29

## Verdict
Right direction, but six steps, four files, a pack type and a second readiness gate mostly repeat F-008 and `core:onboard`. A new product needs **one skill and one checklist**.

## Main problem: the order
Steps 3–5 build, deploy and harden an app **before** it is onboarded. No run can touch an app without a `Policy.apps` entry, so the draft implies a second, unstated way to run. Onboarding already says "a new codebase runs the same skill", and level 1 allows `session`. Onboard first; then the skeleton and the baseline are ordinary work.

## Merged path (three steps, three human gates)
| Step | What happens | Reuses | Gate |
|---|---|---|---|
| **1. Brief** | F-008 Program route. The interview adds two questions: appetite and stack. Output is the Program's split: spec 1 = walking skeleton, spec 2 = baseline | triage, interview, spec skills | Approve brief |
| **2. Scaffold and onboard** | A person creates the repo and accounts. One `session` run executes the official scaffolder; `core:onboard` then detects commands and drafts `AGENTS.md` and `verify-<app>` as it does for any repo | `core:onboard` steps 1, 2, 4–6 | Merge onboarding PRs |
| **3. Skeleton, then baseline** | Spec 1 and spec 2 run through normal lanes. Deploy is the client's CI | Lanes, merge tiers | Merge per tier |

## Cut
- **`ship-baseline` skill and the readiness PR.** This is a second readiness gate. CI on every PR, `CODEOWNERS`, smoke boot and end-to-end checks are already levels 3 and 4; onboarding already turns gaps into proposed fix PRs. The remaining items (error tracking, backups with a tested restore, ASVS L1, Dependabot) become one checklist file that spec 2 cites. Do not add them to the fixed readiness checks.
- **`tech.md`, `structure.md`.** Duplicates of what onboarding step 5 writes into `AGENTS.md` (commands, structure, risks). They also break onboarding's "one PR per app repo: `AGENTS.md` only".
- **`product.md`.** Duplicate of the brief.
- **Stack packs as a type.** A pack that holds a scaffolder command, an `AGENTS.md` block and a verify recipe repeats onboarding's detect and draft steps.
- **§4** — one sentence: "use `core:onboard`". **§5 OpenTelemetry** — move to the checklist.
- **Step 2 as its own step and gate.** It is one interview question.

## Keep
- One `brief.md`: problem, user, appetite, first slice, out of scope.
- Official scaffolders, bought auth, payments and email in test mode, deploy on day one.
- Human-only decisions (§2) and "Spec delta: none".

## Stack packs in v1: zero
Ship one skill, `core:new-product`, with a short reference file per stack: scaffolder command, default platform, known traps. Start with **one** stack, the one the consulting team runs itself. Promote to a pack only when two clients share it.

## Invariant or spec change: none needed, three things to state
1. **Scaffold PR size.** `AGENTS.md`, Dockerfiles and package config are never-auto-merge, so the scaffold PR is always human-reviewed. Put raw scaffolder output in its own commit naming the command, so the person reviews the command.
2. **Vendor skills.** `packs.allow` defaults to official packs only. Vendor agent skills need a local policy line, or the skill links vendor docs instead.
3. **Test-mode keys and vendor hosts** are app credentials and `allowHosts` entries: policy config by a person, no new field.

## Open point for the final
Onboarding assesses once. A scaffolded repo starts at level 2 and reaches 3 after the skeleton merges. Say how the level is re-proposed (re-run `core:onboard` step 4), rather than adding a mechanism.
