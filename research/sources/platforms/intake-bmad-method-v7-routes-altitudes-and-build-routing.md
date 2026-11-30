# BMad Method v7: "Pick a Route", the four altitudes, and `bmad-build`'s oneshot/full routing

> **Source record**
> - **ID:** S-166
> - **Author / org:** BMad Code, LLC and contributors (open-source project BMAD-METHOD)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** v7.0.0, 2026-11-29 (CHANGELOG); default-branch commit `43f13e1fb9ac9b7207dcb3d4472b7df36e1c69d9` of 2026-11-29
> - **URL:** https://github.com/bmad-code-org/BMAD-METHOD (files read: `docs/start/how-bmad-works.md`, `docs/start/why-bmad-works-this-way.md`, `docs/start/walk-through-three-routes.md`, `docs/plan/write-a-prd.md`, `skills/method/bmod-method/help/altitudes.md`, `skills/method/bmad-build/{SKILL.md,workflow.md,step-01-clarify-and-route.md,step-02-plan.md,step-oneshot.md,plan-template.md,customize.toml}`, `CHANGELOG.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the files listed (shallow clone; diagrams not inspected)
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes and short excerpts only (the repository is MIT-licensed, so fuller excerpts would be allowed)

## Summary
BMad is the most explicit open-source example of **sizing the process to the request, entirely in skills and markdown**. Its docs give a "Pick a Route" table that sends an obvious low-risk edit to the plain coding tool (no BMad skill), one self-contained change to a single build skill, and multi-part work to a Product Owner agent that writes an epic or initiative. Size is judged by **blast radius and coupling** (story → epic → initiative → program "altitudes"), and a separate **stakes** axis (hobby → regulated) decides how hard the agent asks versus assumes. Inside `bmad-build`, a plain-English rule in a TOML file picks `oneshot` (≤100 changed lines: no plan approval) or `full` (plan with Given/When/Then ACs and a human checkpoint), and every plan records a `risk` of low/medium/high that CI can read. The v6 changelog records that an earlier "Scale Adaptive System" document was removed (release 6.0.0-alpha.22, 2025-12-31); v7 replaces it with altitudes plus routes.

## Detailed notes

### Routes: start with the smallest process that fits (`how-bmad-works.md`)
- "Pick a Route" maps what you have to an entry point: obvious low-risk edit (typo, label rename, formatting) → "Ask your AI coding tool directly with no BMad skill needed"; one clear self-contained change or small app → `bmad-build`; a clear idea with multiple connected parts → Sofia (`bmad-agent-po`) sizes it and writes the initiative or epic; a feature several people must agree on → a team-planning scenario; raw notes or doubts → "Clarify the idea" (analyst agent).
- A router skill (`/bmad`) "follows the same routes and recommends the smallest one that fits".
- `bmad-build`'s own skill description excludes trivia: skip "obvious, low-risk mechanical maintenance such as small ignore-file, typo-only, formatting-only, or configuration-hygiene edits".
- The tutorial `walk-through-three-routes.md` demonstrates three sizes: a single-page app straight to build (~15 min), a small app via Sofia's stories (~45 min), and a multi-epic company tool via brief, PRD, UX, epics, shared architecture (~2 h).

### Two axes: size and stakes
- "Size and Stakes": scope and coupling decide how many stories/epics; stakes (hobby → regulated or contracted) decide how much planning and sign-off happen up front. "High risk, unclear requirements, shared technical contracts, or multiple stakeholders pull work into planning even when the code change looks small."
- Sizing table: a build session is one focused goal, "roughly 500 changed lines, excluding tests, in a handful of files"; a story is one capability verifiable end to end; an epic one cohesive capability; an initiative several epics; a program several initiatives.
- `why-bmad-works-this-way.md`: Sofia sizes work "from the blast radius of the work itself rather than from team size or calendar estimates". Stories are deliberately substantial; tiny horizontal tickets "exhaust the human reviewer with fragmented diffs".
- Stakes change how much the PM agent asks (`write-a-prd.md`): hobby → short answers fill a section and no automated review; internal/launch → the agent fills gaps itself, tags each `[ASSUMPTION]`, and pushes back harder as stakes rise; **regulated or contracted → it asks instead of guessing** and invents no regulation or threshold. Modes: `freeform`, `step-by-step`, `fast` (asks only high-impact questions, drafts the rest with assumption tags). Document length is capped per level (~2,000 words for an initiative or epic PRD).

### Altitudes and the coupling test (`altitudes.md`)
- Four altitudes: Story (verification unit), Epic (just-in-time inception), Initiative (thin spine, written up front), optional Program. Each altitude manages only the seams between its children.
- "Coupling test": cross-child rules (invariants, shared nouns, auth/tenancy, contract index) stay in the parent spec; single-child detail is deferred to the child or the story.
- "Promote without rework": start at the lighter altitude when unsure; hidden coupling promotes cleanly by nesting the folder one level up.
- Standalone `bmad-build` runs "a quick repo scan + 60-second micro-preamble with a one-line success signal".

### `bmad-build`: classify, then route (skill files)
- Step 1 (clarify and route) resolves state (named ticket, plan file, branch, ticket tree), runs a VCS sanity check and a **multi-goal check**: if the intent holds ≥2 independently shippable deliverables, it HALTs and offers Split (deferred goals appended to `deferred-work.md`) or Keep. It explicitly does not interview yet.
- Step 2 investigates the codebase first ("Do not ask the human during investigation"), then scores `risk` (low/medium/high, "the business impact if this change is wrong"), then applies `route_selection`, a plain-English rule in `customize.toml`: estimate lines to add or modify; **≤100 → oneshot, else full**; more than five files and not mechanical → consider full. Teams override the rule by replacing the text.
- Full route: fills `plan-template.md`, writes each unresolved gap as an `## Open Questions` entry (choice, options, meaning), asks them as numbered questions, then **Checkpoint 1**: present summary with risk, human chooses approve-and-continue / approve-and-stop / review. After approval the `<frozen-after-approval>` block (Intent, Boundaries, I/O matrix) is locked and "only the human can change it".
- Oneshot route: writes a trimmed plan (Boundaries, I/O matrix, Code Map and Tasks sections deleted) and implements immediately; if the request "left out something the user would notice in the result", it stops and asks (or, on `auto`, upgrades the plan to `route: full, status: draft`).
- "Ready for Development" standard: actionable, logical, testable (all ACs Given/When/Then, provable without pointing at code), complete, sufficient, coherent. Scope standard: one user-facing goal, plan of 900–1,600 tokens ("Neither limit is a gate").
- Plan frontmatter: `type` (feature | bugfix | refactor | chore), `status`, `route` + `route_source` (pinned | auto), `risk` ("a CI process can read it to decide how much review the change gets"), `review` (none | quick | thorough).
- Review depth follows route: oneshot → quick, full → thorough; v7 changelog: builds "stop at `built`; only a person or an orchestrator marks a ticket `done`".

### Packaging
- Everything is skills (SKILL.md + step files rendered from templates), TOML customization layers and markdown templates; v7 "installs as skills" on the open Agent Skills format. Tickets are markdown files (or GitHub Issues, Jira, Linear, etc. via a tracker store).

## Key quotes
1. "Run `bmad` and describe what you have. It follows the same routes and recommends the smallest one that fits." (how-bmad-works, Pick a Route)
2. "High risk, unclear requirements, shared technical contracts, or multiple stakeholders pull work into planning even when the code change looks small." (how-bmad-works, Size and Stakes)
3. "100 lines or fewer: oneshot. Otherwise: full." (`bmad-build/customize.toml`, `route_selection`)
4. "Start at the lighter altitude when unsure; hidden coupling promotes cleanly by nesting" (altitudes.md, Upward promotion)
5. "Do not ask the human during investigation." (`bmad-build/step-02-plan.md`)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief: "BMAD's scale levels, if they exist" | A "Scale Adaptive System" doc existed in v6 and was removed in 6.0.0-alpha.22 (2025-12-31); its content was not read. v7 sizes by altitude (blast radius) and stakes, plus oneshot/full routing | ⚠️ differs: the current mechanism is routes + altitudes, not numbered scale levels |
| F-003: risk-tiered approvals | Each plan carries `risk` low/medium/high for CI to set review depth; only a person or orchestrator marks done | ✅ consistent |

## Relevance to our framework
- **(a) Classifying requests:** adopt a two-axis classification, **size by blast radius/coupling** (edit → story → epic → initiative) and **stakes** (hobby → regulated), plus a **multi-goal check** that splits independent deliverables before planning. Risk is scored *after* a short read-only investigation, not from the request text alone.
- **(b) How much to ask:** BMad's order is investigate first, ask only what the repo cannot answer; stakes set the ask-vs-assume policy (regulated: always ask; internal: assume and tag `[ASSUMPTION]`). Trivial edits get no process at all.
- **(c) Spec format and approval:** the plan template with a human-owned `<frozen-after-approval>` block (Intent, Boundaries Always/Never, I/O & edge-case matrix) above agent-owned Code Map and Tasks, Given/When/Then ACs, a "Ready for Development" checklist, and frontmatter `route`/`risk`/`review` that CI reads. Small changes skip the approval checkpoint; large ones stop at it.
- **(d) Skills and markdown:** the routing threshold is a **replaceable plain-English rule in a config file**, the route table is a docs page a router skill follows, and plans/tickets are markdown with frontmatter. This is a direct template for keeping our layer thin (ADR-0003).
