# Phase 2 — Actors & Journeys

> Status: **Draft v0 — 2026-11-30** · Who works with the factory and how, from solo founders to SMBs · This document assembles the finished designs. It adds no mechanism, field, action or role; where two texts differ, the cited design governs · Sources: [vision](01-vision.md), [values](values/README.md), [F-003](../research/findings/F-003-three-lanes-one-factory.md), [F-004](../research/findings/F-004-one-server-thin-clients.md), [F-005](../research/findings/F-005-everyone-builds.md), [ADR-0003](adr/0003-doors-not-a-harness.md), the designs under `docs/`, the [decision log](decisions/README.md) and the [architecture model](architecture/model.md)

## Summary
Everyone in the client company can work with the factory, from the tool they already use. A person's **level** (Ship, Build or Propose) decides how far their work goes alone. Fixed checks, never a model, decide what merges. Agents work inside a sandbox that holds no credentials; they can raise a request, and they can never approve, merge or widen their own rights. We are two roles, one person at launch, and we never merge a client's factory definition alone. The client sees three things: a digest, a weekly heartbeat of at most eight numbers, and one "Needs you" queue. Ten journeys below show each actor, door, gate and artefact, and where trust is won or lost.

## 1. Terms used in every table

| Term | Meaning | Source |
|---|---|---|
| **Door** | CLI, remote MCP or chat. Thin clients of one API with the same actions: `request`, `accept`, `ask`, `raise`, `replay`. `factory start` launches a person's own agent | ADR-0003, model C1 |
| **Level** | **Ship:** changes merge through the merge tiers. **Build:** changes stop at a pull request for someone with Ship. **Propose:** the person asks, the factory builds, the result goes to review. Set per client and per area in `Policy.levels` and `areas[]`; our layer only narrows the forge's own permissions | F-005, [factory-as-code](factory-as-code/README.md) |
| **Lane** | Who starts work: a person in their own session, a request or backlog item, or an event. One queue, one set of gates | F-003 |
| **Merge tier** | Auto-merge, approve-merge (one click) or full review, picked by fixed checks. Anything unmatched gets full review | F-006, factory-as-code |
| **Accept** | A member approves the brief text and becomes the accountable person. It completes on the accept screen, in a forge-authenticated session; chat hands over with a link | [signals](signals/README.md), [security](security/README.md) 5 |

Built-in defaults with no Policy: everyone Propose, repository writers Build, nothing auto-merges (factory-as-code).

## 2. Actors

### At the client

| Actor | Wants | Level or bounds | Door | Can never |
|---|---|---|---|---|
| **Founder / owner** | A safe, looked-after product; a bill with a cap; freedom to leave | Ship at Solo. Owns the accounts, the cap and the kill switch; signs off go-live | Any; chat or MCP on a phone | Be bypassed on `.factory/**`, accept, go-live or the cap: all always-human (model §6) |
| **Engineer** | To keep their own agent and ship faster, with fewer reviews to read | Ship, inside merge tiers; high-risk areas still get a second review (F-005) | CLI and `factory start`, from their own agent | Skip the gates at pull request and merge; move a subscription login into a lane ([model access](model-access/README.md)) |
| **Non-engineer builder** (PM, designer, marketer) | To change the product without waiting on an engineer or setting up a machine | Build by default; Ship in a named area, such as the marketing site (F-005) | MCP connector or chat; no local setup | Merge alone outside their area; work around a gate with a different tool (gates are server-side) |
| **Code owner** | Review they can finish; sensitive paths kept in their hands | Ship. Approves always-human paths; certifies context by merging; two owners of `.factory/**` at exit | Forge review, plus any door | Be replaced by an agent approval; lower a tier by a model's opinion |
| **Support / customer-facing staff** | Customer problems fixed and the customer told | Propose (F-005). Links signals in the support tool; replies to customers | Chat or MCP; their own support tool | Hand raw customer text to a run; have the factory reply for them (signals) |
| **Finance / COO** | A fixed fee, capped model spend, an honest verdict | Propose (F-005). Reads cost number 6 and the value note; the cap is a human-merged line in the model map | Chat or MCP; the digest | See per-person numbers; get an "hours saved" figure ([delivery](delivery/README.md), [value](value/README.md)) |
| **Security / DPO** | Proof of boundaries; to decide what leaves the company | Named on the compliance sheet as incident contact. Private items go to Ship-level members only. At SMB, shadowing stays off until the DPO agrees in writing | The sheet in git; the digest; pages for private raises | Find client state in a store only we control (value 9) |

### Our side

| Actor | Wants | Bounds | Door | Can never |
|---|---|---|---|---|
| **Engagement lead** | A client that understands and keeps its factory | Owns one client: assessment, scope, the weekly meeting built on the digest. The one human channel | The digest; the client's forge as an invited member | Own pack code; promise a resolution time or 24/7 ([operator model](operator-model/README.md)) |
| **Factory engineer / operator** | Factories that run without them | Owns packs, releases, `.factory/` proposals and Line A hosts. Host access is a 30-minute grant for one client, with a work-item link; a named Viewer on traces | CLI; the client's forge and cloud | Merge `.factory/**` alone; hold a credential that reaches two clients; push a release a client has not approved |

At launch one person holds both roles (decision T1; operator model).

### Non-human

| Actor | Does | Bounds | Enters by | Can never |
|---|---|---|---|---|
| **`implementer`, `sre`** (factory agents) | Build, verify, fix; `sre` handles events | Disposable sandbox, no credentials, proxy-only egress; capped in turns, budget and time; one `raise` per run | Lanes started by the service | Approve, merge, deploy, write under `.factory/**`, hold a forge or production credential ([agents](agents/README.md), [identity](identity/README.md)) |
| **Triage** (`core:triage`) | Drafts a brief and picks a route | The only reader of raw item text and the only run before accept; no tools | Every new item | Output anything but a draft brief (signals 2) |
| **Curator** (`core:context-review`) | Proposes small context edits | Schedule lane; at most 20 lines; one open pull request per repo; gets service counts, not other runs' text | Schedule | Certify its own edit; rewrite a file; edit skills ([context](context/README.md)) |
| **External agents** | File requests from other tools | OAuth clients on the MCP door, at Propose; their text is data | MCP | Start a run before a member accepts; have a fix auto-merge; get an `ask` answer (identity, context) |
| **Customers** | Report problems | No door. Their signal is evidence on a tracker item in the client's own tools | Support tool | Instruct a run; appear by name or quote in git; hear from the factory (signals) |
| **Model providers** | Serve model calls | Client-owned metered account; key held at the proxy; one pinned model per tier, no fallback | The run proxy | Receive denied paths; be reached with a subscription login for client work (model access, vision §9) |

## 3. By company size

Sizes are setup defaults; we sell by AI maturity, not headcount (vision §2).

| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Founder | Requester, reviewer and operator in one person (security's honest limit) | Sponsor; approves Policy changes | Sponsor; delegates to code owners |
| Accepts briefs | Founder | Product or support owner | Code owners |
| Certifies context | Founder | Code owners | Code owners; term owners for the glossary |
| Non-engineers | Often nobody | Build; Ship in their own area | The same, per app and area |
| Sign-in | GitHub login | Client's IdP over OIDC | Client's IdP |
| Doors for `ask` | CLI and MCP | Plus chat, linked accounts | The same |
| Signals in | Founder pastes into a request | Support tool linked to the tracker | The same, plus call intake |
| Customer reply | Founder | Support owner, from the queue | Support team |
| Digest | Weekly | — | Daily |
| Auto-merge | Off | Level 4 apps, minus never-auto-merge paths | The same |
| Model cap, first month | $300 | $1,500 | $5,000 |
| Heartbeat | Rolling four weeks; six numbers | Weekly, counts shown | Weekly, per app and lane |
| Expected value verdict | Cannot tell | Cannot tell or a direction | A verdict |
| Owners at exit | Founder plus a named backup (values exception) | Two owners | Two per app |
| Incident contact | Founder | Security contact | Security team |
| Shadowing certifier | Founder alone, flagged | Person shadowed, then a second owner | The same; DPO agrees first |

Sources: the "Defaults per size" tables in signals, [agent requests](agent-requests/README.md), context, identity, security, [cost](cost/README.md), delivery, value, [compliance](compliance/README.md) and [shadowing](shadowing/README.md). Agent requests gives digest cadence for Solo and SMB only.

## 4. Journeys

Each table reads: step, actor, door, gate, artefact. "—" means the step has none.

### J1. Buying: assessment to offer
Designs: [business](business/README.md), vision §5, operator model, compliance.

| # | Step | Actor | Door | Gate | Artefact |
|---|---|---|---|---|---|
| 1 | Checks intake room: the operator's last four weeks; one onboarding at a time; at most two pilots | Engagement lead | — | Intake rule (P15) | The forge's review records |
| 2 | Buys the Readiness Assessment, 1–2 weeks, $2,000 credited; or Rescue for an AI-built app | Founder | Direct sale | Paid, fixed scope | Readiness level per app, `AGENTS.md`, test gaps, a recommended offer |
| 3 | Proposal: Evolve by review slot or Operate by app, list price, exclusion list, one contractor-days comparison line | Engagement lead | — | No claim the buyer cannot check (vision §9) | Proposal |
| 4 | Signs; receives the compliance sheet at signature | Founder; security / DPO | — | Counsel items (K2, K3) for GDPR or high-risk use | Sheet under `.factory/`, cover pages |
| 5 | Merges value criteria and baseline before the first lane opens | Founder or finance | Forge | Human merge | `.factory/value/` |

### J2. Onboarding an existing codebase
Designs: [onboarding](onboarding/README.md), model flow (b), cost, model access.

| # | Step | Actor | Door | Gate | Artefact |
|---|---|---|---|---|---|
| 1 | Host in the client's cloud account; GitHub App on the client's organisation; model account and cap | Operator with founder | Cloud, forge | Client owns every account | Host, model map |
| 2 | `core:onboard` prints an estimate and waits | Skill; founder | CLI | A person confirms | Estimate |
| 3 | Detect, baseline as found, history aggregates, secret scan | Skill and fixed scripts | — | Secret findings block the pull request until acknowledged | Baseline, aggregates |
| 4 | Readiness level 1–4 per app; proposed triggers | Skill | — | Fixed checks only | `onboarding-report.md` |
| 5 | Control-repo pull request, then one per app | Code owner | Forge | Human merge; `.factory/**` is always-human | `factory.yaml`, Policy, `AGENTS.md`, `HANDOVER.md` |
| 6 | Lanes open by level; work starts with chores, docs, style and CI | Service | — | `Policy.apps` triggers; `maxOpenPRs` | First runs |
| 7 | Widening later | Code owner | Forge | Human-merged Policy change (decision 10) | Policy pull request |

### J3. Starting a new product
Designs: [new product](new-product/README.md), model flow (c).

| # | Step | Actor | Door | Gate | Artefact |
|---|---|---|---|---|---|
| 1 | Pitch interview | Founder with `core:new-product` | Any | Owner approves; a yes on regulated data or mobile leaves the standard path | `pitch.md` |
| 2 | Client-owned accounts, region, branch protection | Founder (guided session, $2,000 credited, if no engineer) | Vendor consoles | Accounts exist, or work stops | Accounts, empty repo |
| 3 | Official scaffolder, one commit, CI | Engineer, or one of us as invited member | Local, once | The push | Repo with CI |
| 4 | `core:onboard` lists the app at level 2 | Skill; code owner | Forge | Human merge | `Policy.apps` entry |
| 5 | Walking skeleton in test mode, behind an access gate | `implementer` runs | — | Merge; the client's CI deploys | Test-mode URL |
| 6 | Baseline checklist; level 3, then 4 | Runs; code owner | Forge | Human-merged level change | Checklist evidence, `HANDOVER.md` |
| 7 | Go-live: live keys, domain, restore test, removes the gate | Founder | Vendor consoles, forge | Founder signs off; no run deploys | Launched product |

### J4. A non-engineer requests and ships a change
Designs: ADR-0003, F-005, signals, model flow (a), [runtime](runtime/README.md).

| # | Step | Actor | Door | Gate | Artefact |
|---|---|---|---|---|---|
| 1 | Asks for a change in plain words | PM, designer or marketer | MCP or chat (`request`) | Member with a level | Work item |
| 2 | Drafts a brief and a route: Direct, Brief, Spec or Program | Triage | — | No tools | Draft brief |
| 3 | Accepts the brief | The requester | Accept screen | Forge-authenticated session; level sets the lane | Accepted brief |
| 4 | Builds and verifies in a sandbox | `implementer` | — | Budget, `maxOpenPRs`, run limits | Branch, run log |
| 5 | Publishes a pull request with evidence and a review brief written in a fresh session | Service | Forge | Fixed checks pick the tier | Pull request |
| 6 | Reads the evidence, and the CI preview where one exists | Requester | Forge | — | — |
| 7 | Merge | At Build: someone with Ship. At Ship in their area: the tier decides | Forge | `areas[].maxTier`; always-human paths need a code owner | Merge; item "Merged" |
| 8 | Deploy and release mark | Client's CI | — | Client-owned | Item completed |

### J5. An engineer works with `factory start`
Designs: model access ("Launch with your own agent"), F-003 lane C.

| # | Step | Actor | Door | Gate | Artefact |
|---|---|---|---|---|---|
| 1 | Picks an item; runs `factory start <item> --agent claude` (or `codex`, `copilot`, `opencode`, `goose`) | Engineer | CLI | `session` is always allowed, even at level 1 | Worktree |
| 2 | Launcher opens their own logged-in agent, clears API-key variables, passes the MCP door and fixed kit text | Launcher | — | No permission-skipping flag; worktree config untrusted | — |
| 3 | The brief arrives as an MCP tool result | Service | MCP | The brief is data, never a prompt | Brief |
| 4 | Works live; their seat pays; the factory never sees the login | Engineer | Own agent | One seat per named person | Commits |
| 5 | Opens a `session` pull request | Engineer | Forge | Same gates as every lane | Pull request |
| 6 | Merge by tier | Service or reviewer | Forge | Merge tiers; second review on high-risk areas | Merge |

### J6. A customer signal becomes a released fix
Designs: signals, F-014, model §4.

| # | Step | Actor | Door | Gate | Artefact |
|---|---|---|---|---|---|
| 1 | Reports a problem | Customer | Support tool | — | Thread |
| 2 | Links the thread to a tracker item; the tool suggests, a person confirms | Support staff | Support tool | — | Item with quote and account count |
| 3 | Drafts a brief from masked text | Triage | — | A non-member item starts no other run (signals 1) | Draft brief |
| 4 | Accepts the brief text | Founder, product owner or code owner (by size) | Accept screen | Becomes requester and accountable | Accepted brief |
| 5 | Fix run reads the brief only | `implementer` | — | No raw customer text (signals 2) | Pull request stamped `Refs: <key>` |
| 6 | Review and merge | Reviewer | Forge | Never auto-merge; sensitive areas at full review | Item "Merged" |
| 7 | Production deploy; release step comments "released in `<app>@<version>`" and completes the item | Client's CI | — | Client-owned step | Completed item |
| 8 | Replies to the customer, per thread | Support staff | Support tool | A person writes it | Reply |

### J7. An agent raises a request
Designs: agent requests, F-012.

| # | Step | Actor | Door | Gate | Artefact |
|---|---|---|---|---|---|
| 1 | Finds a bug or improvement while working; does not act on it | `implementer` or `sre` | `raise` | One per run; `maxRaisedPerDay`, `maxOpenRaised`; dedupe key | Raised item |
| 2 | Re-runs the evidence | Service, fixed check | — | Failing evidence is labelled `unverified`: counted, never pushed | Checked or `unverified` |
| 3 | Drafts a brief | Triage | — | No tools | Draft brief |
| 4 | Shows it in "Needs you": at most 3, checked evidence only | Service | Digest, every door | — | Digest entry |
| 5 | Accepts, or closes with one click | A member | Accept screen | Undecided items expire at 14 days; a close blocks the key | Accepted brief |
| 6 | Fix run and review | `implementer`; reviewer | Forge | Capped at approve-merge | Pull request |
| 7 | For a factory change: a person opens the pull request | Code owner | Forge | Always full review; shadow result attached | `.factory/` pull request |

### J8. A security alert
Designs: security ("Proactive defence"), model flow (f).

| # | Step | Actor | Door | Gate | Artefact |
|---|---|---|---|---|---|
| 1 | Hashes inventoried scripts and headers on a schedule | Sensor in the client's CI, no model | — | Reads the protected branch | — |
| 2 | On a change, opens "Unverified script change" for the script's owner | Sensor | Forge | `.github/**` is always-human | Baseline pull request |
| 3 | Posts fixed fields | Sensor | `alert` trigger | Fixed shapes, no prose | Alert event |
| 4 | Judges from fixed fields and the inventory; never reads the script | `sre` | — | Publishes nothing | Benign: a count. Unclear: one raise. Suspected malicious: one private raise |
| 5 | Pages operator chat once per key, naming the code owners | Service | Chat | Private items: Ship-level only | Page |
| 6 | Accepts; opens any quarantine change | Code owner | Accept screen, forge | Never auto-merge; no removal proposed for a `critical` script | Fix pull request |
| 7 | Records the lesson as an inventory line | Reviewer | Forge | Human-merged | Inventory line |

### J9. Asking company knowledge
Designs: context ("Asking"), F-018.

| # | Step | Actor | Door | Gate | Artefact |
|---|---|---|---|---|---|
| 1 | Asks a question | Any member with a level | CLI, MCP, or chat from a linked account (`ask`) | 20 a day per person | Masked question |
| 2 | Reads `AGENTS.md` and `context/**` at the protected-branch commit, from repos the asker can read | `core:answer` | — | Never code; `dataBoundaries.deny` | — |
| 3 | Checks each quote at `path@commit`; drops claims that fail | Service | — | Fixed check | Answer with quotes and "commits behind" |
| 4 | Replies to the asker only; "not found" if nothing is left | Service | Same door | — | Reply |
| 5 | Raises a context gap with a suggested line | `core:answer` | `raise` | Raise caps | Gap item |
| 6 | Accepts; a fix run writes the line; the owner merges | Member; `implementer`; code owner | Forge | Context paths never auto-merge; merging certifies | Context pull request |

### J10. Heartbeat, week-24 verdict, handover and exit
Designs: delivery, value, operator model, model flow (h).

| # | Step | Actor | Door | Gate | Artefact |
|---|---|---|---|---|---|
| 1 | Weekly: at most eight numbers per app at the top of the digest | Service, fixed script | Digest, every door | Speed never shown without stability; counts shown | Heartbeat block |
| 2 | Weekly meeting built on the digest | Engagement lead; founder | — | Information only | — |
| 3 | From month one: client people lead changes and run "Needs you" | Client owners | Any | — | Run links |
| 4 | Every 90 days: owner login, kill switch, dump decrypt | Client's contact | Cloud | Drill | Date in the fleet list |
| 5 | Week 12, then week 24 (which governs): each judged number gets better, no better or cannot tell | Service opens the note; the client merges | Forge | Criteria merged before the first lane; "no better" credits the last month and exit is free | `.factory/value/week-NN.md` |
| 6 | Four exit checks: client-led change, teach-back, client primary, two owners | Client owners; we advise only | Any | Contract term; exit with open checks is allowed | `HANDOVER.md` |
| 7 | Exit: pull request empties auto-merge; Viewers removed | Founder | Forge | Client merges | Exit pull request |
| 8 | After exit: with no active owner for 8 weeks, every merge needs a click | Service | Digest, chat notice | Delivery invariant 1 | Digest line |

## 5. Moments of truth

| Journey | Trust is won or lost when |
|---|---|
| J1 Buying | The assessment says what the app is not ready for, and the proposal prints only numbers the buyer can check |
| J2 Onboarding | A red baseline is recorded, not hidden, and nothing is applied before the client merges it |
| J3 New product | The founder holds every account from day one, and go-live is their signature, not ours |
| J4 Non-engineer change | The first pull request arrives with evidence the requester can read without an engineer |
| J5 `factory start` | The engineer keeps their own agent and seat, and the gates feel no heavier than a normal pull request |
| J6 Customer signal | The customer hears "released" from a person, once, and no customer name reaches git |
| J7 Agent raise | The queue stays at three items with checked evidence; one flood of unverified reports would end it |
| J8 Security alert | The page names an owner and links fixed facts; the agent's guess is shown as a claim, not a verdict |
| J9 Ask | The answer says "not found" instead of guessing |
| J10 Verdict and exit | We print "cannot tell" or "no better" when that is the result, and an abrupt exit loses nothing |

## 6. What each actor sees

The digest is one feed at every door. It holds the "Needs you" items, the heartbeat block once a week, and event lines that appear only when a threshold trips (delivery, agent requests, cost, security).

| Actor | Digest | Heartbeat | "Needs you" |
|---|---|---|---|
| Founder | All of it: event lines (budget at 80%, model pin retiring, no-owner rule, value note), operator sessions, denied-egress counts | Up to eight numbers per app; six at Solo | Briefs to accept, parked questions, failed runs; at most 3 raised items per digest |
| Engineer / code owner | The same, for apps they can read on the forge | The same; lane breakdown only with three people in a lane | Reviews on their paths; always-human changes; private items if Ship |
| Non-engineer builder | Status of their own items | Apps they can read | Their briefs to accept; questions parked by their runs |
| Support staff | Item status: Merged, released, rolled back | The same block; most relevant: changes released, lead time | Signal briefs, where they are the accepting member; otherwise the close-the-loop queue in their own tool |
| Finance / COO | Budget event lines (day, 80%, 100%); the value note line | The same block; most relevant: model cost per accepted change | Nothing by default |
| Security / DPO | Denied-egress count, alert line, operator sessions, private-item count | The same block; most relevant: health-gate trips | Private raises, if Ship; the page for a suspected-malicious alert |
| Engagement lead | The same digest the client reads; no separate report | The weekly meeting's agenda | Watches it; the client stays primary |
| Factory engineer | Pages for factory faults (also sent to the client's contact); `patch.stale` | The same block the client reads | `.factory/` proposals waiting on the client |
| Factory agents | Nothing; a run reads its approved brief | Nothing | They fill it, under caps |
| Customers | Nothing from the factory | Nothing | Nothing; a person replies |

Rules that hold for every reader: no per-person numbers; cost and heartbeat only for apps the reader can read on the forge; `unverified` and private items appear as a count; everything sent to a person carries evidence from an executed run (value 8).

## 7. Gaps found while assembling

These are not new designs. Each is a place where the sources are silent; Phase 3 should decide or record "not needed".

1. **Digest cadence for a Startup.** Agent requests gives weekly for Solo and daily for SMB only.
2. **Finance and security as actors.** No design names them as roles; their rows here come from F-005's Propose level, cost, value and the compliance sheet.
3. **What an external agent sees.** Identity fixes its level (Propose) and context refuses it `ask`; no design says whether it can read item status.
4. **Our people's level in a client.** Operator model covers `.factory/**` and host access; no final design says which level, if any, we hold on app code.
