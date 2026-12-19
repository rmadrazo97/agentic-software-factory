# Context and Company Knowledge

> Final design, 2026-11-29, from [draft v0](drafts/v0.md) and reviews A, B, C in `drafts/`. Amended 2026-11-30 for Chase's knowledge factory ([draft](drafts/knowledge-v0.md), reviews `review-knowledge-A`, `-B`, `-C`; [S-517](../../research/sources/social/xchase-chase-knowledge-factory-x-article.md) to S-522, `research/sources/**/xchase-*.md`). Evidence: [F-001](../../research/findings/F-001-factory-synthesis.md), [F-003](../../research/findings/F-003-three-lanes-one-factory.md), [F-005](../../research/findings/F-005-everyone-builds.md), [F-006](../../research/findings/F-006-autonomous-shipping.md), [F-010](../../research/findings/F-010-onboarding-and-multi-app.md), [F-015](../../research/findings/F-015-security-and-isolation.md), [S-246](../../research/sources/platforms/nvidia-auto-ontology.md), I-027, I-028, I-033, I-034. Builds on [onboarding §7](../onboarding/README.md), [security](../security/README.md), [identity](../identity/README.md), [signals](../signals/README.md), [agent requests](../agent-requests/README.md) and the [factory-as-code spec](../factory-as-code/README.md). It points to their rules and does not repeat them.

## Summary
Context is **Markdown in the client's git, and nothing else**. Agents draft it by pull request; owners certify by merging. Anyone with a level can **ask** it a question through any door and gets checked quotes, never a guess. Context **learns** only through reviewed changes: a corrected run adds the lesson to its own pull request, a run raises a gap, and one scheduled skill, the **curator**, proposes small edits from numbers the service computes. Database knowledge is one more context file, schema only, in the repo that owns the data. New surface: one read-only door action (`ask`), four invariants, one built-in cap, one service-computed aggregate, two skills, one agent, one optional frontmatter key (`stale_after`). No component, store, kind, manifest field or pack.

## Service vs skill
**The service enforces** (ADR-0003) the four invariants below: what `ask` mounts, that every quote exists, the mask, and that the learning skill gets numbers, not text.

**Skills decide** what to write and in which layer, how to answer, what is stale, what to remove. **People** certify by merging and decide what must not be shared.

## Shared context
Layers, read rules and size limits are in onboarding §7. This design fixes only the file names:

| File | Repo | Holds |
|---|---|---|
| Root `AGENTS.md` | Control | Short index: apps, where to look, rules that hold everywhere |
| `context/system-map.md`, `context/glossary.md` | Control | Apps and how they talk; one definition per business term |
| `context/decisions/NNNN-title.md` | Control | One decision per file: context, decision, consequences |
| `AGENTS.md` per app and area | App | Commands, coupling, risks, local conventions |
| `context/data/<source>.md` | The app that owns the data | Schema meaning (below) |

What Chase calls knowledge [S-517] we call context. His three kinds are our taxonomy:

| Kind | Answers | Files | Changed by |
|---|---|---|---|
| Skills | How we do the work | Skill folders | A factory-change proposal; a person opens the pull request |
| Domain knowledge | How the business works | `AGENTS.md`, `system-map.md`, `glossary.md`, `decisions/` | The writers listed under "How context learns" |
| Data-access guidance | Where data lives and what it means; never a copy | `context/data/<source>.md` | The same, in the owning app's repo. Runs read it and do not query (identity 5) |

- Facts go in context; steps go in skills.
- Decisions are appended, never edited: a new one supersedes the old. `core:plan` drafts one in the pull request that makes the choice (I-004).
- **Code wins.** If context and code disagree, the run follows the code and raises a gap.
- Draft is an open pull request; certified is merged (I-034). Only the protected branch is read, so drafts need no label.
- **Two certified files disagree.** Inside an app, the narrower file wins; otherwise the line merged later wins. The run raises a gap; the curator, which reads both files itself and never the gap's text (invariant 4), proposes removing the loser. Across repos a conflict is raised, never fixed.
- **`stale_after`**, one optional frontmatter key, name and meaning from OKF [S-520]: an instant after which a dated fact needs a re-check. It means "re-check", not "false". Owners set it; no agent invents one; an unreadable value counts as overdue. An overdue file stays certified: the staleness script lists it, `ask` shows "overdue" beside "commits behind", and the curator's next pull request proposes a refresh or a removal. We add no `sources`, `owner` or trust key: `sources` sits one letter from the existing `source` commit, and `CODEOWNERS`, "merged" and the importing pull request already say the rest.

## Asking
One action, **`ask`**, on the CLI, the console, the MCP door and the chat gateway. It is a service action, not a `session`: a session is the person's own agent (F-003) and cannot hold the rules below.

1. **Who.** A member with any level. Chat works only from a chat account linked to a forge or IdP login; unlinked accounts, non-members and external agents get nothing. The reply goes to the asker only.
2. **What it reads.** Only `AGENTS.md` and `context/**` at the protected-branch commit: from each repo, the control repo included, that **the asker can read on the forge**, minus `dataBoundaries.deny`. Never code, at any level: people who may read code have it in their own tools.
3. **How.** A short run of the `core:answer` agent under existing runner limits: no egress beyond the model, no tool that acts. The question is data.
4. **Verified citations.** Each claim carries a verbatim quote and `path@commit`. The service checks the quote exists there, drops claims that fail, and shows how many commits behind each cited file is. Nothing left means "I don't know".
5. **Masking.** The signals mask runs on the reply and the stored question.
6. **Caps.** 20 questions per person per day, built in. Nothing is cached; the run log keeps the masked question and cited paths for 30 days.
7. **Off switch.** `deploy.ask: false` on the host, or remove the `core:answer` agent.

**Rule for owners:** shared context is for everyone who can read the control repo; what must not be shared stays in an app repo, or out of git.

## How context learns
No memory store (security 1). Three paths, each a reviewed change:

| Path | What happens | Why it is safe |
|---|---|---|
| **In the pull request** | A run corrected by a reviewer adds the lesson, one line, to the narrowest `AGENTS.md`, in the same pull request | It reads only its own pull request (security 1); the path never auto-merges (security 3) |
| **Raised gap** | A run that finds context missing or wrong raises a request, with a suggested line; a person accepts; the fix is ordinary work from the accepted brief | Agent-requests invariants and caps; the quote check below |
| **Scheduled review** (the curator) | `core:context-review`, on a `schedule` lane, reads the certified files, the code, and **numbers from the service**. It proposes refreshes, removals and "this area needs a rule" | It never reads another run's text (invariant 4). A person merges its pull request, or, with `context.autoMerge` on, the factory does under the guards below |

- **One curator** [S-517]. Agents chasing their own goal leave shared knowledge contradictory, so one skill maintains it, by small edits and never a rewrite: a full rewrite once shrank a context from 18,282 tokens to 122 [S-521]. It is one skill, not one factory-wide run: each run stays in one repo's mount (the control repo, or an app on its own lane), with one open curator pull request per repo.
- **Manual or automatic: `context.autoMerge`.** One setting in the factory's own policy decides who merges the curator's pull requests (its proposals and its AU-17 lessons proposal): `policy.spec.context.autoMerge` in `.factory/policies/local.yaml`, or `x-asf.policy.context.autoMerge` in `factory.yaml`. Absent or `false` (the default): a person merges them, as before. `true`: the factory merges one with no person, so context keeps growing when nobody has time to review it. It is a person's merged change to the control repo, like every setting; a pack policy cannot set it, and between local policies off wins. `factory explain policy.context.autoMerge` shows it, `factory config` prints a `context merge` line, and `/v1/config` serves `context: {autoMerge}` read-only for the console.
- **The guards** (`service/src/context/merge.ts`). The factory merges a curator pull request only when all hold, read again at merge time; any fact it cannot read refuses, and the pull request waits for a person:
  - **Context paths only.** Every changed path passes the context allowlist (`AGENTS.md` or `context/**` Markdown, the repo's context-review scope, minus `dataBoundaries.deny`, no dot folder). `.factory/**`, `.github/**` and `CODEOWNERS` are refused by name too, case and Unicode variants included: the factory's own configuration stays always-human.
  - **The size caps**, counted again from git and never looser than the curator's: one file, at most 20 lines added plus deleted (git counts a replaced line twice, so a proposal that replaces more than 10 lines waits for a person); a lessons proposal is the app's `context/lessons.md`, at most 40 lines.
  - **The pull request and head the curator published.** While the setting is on, the curator run records the branch, head and pull request number it pushed and opened on its own run row, trusted only once that run ended `done` (recovery never adopts a commit onto a curator run). The pull request must be that number, target the repo's default branch, come from a branch of the same repo (never a fork), and its head must be the recorded one. A lessons head must also hash to its branch's content-keyed ID. A push by anyone else, or a pull request opened before the setting was on, waits for a person. The squash takes the curator's own commit title, not the pull request's editable one.
  - **Green and mergeable.** The repo's CI on the head is all finished and green (a repo with no CI never merges this way), the forge says it is mergeable, the head did not move, and neither the factory nor the app is paused or killed.
  - **Decision 75.** As for every merge with no person, the app's repo must be marked `apps.<name>.reviews: optional`, its default branch must keep §11's rules for such a repo, and the App may not bypass them. A repo that still requires reviews refuses `reviews-required`: GitHub would block the App's merge anyway.
  - It merges through the service's one merge call (`review/merge.ts`, inv-43), as the service: a `merge.auto` row of mode `context` names the agent (`core:context-review`), the setting (`context.autoMerge`) and the pull request. If that row cannot be written, the merge stands and the service logs the error event `context.merge_audit_failed`. The row has no item, so the digest's auto-merge list (keyed by item) does not show it yet. The pull request's body says which way it will merge.
- **When.** The merge happens at the curator's next scheduled run after the checks go green (no new loop module, X-1), and that run proposes nothing else: its snapshot predates the merge. With the weekly cron of the setup guide (`41 4 * * 1`) that is one context change per repo every two weeks; a daily cron makes it every two days. A person can still merge or close the pull request first; closing still declines it for good.
- **Where.** App repos, and in the control repo `AGENTS.md` and `context/**` only (the same allowlist). Never `.factory/**` or `.github/**`: a change to the factory's own configuration is always a person's merge, so the setting cannot widen itself.
- **Not changed.** `AGENTS.md` and `context/**` stay never-auto-merge paths for every run (invariant 12): the setting covers the curator's own pull requests only. Recent and decision notes travel in the run's own pull request and follow its merge.
- **The other writers**, all human-merged: `core:onboard` drafts the first files; `core:plan` writes the decision record; a corrected run adds its one-line lesson; a run whose diff changes what a line describes fixes that line in the same pull request (security 3); a fix run works an accepted gap; people edit directly. "One curator" is a convention; the merge is the control.
- **Curator inputs.** The scheduled run gets certified files, code and service counts: no gap text, accepted or not (invariant 4). An accepted gap goes to its own fix run, which starts from the brief a person accepted.
- **A poisoned suggestion is never "checked".** A raise that names a context path counts as checked only with a verbatim quote the service finds at `path@commit` in code or a merged file (invariant 2's check). The raiser's own run ID does not count: the item stays `unverified`, counted and never pushed (agent requests).
- **Slack, Notion and wikis.** No run reads them. A person pastes the reviewed page into a `request`; the fix run writes one file, so the mask (invariant 3) and the hidden-text check (security 3) apply as to any context pull request. No run fetches a link.
- **Where we differ from Chase:** his curator reads traces and raw sources and edits skills. Ours reads neither (decision 26; invariant 4), and skills change only by a factory-change proposal.
- **The numbers.** Per path: pull requests merged, rejected and reverted, review rounds, failed checks by name, commits since each file's `source` commit, and checked `ask` citations (the usage counter of F-001 principle 6). The service computes them with fixed scripts on its own clone, so runs keep shallow clones. Private items are left out.
- **No starvation.** The review lane has its own `maxOpenPRs: 1`: an unreviewed context pull request blocks only that lane. A proposal changes at most 20 lines [S-521]; with empty counts the run proposes nothing.
- **Prune** (I-027): a line whose paths are gone, or that a fixed check replaced, gets a removal proposal. A zero citation count is shown, never acted on alone.
- **Shadow** (I-028). Facts need review, not shadow. A lesson that should change a skill or rule is a factory-change proposal (agent requests), judged on live items that arrive **after** it, compared by a person, never graded by the proposer (F-006 implication 5).

## Data context
v1 is a **file convention, not a pack**: no client has named the need (I-033 stays a candidate).

- `context/data/<source>.md` lives in **the repo of the app that owns the data**, never in the control repo: a schema is sensitive. That app's runs and its `readers` read it; `ask` serves it only to people who can read that repo. A warehouse with no repo gets a small private repo, declared as an app.
- It holds tables and columns with business meaning, join paths and metrics as named SQL. **Never rows, sample values or query results.** The pull request lists column comments and enum values for the data owner to strike.
- Drafted from migrations and models, or a schema-only export a person commits. Runs never connect to a client database (identity 5).
- **Deferred until a client names it:** the `data-context` pack (a drafting skill, pinned like any pack) and NVIDIA Auto Ontology, whose ingestion endpoints have no authentication [S-246].

## Linked apps in planning
Apps that list each other as `related` (factory-as-code; one side is enough) share context for planning. When the factory gives an app's notes to its planning step (triage), it also gives each linked app's long-lived context:

- **What.** The title and first sentence of the linked app's `AGENTS.md`, and its notes that stay true under `context/`. Never its `context/recent/` answers and never its `context/data/` files: those stay with the app's own runs.
- **Labelled.** Each frame line names the app: `----- NOTE [linked app <app>] <path> -----`.
- **Same room.** One budget of 8,000 characters for all of it. The item's own notes go first and are picked as before; the linked apps' come after, in name order, and are the first to be summarised (title and first sentence) or left out.
- **Same access.** A linked app is read as the factory reads it for its own runs: the head of its protected branch, its own app root and its own `dataBoundaries.deny`. A private linked app gives nothing when the app's own repository or the item's issue is public. A linked app that cannot be read in time is skipped alone, with a warning that says which part failed; the app's own notes still go.
- **Recorded.** The `notes.given` row lists each linked app with its commit and counts, or why it gave none (`related`). `factory status` says, for example, `notes: 1 given (0 recent) + 2 from linked apps`.

Build, fix and verify steps get no notes, linked or not.

## If we leave
Everything is Markdown in the client's repos, read natively by any coding agent. `ask` and the review lane stop with the service; the staleness script is plain git, in the core pack, and runs by hand or in the client's CI.

## Service invariants
Reused: security 1 and 3, signals 3, identity 5, the raise caps. New:

1. `ask` mounts only context paths at the protected-branch commit, from the repos (control and app) the asker can read on the forge, minus `dataBoundaries.deny`. It has no tool that acts and publishes nothing.
2. An answer holds only claims whose quote the service found at `path@commit` in that mount. The same check, over code and merged files, decides whether a raise that names a context path is checked; a run ID alone never does. *(Narrows agent-requests evidence.)*
3. The signals mask also covers `ask` replies, stored questions, raised gaps, and lines an agent adds to context paths. *(Extends signals 3.)*
4. A scheduled run gets counts and paths computed by the service, never another run's text, and nothing from private items.

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Layout | One repo | Control repo plus app repos | The same, with area files |
| Certifier | The founder | Code owners | Code owners; term owners for the glossary |
| Learning | In the pull request and raised gaps only | Plus the review lane, weekly, one open pull request | The same, one lane and one open curator pull request per repo |
| `ask` | CLI and MCP; 20 a day | Plus chat, linked accounts; 20 per person a day | The same |
| Data context | Off | File in the app repo; owner certifies | The same; Presidio if regulated |

**Start small** [S-517]: onboard one recurring workflow in one app and let its lessons and raised gaps grow the context. Do not document everything first.

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted, tied to named uses | Pass: counted in the summary; `ask` is F-005's knowledge bot; `stale_after` covers dated facts that commit counts cannot see; the pack is deferred |
| 2 | Same actions at every door | Pass: `ask` on CLI, console, MCP and chat |
| 3 | Vendor replaceable by configuration | Pass: files and git; the agent names a tier |
| 4 | Nothing written that a proven project provides | Pass: git, Markdown, the existing mask; no index or store |
| 5 | Holds if the agent is fooled | Pass: mount, quote check, mask and counts are service rules |
| 6 | No waiting on a person; widening needs a human merge | Pass: `ask` is read-only and capped; every context change is human-merged |
| 7 | Non-engineer, no local setup | Pass: MCP or chat |
| 8 | Evidence from an executed run | Pass: answers are checked quotes; proposals carry service counts |
| 9 | Client holds and understands it | Pass: see "If we leave" |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| `ask`: door action, or a skill on `session` | A, B, C | One service action on all three doors; judgement stays in `core:answer` | Mount, quote check and caps cannot live in a skill; safety overrides B |
| `ask` as read oracle; code for Propose | A, C | Context paths only; app context only with forge read access | Never shows more than the forge already does |
| Policy switch for `ask` | A | None; remove the agent or deny the paths | No field; without code, level 1 apps expose nothing |
| Citations are model output | A, C | Service-checked verbatim quotes | "Does not guess" was a prompt |
| Chat identity; replies | B, C | Linked account; reply to the asker | Safety; one line each |
| Masking | C | Existing mask, wider scope | No new component |
| Cost | C | 20 a day, built in | A default, not an option |
| Learning reads other runs' text | A | Lesson in the run's own pull request; raised gaps; service counts | Keeps security 1 unchanged |
| Traces have no read path | A | Counts from the run log and forge | The ingest key cannot read |
| Private items in lessons | C | Left out of the counts | Fixed filter |
| Learning starves `maxOpenPRs` | C | The review lane's own budget of 1; 20 lines | Existing Lane field; no close timer |
| Refresh under shallow clones; two skills | A, B | Service-computed commit counts; one skill | A fixed script, like history aggregates |
| `covers`, thresholds, `Context-Used:` | A, B | Cut; `source` only; `ask` citations are the counter | No change to the reviewer brief |
| Shadow not held-out | A, B | Pointer; items after the proposal, compared by a person | Already I-028 and F-006 |
| Data-context pack; schema in the control repo | B, C | Convention in the owning app's repo; pack and Auto Ontology deferred | No named client; schemas are sensitive |
| Wrong certified context | C | Code wins; raise a gap | One rule |
| When we leave | C | Plain-git staleness script in the core pack | Value 9 |
| Solo load | C | No review lane | One person reviews everything |
| Restated rules; size table | B | Pointers; table kept, shortened | Defaults differ by size |
| Source drift (S-057, S-246, "runtime §5") | A | Removed or reworded | Coram's bot holds deals, which we defer |
| Chase's three kinds [S-517, S-519] | A, B | Named as the taxonomy; "changed by" points at closed rules | No new kind; runs do not query (identity 5) |
| Strict "runs only flag" | A, B, C | The in-PR lesson stays | Zero extra human touches; a lesson never competes with a bug for the one raise |
| "Only the curator writes" | A, B | One curator skill for shared context, small edits; other writers listed [S-517, S-521, S-522] | A convention; the human merge is the control |
| Accepted gaps as curator input | A, B, C | Scheduled run: files, code, counts. A gap goes to its own fix run | Invariant 4 unchanged |
| Poisoned suggested line | C | Checked only with a service-checked quote; a run ID alone is `unverified` | Invariant 2's check, reused |
| OKF frontmatter [S-520] | A, B, C | `stale_after` only; overdue is shown and raises a refresh | `sources` collides with `source`; dated facts need a clock |
| Contradicting files | C | Narrower wins in its app, else the later merge; the loser is flagged | One rule |
| One curator, many apps | C | One skill; one run and one pull request per repo | App context follows `readers` |
| Notion and Slack exports [S-518] | C | Pasted into a `request`; the fix run writes the file | Mask and hidden-text check apply |
| Traces as curator input [S-518] | A, B, C | Never read back; telemetry and agent requests reworded | Decision 26 |
| "One workflow first" [S-517] | B | One guidance line under Defaults | Guidance, not surface |

## Deferred
A memory or vector store; answer caches; semantic search; `ask` over code, tracker items or documents outside git; the `data-context` pack and Auto Ontology; shadow promotion fields; a curator that reads traces, chat or wikis; knowledge for non-engineering work (GTM, content).

## Follow-ups
Spec: list `ask` and the four invariant lines; no manifest change. CLI: `factory ask`. Onboarding §9: "run lessons" leaves the deferred list. Signals 3: the wider mask is noted (done). I-034: "learn" is closed here; the card is `adopted` (done, decision 32). SCOPE: four items to green. From the 2026-11-30 amendment: agent requests, evidence: the context-path quote check (done); agents role table: "Curator: `core:context-review`" (done); staleness script and `ask`: the overdue flag; one decision-log entry (done, decision 40); telemetry and agent-requests trace wording (done).

## Owner questions
Business only: is the `data-context` pack a paid add-on, and which client need starts it?
