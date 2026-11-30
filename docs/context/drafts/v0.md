# Context and Company Knowledge — Design Draft v0

> Status: **draft for review** · 2026-11-29 · Closes four scope items: shared context, company knowledge anyone can ask, living context, data context for client databases · Evidence: [F-001](../../research/findings/F-001-factory-synthesis.md), [F-003](../../research/findings/F-003-three-lanes-one-factory.md), [F-005](../../research/findings/F-005-everyone-builds.md), [F-010](../../research/findings/F-010-onboarding-and-multi-app.md), [F-015](../../research/findings/F-015-security-and-isolation.md), [S-246](../../research/sources/platforms/nvidia-auto-ontology.md), I-027, I-028, I-033, I-034 · Builds on: [onboarding §7](../onboarding/README.md), [security](../security/README.md), [identity](../identity/README.md), [signals](../signals/README.md), [telemetry](../telemetry/README.md), [factory-as-code](../factory-as-code/README.md), [ADR-0003](../adr/0003-doors-not-a-harness.md)

## Summary
Context is **Markdown files in git, and nothing else**. Agents draft them by pull request; owners certify by merging. The same files answer people's questions through the doors, with citations. Context "learns" through pull requests that add, correct and remove lines, never through a memory store. Database knowledge is one more set of files: schema descriptions, never rows. New surface: no component, store or manifest field; one read-only door action (`ask`), three skills, one optional pack.

## Service vs skill
| The service enforces (all existing) | Skills decide | People do |
|---|---|---|
| Context reaches runs only from the protected branch (security 1) | What to write, and in which layer | Certify by merging |
| `AGENTS.md`, `context/**` and skill folders never auto-merge; hidden text is refused (security 3) [S-353] | When a file is stale; what to prune | Own paths through `CODEOWNERS` |
| A run mounts its app plus `readers`, minus `dataBoundaries.deny` (identity) | How to answer and what to cite | Decide what must not be shared |
| A run with no work item publishes nothing (signals) | When an unanswered question becomes a raised request | Accept or reject raised gaps |
| `raise` caps; review budget `maxOpenPRs` | | |

## 1. What shared context is
Four layers, as closed in onboarding §7. This design only fixes the files.

| File | Lives in | Holds | Certified by |
|---|---|---|---|
| Root `AGENTS.md` | Control repo | A short index: the apps, where to look, the rules that hold everywhere | Control-repo owners |
| `context/system-map.md` | Control repo | Apps, how they talk, who owns what | Same |
| `context/glossary.md` | Control repo | Business terms, one definition each | The term's owner |
| `context/decisions/NNNN-title.md` | Control repo | One decision per file (ADR): context, decision, consequences | Same |
| `AGENTS.md` per app and area | App repo | Commands, coupling, risks, local conventions | The area's code owners |
| `.factory/skills/` | Control repo | Processes: conventions, verify, the skills below | Always-human path |

- **One repo:** all of it sits in that repo. **Several repos:** the control repo is declared as an app with `readers: ["*"]`, so every run can read shared context [S-232, S-236].
- **Facts go in context, steps go in skills.**
- **Decisions are appended, never edited.** A new decision supersedes an old one and links to it. The `core:plan` skill drafts a decision file when a plan makes a choice that nobody had made (I-004); it travels in the same pull request as the change.
- **Small and on demand.** Root files stay hand-reviewable (under 400 lines per app [S-242]) and point to deeper files; agents load a layer only when they work in it [S-230, S-231].
- **Draft means an open pull request; certified means merged** (I-034). A draft is invisible to other runs and to `ask`, so nothing needs an "uncertified" label.

## 2. Freshness
Every context file starts with two front-matter lines: `source` (the commit it was written against) and `covers` (the paths it describes). Decisions carry neither: they are superseded, not refreshed.

The `core:context-refresh` skill runs on a `schedule` lane. With git alone, it counts commits that touched `covers` since `source`. A file past the threshold (default: 30 commits or 90 days) is **stale**: the skill opens a refresh pull request, inside `maxOpenPRs`. A stale file is still served, with a "stale" note. The service checks none of this.

## 3. How context learns
No memory store, vector index or "lessons" table: each would break security invariant 1 [S-339]. Learning is a reviewed change to a file.

| Step | What happens | Where |
|---|---|---|
| **Observe** | `core:context-review` (a `schedule` lane) reads what already exists: review outcomes on merged and rejected pull requests, run outcomes in the traces, raised context gaps. All of it is untrusted data [S-034] | Skill |
| **Propose** | It opens a pull request: one lesson per line, in the **narrowest layer** that fits (area, then app, then shared), with links to the work items that prompted it | Skill |
| **Certify** | The path's owner merges or rejects. The digest labels it "changes what agents read" | Human; never-auto-merge |
| **Shadow** | Only for changes to **skills and rules**: the proposal states what the changed skill would have decided on recent live items against what people decided (I-028, F-006). Facts need review, not shadow | Skill prose; no promotion fields |
| **Graduate** | A lesson that keeps recurring becomes a fixed check; then the prose is removed (F-001 principle 6) | Skill proposes, human merges |
| **Prune** | A line whose `covers` paths are gone, that a check replaced, or that no pull request cited in six months gets a removal pull request (I-027) [S-128] | Skill |

**Usage evidence without a store.** The reviewer brief (I-021) ends with a `Context-Used:` list of the files the agent relied on. The forge keeps it; the prune skill counts it. It is agent-reported: evidence, not truth. It can suggest a removal; a person decides.

## 4. Asking company knowledge
Coram's knowledge bot answers anyone in seconds [S-057]. Ours is the same doors over the same files.

- **One action, `ask`,** on the MCP door and the chat gateway. Engineers at the CLI already have the files.
- **It is a run, not a new system:** a `session` run with no work item, on a factory runner, with the `core:answer` skill and a read-only agent (no write tools, no `egress` beyond the model). With no work item it publishes nothing.
- **Level-based access, with existing rules.** Any member with a level may ask over shared context. A question about an app runs on that app, so the asker needs a level there (F-005); the run mounts that app and its `readers`, minus `dataBoundaries.deny`. Non-members get nothing. External agents stay at Propose (identity).
- **Answers come only from certified files** at the protected-branch commit. Each claim cites `path@commit`. If nothing certified answers the question, the reply says so; it does not guess.
- **Gaps feed learning.** On "not found", the skill may `raise` a context gap, inside the raise caps. A person accepts it; the fix is a draft pull request (§3).
- **Nothing is remembered.** Answers are not cached or reused. The question is data: it cannot widen what is mounted.
- **Chat replies go to the asker only:** a channel may hold people without a level.
- **Rule for owners:** every member can read shared context. What must not be shared stays in an app repo, or out of git.

## 5. Data context (optional pack)
Agents that build reports or metrics need business definitions, not guesses from table names. S-246 itself notes that one well-modelled source may need no ontology, so the default is files.

**The `data-context` pack** (pinned in `factory.lock` like any pack) adds one skill and one convention:

- `context/data/<source>.md`: tables and columns with business meaning, valid join paths, metrics as named SQL, synonyms linked to the glossary, and a `personal` mark on columns that hold personal data.
- **Drafted from schema only:** migrations and models in the repo, or the test database booted in the sandbox (runtime §5). For a warehouse with no schema in git, a person commits a schema-only export by pull request. Runs never connect to a client database: they hold no `production` credential (identity 5).
- **Validated, then certified** (the S-246 lifecycle): the pull request lists real questions and the SQL each definition yields; the data owner checks them and merges.
- **Never live data in context.** No rows, no sample values, no query results: examples are synthetic. Dumps, seeds and exports with real data go in `dataBoundaries.deny`.

**NVIDIA Auto Ontology** (Apache-2.0, 11 engines [S-246]) is the upgrade for clients with several warehouses and a data team to run it. People use it in their own tools. For runs, v1 takes only its **certified export, committed as files** *(unverified: export format, via Apache Ossie)*. Its live MCP server is not registered for runs in v1: `ask_question` returns live data, the service stores its own state, and the ingestion endpoints have no authentication [S-246]. This revises I-033: the pack no longer waits on MCP pins.

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Layout | One repo: `AGENTS.md` and `context/` | Control repo plus app repos | The same, with area files |
| Certifier | The founder | Code owners | Code owners; term owners for the glossary |
| Refresh and review lanes | Monthly | Weekly | Weekly |
| `ask` | MCP door | MCP and chat | MCP and chat |
| Data context | Off | Pack, files only | Pack; Auto Ontology export if a data team runs it |

## Deferred
A memory or vector store; answer caches; semantic search over context; `ask` over tracker items, call recordings or documents outside git; the live Auto Ontology MCP server for runs; service-side staleness checks; shadow promotion fields; code-intelligence packs (I-039).

## Spec delta
**Manifests: none.** No kind, field or invariant changes.
**Service:** one read-only door action, `ask`, built from existing parts (a `session` run with no work item).
**Core pack:** skills `core:answer`, `core:context-refresh`, `core:context-review`; the `source` and `covers` front matter and the `Context-Used:` line are skill conventions.
**Follow-ups in other files:** SCOPE (four items to green); I-033 and I-034 verdicts ("learn" is no longer deferred); onboarding §9 (run lessons and data-context pack leave the deferred list).

## Open questions for review
1. Does `session` cover a headless `ask` from chat, or does it need its own trigger so a Policy can switch it off per app?
2. Should the service record the paths an `ask` cited (paths and commit only) in the run log, to give pruning a second usage signal?
3. Is an agent-reported `Context-Used:` line enough evidence to propose a removal?
4. May `ask` read app code, or only context files, for members at Propose?
