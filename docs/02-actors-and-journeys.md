# Phase 2 — Actors & Journeys

> Status: **v1 — 2026-11-30, from draft v0 and reviews A and B** · This document assembles the finished designs and adds no mechanism. Where texts differ, the cited design governs. Sources are listed at the end.

## Summary
Everyone in the client company can work with the factory, from the tool they already use. A person's **people level** (Ship, Build or Propose) decides how far their work goes alone. An app's **readiness level** (1 to 4) decides which work may start on it. Fixed checks, never a model, decide what merges. Client runs happen in a sandbox that holds no credentials. Agents can raise a request; they never approve, merge or widen their own rights. We never merge a client's factory definition alone. The client reads one digest.

## 1. Terms

| Term | Meaning |
|---|---|
| **Door** | CLI, MCP or chat: the same actions on one service ([ADR-0003](adr/0003-doors-not-a-harness.md)) |
| **People level** | **Ship:** changes merge through the merge tiers. **Build:** changes stop at a pull request for someone with Ship. **Propose:** the person asks, the factory builds, others review (F-005) |
| **Readiness level** | Per app, from fixed checks. 1: own sessions only. 2: requests. 3: backlog, schedules, alerts. 4: may auto-merge ([onboarding](onboarding/README.md) §4) |
| **Merge tier** | Auto-merge, approve-merge (one click) or full review |

With no Policy: everyone is at Propose, repository writers are at Build, nothing auto-merges.

## 2. Actors

### At the client

| Actor | Wants | Limits |
|---|---|---|
| **Founder / owner** | A safe product, a capped bill, freedom to leave | Ship at Solo. Owns accounts, cap, kill switch and go-live |
| **Engineer** | Their own agent; faster shipping | Ship, inside the merge tiers |
| **Non-engineer builder** (PM, designer, marketer) | Changes with no local setup | Build; Ship only in a named area |
| **Code owner** | Review they can finish | Ship. Approves always-human paths |
| **Support staff** | Customer problems fixed | Propose. Writes every customer reply |
| **Finance / COO** | A fixed fee and an honest verdict | Propose. Sees no per-person numbers |
| **Security contact / DPO** | Proof of boundaries | Named on the compliance sheet. Sees private items only at Ship |

### Our side

| Actor | Wants | Limits |
|---|---|---|
| **Engagement lead** | A client that keeps its factory | Assessment, scope, weekly meeting. Promises no resolution time |
| **Factory engineer / operator** | Factories that run without them | Never merges `.factory/**` alone. Host access: a 30-minute grant, one client. May pull the kill switch |

One person holds both roles at launch.

### Non-human

| Actor | Does | Can never |
|---|---|---|
| **`implementer`, `sre`** | Build, verify, fix; `sre` handles events | Approve, merge, deploy, write under `.factory/**`, hold a credential |
| **Triage** | Drafts a brief; the only run before accept | Use tools; output anything but a draft |
| **Curator** | Proposes small context edits on a schedule | Certify its own edit; rewrite a file |
| **External agents** | File requests through MCP, at Propose | Start a run before a member accepts; auto-merge; use `ask` |
| **Customers** | Report problems in the support tool | Instruct a run; appear by name in git; hear from the factory |
| **Model providers** | Serve calls on the client's metered account | Be reached with a subscription login for client work |

### The owner's proof of concept (decision 47)
Before any client, the owner's unattended lanes run on the owner's own Claude Code subscription: own machine, own repos, the owner as only level-holder and requester. There is no dollar cap, and "no credentials in the sandbox" does not hold there. It is a recorded values exception. It is never client work, a team or a server. It ends when the PoC ends or the first client signs ([model access](model-access/README.md)).

## 3. By company size

| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Founder | Requester, reviewer and operator in one | Sponsor; approves Policy changes | Sponsor; delegates to code owners |
| Accepts briefs | Founder | Product or support owner | Code owners |
| Non-engineers | Often nobody | Build; Ship in their own area | The same, per app and area |
| Customer reply | Founder | Support owner | Support team |
| Security pack (J8) | Off; one script audit at onboarding | Add-on | Add-on, or the client's own monitor |

Sizes are setup defaults. Others live in each design's "Defaults per size" table.

## 4. The core loop

Every change follows this loop. The journeys show only what differs.

1. A member **requests** a change at any door.
2. **Triage** drafts a brief. It has no tools.
3. A member **accepts** the brief on the accept screen and becomes accountable.
4. Gate: the app's readiness level allows the trigger, and the budget and the open-pull-request limit have room.
5. An agent **builds and verifies** in a capped sandbox.
6. The service opens a **pull request with evidence**.
7. **Fixed checks** pick the merge tier. Always-human paths need a code owner.
8. The **client's CI** deploys. The item completes on release.

## 5. Journeys

### J1. Buying
*Trust: the assessment says what the app is not ready for, and the proposal prints only numbers the buyer can check.*
1. **Engagement lead** checks intake: one onboarding at a time, at most two pilots.
2. **Founder** buys the Readiness Assessment ($2,000, credited, 1–2 weeks) or Rescue ($5,000, see J3).
3. It gives a readiness level per app, test gaps and a recommended offer: Evolve or Operate, at list price.
4. **Founder** signs and receives the compliance sheet. Gates: counsel and a broker before the first paid install; no client already under GDPR yet.

Designs: [business](business/README.md), [vision](01-vision.md) §5, [compliance](compliance/README.md).

### J2. Starting: existing code or a new product
*Trust: the client holds every account, a red baseline is recorded, and nothing applies before the client merges it.*
1. **New product only:** the founder approves a one-page pitch. An engineer scaffolds one commit; with no engineer, one of us does it in the guided session ($2,000, credited).
2. **Operator with founder** installs the factory: a host in the client's cloud account, the GitHub App on the client's organisation, a model account and a cap.
3. **`core:onboard`** prints an estimate and waits for a person.
4. It baselines as found and scans for secrets. Fixed checks give each app a readiness level; a new product starts at 2.
5. **A code owner** merges the onboarding pull requests, with the compliance sheet, and the value criteria and baseline. Unmerged criteria block nothing; every later verdict then reads "cannot tell".
6. Lanes open by readiness level. Work starts with chores, docs, style and CI. Widening is a human-merged Policy change.
7. **New product only:** runs build a walking skeleton in test mode. The founder signs off go-live.

Designs: [onboarding](onboarding/README.md), [new product](new-product/README.md), [value](value/README.md), [cost](cost/README.md).

### J3. Rescue, then operate (non-technical founder)
*Trust: we say plainly that one person is requester, reviewer and operator. One such client is a pilot.*
1. **Founder** buys Rescue and invites us to the repo.
2. **We** work as invited members at Build, in our own sessions, which readiness level 1 allows. We open pull requests: tests on money and permission paths, a security sweep, `AGENTS.md`, a runbook.
3. **Founder** merges each one, from the run evidence. We cannot merge.
4. The factory is installed as in J2. Operate starts.
5. **Founder** asks in chat, accepts briefs and merges with a click. Auto-merge is off.

Who reviews app code for a founder who cannot read it is open (§8).

Designs: business, [security](security/README.md), [operator model](operator-model/README.md).

### J4. A non-engineer ships a change
*Trust: the first pull request has evidence the requester can read without an engineer.*
1. **PM, designer or marketer** requests in MCP or chat and accepts the brief.
2. At Build, someone with Ship merges. At Ship in their own area, the tier decides.

### J5. An engineer works with `factory start`
*Trust: the engineer keeps their own agent, and the gates feel no heavier than a normal pull request.*
1. **Engineer** runs `factory start <item> --agent claude` (or `codex`, `gemini`, `copilot`, `opencode`, `goose`). Allowed at every readiness level.
2. Their own logged-in agent opens. Their seat pays; the factory never sees the login.
3. Their pull request passes the same gates.

Design: [model access](model-access/README.md).

### J6. A customer signal becomes a released fix
*Trust: the customer hears "released" from a person, and no customer name reaches git.*
1. **Customer** reports in the support tool. **Support staff** link the thread to a tracker item.
2. Triage reads masked text; the fix run reads only the brief. The change never auto-merges.
3. After release, **a person** replies to the customer. The factory never does.

Design: [signals](signals/README.md).

### J7. An agent raises a request
*Trust: the queue stays short and checked. One flood of unverified reports would end it.*
1. **An agent** raises a problem it finds: one per run, under daily caps.
2. The service re-runs the evidence. Failing evidence is labelled `unverified`: counted, never pushed.
3. "Needs you" shows at most three. A member accepts or closes; undecided items expire after 14 days.
4. The fix never auto-merges. A person opens any factory change.

Design: [agent requests](agent-requests/README.md).

### J8. A security alert (security pack only)
*Trust: the page names an owner and fixed facts. The agent's guess is a claim, not a verdict.*

Availability: off at Solo; an add-on at Startup and SMB, log-only for the first 48 hours. The app needs readiness level 3.
1. **A sensor** in the client's CI, with no model, hashes third-party scripts. On a change it posts fixed fields.
2. **`sre`** judges from those fields. It never reads the script and publishes nothing.
3. Benign is a count. Unclear is one raise. Suspected malicious is one private raise and a page naming the code owners.
4. **A code owner** accepts and opens any quarantine change.

Design: security, "Proactive defence".

### J9. Asking company knowledge
*Trust: the answer says "not found" instead of guessing.*
1. **Any member** asks, up to 20 questions a day.
2. The answer reads certified context only, never code. The service checks every quote and drops claims that fail.
3. A gap may be raised. Context never auto-merges; merging certifies.

Design: [context](context/README.md).

### J10. Weekly rhythm
*Trust: speed is never shown without stability.*
1. The digest opens with at most eight numbers per app, information only. **Engagement lead and founder** meet on it.
2. From month one, **client people** lead changes and run "Needs you".
3. Every 90 days the client's contact drills the owner login, the kill switch and a dump decrypt.

Designs: [delivery](delivery/README.md), operator model.

### J11. Verdict and exit
*Trust: we print "cannot tell" or "no better" when that is the result, and an abrupt exit loses nothing.*
1. At weeks 12 and 24 (which governs), the service opens a value note: each judged number reads better, no better or cannot tell. The client merges it. "No better" credits the last month, and exit is free.
2. Four exit checks confirm handover: a client-led change, a teach-back, client primary, two owners.
3. **Founder** merges the exit pull request. It empties auto-merge.
4. Afterwards, with no active owner for 8 weeks, every merge needs a click.

Designs: value, delivery.

### J12. When it stops: the budget cap
*Trust: the factory stops at the client's number, and says who can move it.*
1. At 80% of the cap: one notice. Only human-accepted work and alerts still start.
2. At 100% nothing starts. A PM's accepted item waits.
3. The notice names the one-line change that raises the cap. The PM cannot merge it.
4. **A `.factory/**` code owner** merges the change, or the month ends. Human-accepted items go first.

The urgent stop is the kill switch, pulled by the client or by us. It is never a faster merge.

Other stops:

| Cause | Who is told | Who unblocks |
|---|---|---|
| Run hits a limit before green checks | Digest: failed, with branch, spend and log | A person decides; nothing retries with a higher cap |
| Run parks a question | The requester's "Needs you" | The requester answers |
| Open-pull-request limit is full | Runs queue | Reviewers merge or close |
| Readiness level too low for the trigger | The gate refuses | A code owner merges a Policy change |
| Requester loses their people level | Digest asks for a new accountable person | A member takes over |
| Release rolled back | Tracker comment | The item reopens |

Designs: cost, [identity](identity/README.md), signals.

## 6. What each actor sees
Everyone reads one digest, filtered by what they can read on the forge. "Needs you" shows what waits on that person. Agents and customers see nothing. Nobody sees per-person numbers. `unverified` and private items show as a count.

## 7. Gaps from the draft, closed

1. **Digest cadence for a Startup.** Weekly at Solo, daily at SMB. Startup: weekly, plus a daily "needs you" message only when something waits (decision 51).
2. **Finance and security as actors.** No new role. F-005 puts finance and support at Propose; compliance names the security contact; shadowing names the DPO.
3. **What an external agent sees.** Propose only; its text is data; `ask` gives it nothing. It reads status words on all items, never brief text, code or names; the client can switch this off per agent (decision 52).
4. **Our people level on app code.** Invited members, so Build by the built-in default. Ship needs a client-merged Policy naming our team and two of ours; a solo firm cannot use it. A client with no engineer reviews itself: the founder is the code owner and approves (decision 49).

## 8. Open

None. Decisions 49, 51 and 52 closed the three items; the rescue pilot (J3) is unblocked.

## Sources
[Vision](01-vision.md) · [values](values/README.md) · [decision log](decisions/README.md) (decisions 1–47, owner answers 2026-11-30) · [architecture model](architecture/model.md) · [F-003](../research/findings/F-003-three-lanes-one-factory.md), [F-005](../research/findings/F-005-everyone-builds.md), [F-006](../research/findings/F-006-autonomous-shipping.md) · the designs under `docs/<topic>/README.md` named in each journey.
