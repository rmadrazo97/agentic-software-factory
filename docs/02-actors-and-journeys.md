# Phase 2 — Actors & Journeys

> Status: **v1 — 2026-11-30, from draft v0 and reviews A and B** · This document assembles the finished designs and adds no mechanism. Where texts differ, the cited design governs. Sources are listed at the end.

## Summary
Everyone in the client company can work with the factory, from the tool they already use. A person's **people level** (Ship, Build or Propose) decides how far their work goes alone. An app's **readiness level** (1 to 4) decides which work may start on it. Fixed checks, never a model, decide what merges. Client runs happen in a sandbox that holds no credentials. Agents can raise a request; they never approve, merge or widen their own rights. We are two roles, one person at launch, and we never merge a client's factory definition alone. The client reads one digest. Twelve journeys show who does what, and where trust is won or lost.

## 1. Terms

| Term | Meaning |
|---|---|
| **Door** | CLI, MCP or chat: the same actions on one service ([ADR-0003](adr/0003-doors-not-a-harness.md)) |
| **People level** | **Ship:** changes merge through the merge tiers. **Build:** changes stop at a pull request for someone with Ship. **Propose:** the person asks, the factory builds, the result goes to review. Set per client and per area (F-005) |
| **Readiness level** | 1 to 4 per app, from fixed checks. 1: people's own sessions only. 2: requests. 3: backlog, schedules and alerts. 4: may auto-merge ([onboarding](onboarding/README.md) §4) |
| **Merge tier** | Auto-merge, approve-merge (one click) or full review, picked by fixed checks |
| **Accept** | A member approves a brief and becomes the accountable person. Every door offers it; it completes on the accept screen |

With no Policy: everyone is at Propose, repository writers are at Build, nothing auto-merges.

## 2. Actors

### At the client

| Actor | Wants | Limits |
|---|---|---|
| **Founder / owner** | A safe, looked-after product; a capped bill; freedom to leave | Ship at Solo. Owns the accounts, the cap, the kill switch and go-live |
| **Engineer** | To keep their own agent and ship faster | Ship, inside the merge tiers; high-risk areas get a second review |
| **Non-engineer builder** (PM, designer, marketer) | To change the product with no local setup | Build; Ship only in a named area |
| **Code owner** | Review they can finish | Ship. Approves always-human paths; certifies context by merging |
| **Support staff** | Customer problems fixed, the customer told | Propose. Links signals; writes every customer reply |
| **Finance / COO** | A fixed fee, capped spend, an honest verdict | Propose. Reads cost and the value note; no per-person numbers |
| **Security contact / DPO** | Proof of boundaries | Named on the compliance sheet. Sees private items only at Ship; otherwise relies on the page |

### Our side

| Actor | Wants | Limits |
|---|---|---|
| **Engagement lead** | A client that understands and keeps its factory | One client's assessment, scope and weekly meeting. Promises no resolution time and no 24/7 |
| **Factory engineer / operator** | Factories that run without them | Never merges `.factory/**` alone. Host access is a 30-minute grant for one client. May pull the kill switch |

One person holds both roles at launch.

### Non-human

| Actor | Does | Can never |
|---|---|---|
| **`implementer`, `sre`** | Build, verify, fix; `sre` handles events | Approve, merge, deploy, write under `.factory/**`, hold a forge or production credential |
| **Triage** | Drafts a brief; the only run before accept | Use tools; output anything but a draft |
| **Curator** | Proposes small context edits on a schedule | Certify its own edit; rewrite a file |
| **External agents** | File requests through MCP, at Propose | Start a run before a member accepts; auto-merge; use `ask` |
| **Customers** | Report problems in the support tool | Instruct a run; appear by name in git; hear from the factory |
| **Model providers** | Serve calls on the client's metered account | Receive denied paths; be reached with a subscription login for client work |

### The owner's proof of concept (decision 47)
Before any client, the owner runs unattended lanes on the owner's own Claude Code subscription. It is the owner's own machine, repos and work items. The owner is the only level-holder and requester. There is no dollar cap; plan limits, turns, time and a daily run cap bound it. The login sits where the agent runs, so "no credentials in the sandbox" does not hold there. It is a recorded values exception. It is never client work, a team or a server. It ends when the PoC ends or the first client signs ([model access](model-access/README.md)).

## 3. By company size

Sizes are setup defaults; we sell by AI maturity, not headcount.

| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Founder | Requester, reviewer and operator in one | Sponsor; approves Policy changes | Sponsor; delegates to code owners |
| Accepts briefs | Founder | Product or support owner | Code owners |
| Certifies context | Founder | Code owners | Code owners; term owners for the glossary |
| Non-engineers | Often nobody | Build; Ship in their own area | The same, per app and area |
| Customer reply | Founder | Support owner | Support team |
| Security pack (J8) | Off; one script audit at onboarding | Add-on | Add-on, or the client's own monitor |

Sign-in, caps, digest, heartbeat, verdict, exit and shadowing defaults live in each design's "Defaults per size" table.

## 4. The core loop

Every change follows this loop. The journeys below show only their entry and what differs.

1. A member **requests** a change at any door.
2. **Triage** drafts a brief. It has no tools.
3. A member **accepts** the brief and becomes accountable.
4. Gate: the app's readiness level allows the trigger (2 for requests, 3 for alerts and schedules), and budget and the open-pull-request limit have room.
5. An agent **builds and verifies** in a sandbox, capped in turns, budget and time.
6. The service opens a **pull request with evidence**.
7. **Fixed checks** pick the merge tier. Always-human paths need a code owner.
8. The **client's CI** deploys. The item completes on release.

## 5. Journeys

### J1. Buying
*Trust: the assessment says what the app is not ready for, and the proposal prints only numbers the buyer can check.*
1. **Engagement lead** checks intake room: one onboarding at a time, at most two pilots.
2. **Founder** buys the Readiness Assessment ($2,000, credited, 1–2 weeks) or Rescue ($5,000, see J3).
3. The assessment gives a readiness level per app, `AGENTS.md`, test gaps and a recommended offer.
4. **Engagement lead** proposes Evolve or Operate at list price, with the exclusion list.
5. **Founder** signs and receives the compliance sheet. Gates: counsel and a broker are engaged before the first paid install; no client already under GDPR until counsel answers.

Designs: [business](business/README.md), [vision](01-vision.md) §5, [compliance](compliance/README.md).

### J2. Starting: existing code or a new product
*Trust: the client holds every account from day one, a red baseline is recorded, not hidden, and nothing applies before the client merges it.*
1. **New product only:** the founder approves a one-page pitch. Regulated data or mobile leaves the standard path. An engineer scaffolds one commit; with no engineer, one of us does it in the guided session ($2,000, credited).
2. **Operator with founder** installs the factory: a host in the client's cloud account, the GitHub App on the client's organisation, a model account and a cap.
3. **`core:onboard`** prints an estimate and waits for a person.
4. It detects, baselines as found and scans for secrets. Findings block the pull request until acknowledged. A new product skips history.
5. Fixed checks give each app a readiness level. A new product starts at 2.
6. **A code owner** merges the onboarding pull requests. They include the compliance sheet.
7. **A code owner** merges the value criteria and baseline. Unmerged, every later verdict reads "cannot tell"; nothing blocks.
8. Lanes open by readiness level. Work starts with chores, docs, style and CI.
9. Widening is a human-merged Policy change.
10. **New product only:** runs build a walking skeleton in test mode, then the baseline checklist. The founder signs off go-live. No run deploys.

Designs: [onboarding](onboarding/README.md), [new product](new-product/README.md), [value](value/README.md), [cost](cost/README.md).

### J3. Rescue, then operate (non-technical founder)
*Trust: the founder is never asked to judge code alone. One such client is a pilot.*
1. **Founder** buys Rescue and invites us to the repo.
2. **We** work as invited members at Build, in our own sessions. This works at readiness level 1.
3. We open pull requests: tests on money and permission paths, a security sweep, `AGENTS.md`, a runbook.
4. **Founder** merges each one, from our review and the run evidence. We cannot merge.
5. The factory is installed and onboarded as in J2. Operate starts.
6. **Founder** asks in chat, accepts briefs and merges with a click. Auto-merge is off.

Honest limit: the founder is requester, reviewer and operator. Who reviews app code for a founder who cannot read it is open (see Open).

Designs: business, [security](security/README.md), [operator model](operator-model/README.md).

### J4. A non-engineer ships a change
*Trust: the first pull request has evidence the requester can read without an engineer.*
1. **PM, designer or marketer** requests in MCP or chat and accepts the brief.
2. The loop runs. The requester reads the evidence, and a CI preview where one exists.
3. At Build, someone with Ship merges. At Ship in their own area, the tier decides.

### J5. An engineer works with `factory start`
*Trust: the engineer keeps their own agent and seat, and the gates feel no heavier than a normal pull request.*
1. **Engineer** runs `factory start <item> --agent claude` (or `codex`, `gemini`, `copilot`, `opencode`, `goose`). Allowed at every readiness level.
2. The launcher opens their own logged-in agent. The brief arrives as data. Their seat pays; the factory never sees the login.
3. The engineer opens a pull request. The same gates apply.

Design: [model access](model-access/README.md).

### J6. A customer signal becomes a released fix
*Trust: the customer hears "released" from a person, and no customer name reaches git.*
1. **Customer** reports in the support tool. **Support staff** link the thread to a tracker item.
2. Triage reads masked text only. The fix run reads the brief only.
3. The loop runs. The change never auto-merges.
4. After release, **a person** replies to the customer. The factory never does.

Design: [signals](signals/README.md).

### J7. An agent raises a request
*Trust: the queue stays short and checked. One flood of unverified reports would end it.*
1. **An agent** finds a problem while working and raises it: one per run, under daily caps.
2. The service re-runs the evidence. Failing evidence is labelled `unverified`: counted, never pushed.
3. "Needs you" shows at most three raised items. A member accepts or closes with one click. Undecided items expire after 14 days.
4. The loop runs. The fix never auto-merges. A factory change is opened by a person and gets full review.

Design: [agent requests](agent-requests/README.md).

### J8. A security alert (security pack only)
*Trust: the page names an owner and fixed facts. The agent's guess is a claim, not a verdict.*

Availability: off at Solo. An add-on at Startup, where the first 48 hours are log-only, and at SMB. The app needs readiness level 3.
1. **A sensor** in the client's CI hashes third-party scripts on a schedule. No model.
2. On a change it opens a pull request for the script's owner and posts fixed fields.
3. **`sre`** judges from the fixed fields. It never reads the script and publishes nothing.
4. Benign is a count. Unclear is one raise. Suspected malicious is one private raise and a page naming the code owners.
5. **A code owner** accepts and opens any quarantine change. It never auto-merges.

Design: security, "Proactive defence".

### J9. Asking company knowledge
*Trust: the answer says "not found" instead of guessing.*
1. **Any member** asks, up to 20 questions a day.
2. The answer reads certified context only, never code, from repos the asker can read.
3. The service checks every quote and drops claims that fail.
4. A gap may be raised. It follows the loop; context never auto-merges, and merging certifies.

Design: [context](context/README.md).

### J10. Weekly rhythm
*Trust: speed is never shown without stability.*
1. The digest opens with at most eight numbers per app. They are information only.
2. **Engagement lead and founder** meet on the digest.
3. From month one, **client people** lead changes and run "Needs you".
4. Every 90 days the client's contact drills the owner login, the kill switch and a dump decrypt.

Designs: [delivery](delivery/README.md), operator model.

### J11. Verdict and exit
*Trust: we print "cannot tell" or "no better" when that is the result, and an abrupt exit loses nothing.*
1. At week 12 and week 24 (which governs), the service opens a value note. Each judged number reads better, no better or cannot tell. The client merges it.
2. "No better" credits the last month, and exit is free.
3. Four exit checks confirm handover: a client-led change, a teach-back, client primary, two owners. Exit with open checks is allowed.
4. **Founder** merges the exit pull request. It empties auto-merge. Our viewers are removed.
5. Afterwards, with no active owner for 8 weeks, every merge needs a click.

Designs: value, delivery.

### J12. When it stops: the budget cap
*Trust: the factory stops at the client's number, and says who can move it.*
1. Spend reaches 80%. One notice. Only human-accepted work and alerts still start.
2. Spend reaches 100%. Nothing starts. A PM's accepted item waits.
3. The notice names the one-line change that raises the cap. The PM cannot merge it; it is an always-human path.
4. **A `.factory/**` code owner** merges the change, or the month ends. Human-accepted items go first.

Other stops:

| Cause | Who is told | Who unblocks |
|---|---|---|
| Run hits a limit before green checks | Digest: failed, with branch, spend and log | A person decides; nothing retries with a higher cap |
| Run parks a question | The requester's "Needs you" | The requester answers |
| Open-pull-request limit is full | Runs queue | Reviewers merge or close |
| Readiness level too low for the trigger | The gate refuses | A code owner merges a Policy change |
| Requester loses their people level | Digest asks for a new accountable person | A member takes over |
| Release rolled back | Tracker comment; the item reopens | The loop runs again |
| Something looks wrong | — | The client or we pull the kill switch. Never a faster merge |

Designs: cost, [identity](identity/README.md), signals.

## 6. What each actor sees
Everyone reads one digest, filtered by what they can read on the forge. "Needs you" shows what waits on that person. Agents and customers see nothing. For every reader: no per-person numbers; `unverified` and private items appear as a count; everything sent to a person carries evidence from an executed run.

## 7. Gaps from the draft, closed

1. **Digest cadence for a Startup.** Weekly at Solo, daily at SMB. Startup: open for the owner.
2. **Finance and security as actors.** Closed: no new role. F-005 puts finance and support at Propose; compliance names the security contact; shadowing names the DPO.
3. **What an external agent sees.** It stays at Propose, its text is data, and `ask` gives it nothing. Whether it reads item status: open for the owner.
4. **Our people level on app code.** We are invited members, so Build by the built-in default. Ship needs a client-merged Policy naming our team, with two of ours approving; a solo firm cannot use it. Who reviews for a client with no engineer: open for the owner.

## 8. Open

| # | Question | Blocks |
|---|---|---|
| 1 | Digest cadence at Startup | Nothing; the size table |
| 2 | Whether an external agent can read item status | Nothing at launch |
| 3 | Who reviews app code for a client with no engineer, and at which people level | J3, the rescue pilot |

## Sources
[Vision](01-vision.md) · [values](values/README.md) · [decision log](decisions/README.md) (decisions 1–47, owner answers 2026-11-30) · [architecture model](architecture/model.md) · [F-003](../research/findings/F-003-three-lanes-one-factory.md), [F-005](../research/findings/F-005-everyone-builds.md), [F-006](../research/findings/F-006-autonomous-shipping.md) · the designs under `docs/<topic>/README.md` named in each journey.
