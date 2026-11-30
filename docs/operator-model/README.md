# Team and Operator Model

> Final design, 2026-11-30, from [draft v0](drafts/v0.md) and reviews A, B, C in `drafts/`. Research: Q32 and Q16 (S-450 to S-463). Fits F-003, F-005, the [vision](../01-vision.md), [security](../security/README.md), [telemetry](../telemetry/README.md), [runtime](../runtime/README.md), [agents](../agents/README.md), [identity](../identity/README.md) and [decisions](../decisions/README.md) 7, 14 and 16. *(spike)* and *(unverified)* mark claims with no source record.

## Summary
This design is about **us**, the firm that runs or installs factories. It adds no component, kind, field, event or door action to the service.

- **Two roles, one person at first:** the engagement lead owns the client, the factory engineer owns the factory and the packs.
- **The client owns the ground.** A Line A host lives in the client's own cloud account. We work in it with a grant that covers one client and expires in 30 minutes.
- **Nothing of ours reaches two clients.** Each client's own update bot proposes a release, and the client approves it. We never merge a factory change alone.
- **Releases stop when we stop.** A release reaches clients only after a person of ours promotes it, so a holiday or a hospital stay needs no lock.
- **We answer in working days.** At night a broken factory queues work and fails closed. The client can stop, keep or move its factory without us.

Spec delta: none.

## Service vs skill
**The service** already queues, fails closed, pages three errors, has a kill switch and records `kill_switch`, `operator.access` and `patch.stale`. **Skills** decide nothing here. **People** (this document) decide who takes a client, who promotes a release and who answers.

## Already decided elsewhere
| Rule | Where |
|---|---|
| Update pull requests are pinned, wait 7 days, and the client merges; security fixes skip the wait with human review | security, Supply chain |
| One factory per client, no shared key; one VM per client, reviewed near 20 clients | security; decision 16 |
| Runs queue, the service fails closed, three pages, nightly encrypted dump to storage the client names | runtime, telemetry |
| The client owns the Langfuse organisation; we are named Viewers | telemetry |
| Runs hold no production credentials; no pack or service fork per client | decisions 7, 14 |
| We try each upgrade on our own factory first; that never decides a `replay` promotion | agents |
| The client keeps the daily review queue | F-003 |

## Roles and capacity
| Role | Owns | Does not own |
|---|---|---|
| **Engagement lead** | One client: assessment, scope, the weekly meeting built on the digest. The one human channel to the client [S-451, S-452] | Pack code |
| **Factory engineer** | Packs, releases, the client's `.factory/` proposals, Line A hosts, the three pages [S-450] | Commitments to the client |

- **Intake unit: changes we review per operator per week**, from the forge's review records. Review is the limit (F-003), and client counts hide very different work [S-455]. The vision's "clients per operator" stays as a reported result.
- **New client rule:** only when the operator's last four weeks show room and reviews met the agreed window. One onboarding at a time.
- Skilled review is the scarce input [S-455, S-456]. Solo at launch (owner, 2026-11-30); who to hire first, and when, is still an owner question.

## Where Line A hosts live
**Default: the client's own cloud account.** The client is the account owner; we create the host in the onboarding session and hold one role there. Decision 16's "operated by us" is unchanged. The break-glass path is then the client's own account owner login, not a key we seal [S-463].

**Exception: our account**, for a client that cannot or will not hold one. **Not offered at launch** (owner, 2026-11-30). It fails values 5 and 9, so it is a recorded [values exception](../decisions/README.md) with four conditions: one cloud project per client [S-457, S-460]; the client is co-owner and the project can be transferred; the dump goes to client-held storage with the client's key; our account root is sealed behind a hardware key.

The GitHub App is installed on the client's organisation, so its owner can always suspend it, whoever contracts for it (security, owner question 1).

## Access without standing rights
| Path | Rule |
|---|---|
| **Merging `.factory/**`** | Our people hold no merge right alone. Branch protection in the client's repo requires a client code owner's approval on `.factory/**`. We author and explain; the client approves. This is the only route for a solo firm |
| **Delegated merge** (firm of two or more, on the client's written request) | A client-merged Policy change names our team. Two different people of ours must approve. Honest limit: this is a standing right, for one client, never held by one person |
| **Host session** | A grant in the account that holds the host: one client, 30 minutes by default [S-457], with a work-item link, issued by the cloud's own access feature *(spike)*. Reading needs no approver. Writing needs one: our colleague, or the client's contact at a solo firm. Hardware key; no long-lived token on a laptop |
| **Traces** | The client invites us as Viewers and removes us at exit; its member list is the record |
| **Urgent stop** | The kill switch, by the client or by us. Never a faster merge |

**Who emits `operator.access`.** The service, from one source: a session hook on the host (`pam_exec`, a standard part) that reports each open and close to it *(spike)*. It fires for our sessions and for the client's owner login alike. Someone with root can silence a hook, so the record that counts is the client's cloud audit log, which we cannot edit. The digest lists sessions from the event. The service cannot see a Viewer invite and emits nothing for it.

**Drills emit no new event.** Every 90 days [S-463] (a default the contract may change) the client's contact signs in as account owner, reads the health endpoint and pulls the factory kill switch while the queue is idle, then decrypts and lists the latest dump ([delivery](../delivery/README.md)). The service records the ordinary `operator.access` and `kill_switch`. Restarting the service is the release step *(unverified: identity defines only the pull)*. The date goes in the fleet list and the weekly meeting. One restore of the dump is tested at install (runtime) and once a year.

## Releases: two rings
| Ring | Who | When |
|---|---|---|
| 0 | Our own factory | During the 7-day release age |
| 1 | Every client | After a person of ours promotes the release to the stable channel [S-459] |

- **Who opens the pull request:** each client's own update bot, which follows the stable channel. No central bot, so no credential of ours writes to two clients [S-460].
- **Promotion** needs no new `ERROR` page and no rise in failed runs on ring 0. The release notes carry those numbers. A second person promotes where one exists.
- **The rollout staggers itself:** every client approves at its own time. A client that waits is not "paused"; we support the current and the previous release [S-457], and `patch.stale` already warns.
- **Security releases** skip the 7 days (security) and keep one day on ring 0.
- **A third ring** (one canary client) is not built. Reopen when a bad release passes ring 0 and reaches a client, or near 20 clients [S-458].
- **Fleet list:** one file in our repo with client, line, account owner, version and last drill. No credential, no client data.

## Response and absence (Q16)
| Question | Answer |
|---|---|
| Who answers at 3 a.m.? | For the factory: nobody, by design; waiting is safe (runtime). For the client's product: the client's own on-call or hosting provider |
| What do we promise? | "We acknowledge a factory fault within two working days, outside closures announced 14 days ahead. We promise no resolution time." Contract terms (owner, 2026-11-30): at most four closure weeks a year; a 5% credit per late day, capped at 25% |
| What does A4 "retainer with SLOs" mean? | Working-day targets for triage, root cause and fixes, delivered through the factory's queue. Not production on-call |
| Does the factory touch the product at night? | By default nothing merges alone. Where a Policy lets a tier merge alone, the client's CI should freeze deploys outside staffed hours |
| What would 24/7 need? | About eight people on one rotation [S-462], or a partner. We offer no 24/7 (owner, 2026-11-30) |

**A solo operator's unplanned absence:**
- **Lock:** nobody holds one. Nothing is promoted, so no client is offered a release.
- **Pages:** the three pages and `patch.stale` also go to the client's named contact, a second chat destination in deployment config *(unverified)*. Each page means the service has already stopped the run. The fourth page (a private raise from an `alert`-triggered run, [security](../security/README.md)) stops nothing; the app's code owners answer it.
- **Access:** the client, as account owner. It needs nobody's permission to stop, restart or keep running.
- **Backstop:** none outside the firm (owner, 2026-11-30: solo, no outside backstop). The absence path relies on the two lines above: pages that also go to the client, and the break-glass login the client holds as account owner. The client holds the runbook; security notices forward to the client ([compliance](../compliance/README.md)).

## Field work becomes packs
A new skill lands first in the client's repo, which owns it. If it is generic, the factory engineer opens a sanitized pack pull request with no client name, code or data [S-450, S-451]. It rides the two rings.

## Invariants
Pointers first: security 1 to 7, telemetry 4, runtime's fail-closed rules, decisions 7, 14 and 16. New here:
1. No credential, bot or agent of ours can act on two clients.
2. No person of ours merges `.factory/**` alone.
3. Host access is a per-client, time-limited grant in the account that holds the host.
4. A release reaches clients only after a person promotes it; absence stops releases.
5. The client can stop, restart and keep its factory without us.

## Defaults per size (our firm)
| | Solo | 2–3 people |
|---|---|---|
| Roles | One person holds both | One each; each covers the other |
| `.factory/**` merge | Client approves | Client approves; delegated merge on request, two of ours |
| Write-grant approver | Client's contact | Colleague |
| Promotion | Ring 0 is the check | Colleague confirms |
| Response | Two working days; announced closures | Next working day; cover for leave |
| Backstop | None outside the firm: pages to the client, client-held break-glass | The colleague |

**Honest limit at Solo:** one person writes a pack, promotes it and explains it to the client. The 7 days, ring 0 and the client's approval are the checks; a patient attacker in our build remains (security).

## New surface
In the service: nothing. In deployment setup: one session hook and a second page destination. On our side: one fleet list, one stable channel, one runbook page. Named use: the owner's scope item Q32 and Q16.

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted, tied to named uses | Pass: list above; no change lock, pause field, third ring or drill event |
| 2 | Own tool, same actions on every door | Pass: no new action; approvals happen in the client's forge and cloud |
| 3 | Vendor replaceable by configuration | Pass: grants and audit logs are the cloud's own; none is named |
| 4 | Nothing written that a proven project provides | Pass: branch protection, cloud roles, PAM, channels |
| 5 | Holds if the agent is fooled | Pass: no agent holds operator access; a stolen operator session reaches one client for 30 minutes and merges nothing. **Exception** in our account |
| 6 | Finishes alone; widening needs a human merge | Pass: runs never wait on us; releases are human-approved |
| 7 | Non-engineer, no local setup | Pass: the client approves in a browser and reads the digest |
| 8 | Evidence from an executed run | Pass: release notes carry ring 0 results; drills are executed |
| 9 | Client holds and understands it | Pass: account, repo, traces and dump are the client's. **Exception** in our account |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| Line A in our cloud is standing access | A, C | Client's account by default; ours is a values exception | Values 5 and 9 |
| Operator merge is a standing right | A, C | Client co-approval; delegation needs two of ours | No single person reaches every client |
| `operator.access` has no writer | A, B | Host session hook; cloud audit log is the record | No door action |
| "Days since last drill" has no event | A, B | No drill event; date in the fleet list | Existing events suffice |
| Central bot opening release pull requests | A | Each client's own bot follows a channel | No shared key |
| Three rings, consent ring, big bang | B, C | Two rings; clients approve at their own time | Ring 1 served clients we have not met |
| Change lock, `pause` | B, C | Cut; promotion is manual, waiting is the client's choice | Fail-safe in absence |
| Unplanned absence | C | Pages to the client too; backstop by client grant (the outside backstop was dropped by the owner, 2026-11-30) | Table above |
| Promise breaks on a holiday | C | Acknowledgement only, announced closures | Solo is one person |
| Security bypass narrower than security | A | Skip the 7 days, one day on ring 0 | Matches security |
| "First hires" section, 5+ column, 70% figure, reuse metric | B | Cut | Owner's question; a firm we are not |
| Emergency key | A, B, C | The client's own account owner login | Follows from account ownership |

## Spikes
1. A 30-minute, per-client grant and the session hook on the first Line A cloud.
2. `patch.stale` counts from the day a release is offered, not published.
3. One timed drill on our own factory.

## Owner questions (business only)
Answered 2026-11-30 ([decision log](../decisions/README.md#round-7-owner-answers-2026-11-30), Round 7):
1. **First hires:** solo at launch, with no outside backstop (T1, T2). **Still open:** when to hire, and which role first.
2. **Response terms:** two working days, four announced closure weeks a year, a 5% credit per late day capped at 25%, no 24/7 (C3). The fixed per-client operating work is priced apart from the fee (P2).
3. **Our cloud account:** no host in our cloud at launch (C2). The client contracts for and pays its own GitHub and Langfuse (C1).
