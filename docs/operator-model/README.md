# Team and Operator Model — Design Draft v0

> Status: **draft for review** · 2026-11-30 · Closes the scope item "Team and operator model" (Q32) and answers Q16 "who answers at 3 a.m.". Research: S-450 to S-463, with S-003, S-004, S-013, F-003, F-005. Builds on: [vision](../01-vision.md), [runtime](../runtime/README.md), [security](../security/README.md), [agents](../agents/README.md), [telemetry](../telemetry/README.md), [decisions](../decisions/README.md) 14 and 16. *(spike)* marks a number or mechanism with no source record yet.

## Summary
This design is about **us**, the firm that runs or installs factories. It adds nothing to the service.

- **Two roles, one person at first.** The *engagement lead* owns the client; the *factory engineer* owns the factory and the packs.
- **Capacity is counted in changes we review**, not in clients or agents. We take a new client only when the review budget has room.
- **Every client is a separate install, and nothing reaches all of them at once.** Releases go out in three rings, as pull requests. Our access is per client, time-limited and logged. The client holds an emergency key and tests it every 90 days.
- **We answer in business hours.** At night a broken factory queues work and fails closed; the client's product is not touched. We do not sell 24/7 until we can staff it.
- **Field work becomes packs**, never a fork per client.

Spec delta: none. Pricing, contract terms and hiring dates are flagged for the owner, not decided.

## Service vs people
**The service** already does its part: it queues, fails closed, pages three errors, records `operator.access` and `patch.stale`, and has a kill switch. **People** (this document) decide who takes a client, who reviews, who releases and who answers. **Skills** decide nothing here.

## Roles
A role is a set of duties, not a job. Field sources split delivery ownership from building [S-451, S-452] and client work from shared-capability work [S-450, S-003, S-004].

| Role | Owns | Does not own |
|---|---|---|
| **Engagement lead** | One client: the Readiness Assessment, scope, the weekly meeting built on the digest, review routing. The only human channel to the client [S-451, S-452] | Pack code |
| **Factory engineer** | The client's `.factory/` tuning, local skills, packs, releases and rings, Line A hosts, the three pages | Commitments to the client |
| **Second person** (a rule, not a role) | Signs any engagement outside pack defaults, and any write access to a client's factory [S-453, S-454, S-457] | — |

The client keeps the daily review through its own "Needs you" queue [S-452, F-003]. We review only where the contract gives one of us the Ship level (F-005).

## Capacity
- **Unit: reviewed changes per operator per week.** Review is the limit (F-003), and counts of clients or endpoints hide very different work [S-455]. The count comes from the forge's review records; update pull requests we merge count too.
- **Budget.** Each operator sets a weekly review budget and corrects it from four weeks of real numbers. We start with no published figure: no source supports one [S-455].
- **New client rule.** Take a client only when the last four weeks used under 70% of the budget *(spike: the 70%)* and reviews met the agreed window. One onboarding per operator at a time.
- **Fixed cost per client:** the weekly meeting, patching (Line A) and about one hour per quarter for the drill [S-463].
- **Ceiling.** One VM per client is reviewed again near 20 clients (decision 16).

## First hires
1. **A senior who can review any change in a client's stack**, taking the role the founder is weaker in [S-451, S-456, S-450]. Not a junior and not a ticket handler: skilled review is the scarce input [S-455].
2. **The other role.** From here, groups of two or three share a set of clients [S-013, S-450].
3. Operations (billing, procurement) stays with the owner until it hurts [S-453].

Juniors, if hired, work at the Build level with a senior merge [S-456]. Before the first hire, the solo operator names a backstop outside the firm (below).

## One operator, many installs
The dangerous asset is not one client's factory but the ability to act on all of them at once [S-460]. So:

1. **No fleet-wide command channel.** No agent on a client host takes commands from us. No shared key. A fleet fix is N pull requests.
2. **One fleet list**, a file in our own repo: client, line, ring, pause, maintenance window, last drill. It holds no credential and no client data.
3. **Rings for every release**: service image, packs, skills, model map. Content is code [S-461].

| Ring | Who | When | Moves on if |
|---|---|---|---|
| 0 | Our own factory | During the 7-day release age (security) | No new `ERROR` page; no rise in failed runs or `gate.refused` |
| 1 | One or two clients who agreed | Day 7, for at least 3 working days | The same, and the client's CI is green on the pull request |
| 2 | Everyone else | After ring 1 | — |

A new patch restarts the rings [S-458]. A client may set `pause`. A **change lock** (one date range in the fleet list) stops all release pull requests when we are away [S-457]. **Bypass:** only for a vulnerability under active attack, recorded in the pull request [S-461].

4. **Who merges.** The client (security). On Line A an operator merges under a per-client grant named in the contract [S-458]. Rings decide what we propose, never what a client's `replay` promotes (agents).
5. **Access.** None standing. A grant covers one client, lasts at most 60 minutes, links a work item and writes `operator.access` [S-457] *(spike: the grant mechanism per cloud)*. In Langfuse we stay named Viewers of the client's organisation (telemetry). The client's digest lists every session.
6. **Emergency key.** The **client** holds a sealed credential to its factory host and the GitHub App's admin, in its own vault [S-463]. Every 90 days someone other than the usual operator signs in with it, reads the health endpoint, and pulls and releases the kill switch. The result goes in the digest.
7. **Leaving.** At contract end we revoke our access and our people's invitations; the client keeps everything [S-460].

## Response hours (Q16)
| Question | Answer |
|---|---|
| Who answers at 3 a.m.? | For the **factory**: nobody, by design. For the client's **product**: the client or its existing provider. Runs hold no production credentials (decision 7) |
| Why is waiting safe? | Runs queue in Postgres, branches survive, the service fails closed (runtime). The three `ERROR` pages mean the service has already stopped the run |
| What can the client do without us? | Pull the kill switch; use the emergency key |
| What do we promise? | Business hours, next working day for a factory fault. The exact hours are a contract term |
| How do we respond? | Judge and roll back; `sre` already proposes fixes [S-456]. Each page links a one-page runbook, and a repeated page becomes a fix [S-462] |
| What would 24/7 need? | About **eight people** on one rotation, each on call at most a quarter of the time [S-462]. Below that we do not promise minutes at night. A partner may cover it; that is a business choice |

## Field work becomes packs
1. A client's quirks live in its own `.factory/` Policy and `AGENTS.md` [S-453].
2. A new skill lands first in the client's repo: they own it (value 9).
3. If it is generic, the factory engineer opens a **sanitized** pack pull request: no client name, code or data. If not, it is marked client-specific [S-450, S-451].
4. **Never a fork** of a pack or of the service for one client (decision 14).
5. Pack changes ride the rings. We track pack items reused per client [S-451].

## Defaults per firm size (ours)
| | Solo | 2–3 people | 5+ people |
|---|---|---|---|
| Roles | One person holds both | One each; each covers the other | Groups of 2–3 per set of clients [S-013] |
| Second person | A named backstop outside the firm: the client's tech lead or a partner, holding the runbook [S-463] | The colleague | Inside the group |
| Write access | Every session in the client's digest | Colleague's acknowledgement first | The same |
| Pack change review | Ring 0 is the check | Colleague | Code owners |
| Hours | Business hours; change lock for holidays | Business hours; a pager week with a backstop | Longer hours possible; 24/7 only near eight on rotation |
| Rings | 0 and 2; ring 1 from three clients | 0, 1, 2 | The same |
| Capacity view | Own review budget | Per operator; each client has a backup reviewer | Per group |

**Honest limit at Solo:** one person is engagement lead, factory engineer and operator. The client-held key, the digest and the outside backstop are the checks.

## New surface
In the service: no component, kind, field, event or door action. Two digest lines (operator sessions; days since the last drill), from events that already exist. On our side: one fleet list, one ring policy, one runbook per page, one sealed key per client. Named use: the owner's scope item and Q16.

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted, tied to named uses | Pass: list above |
| 2 | Own tool, same actions on every door | Pass: no new action; the client meets us through digest and chat |
| 3 | Vendor replaceable by configuration | Pass: grants and keys are the client's cloud's own; nothing here names a vendor in a manifest |
| 4 | Nothing written that a proven project provides | Pass: git tags, pull requests, CI, cloud roles |
| 5 | Holds if the agent is fooled | Pass: no agent holds operator access; one phished operator reaches one client for 60 minutes |
| 6 | Finishes alone; widening needs a human merge | Pass: runs queue at night; releases are human-merged |
| 7 | Non-engineer, no local setup | Pass: the client's work with us is the digest and one weekly meeting |
| 8 | Evidence from an executed run | Pass: release pull requests carry ring results and health output; drills are executed |
| 9 | Client holds and understands it | Pass: the key, the logs and the merge are the client's; on Line A we merge only by a written grant |

## Spikes before build
1. The 7-day age, the rings and the 14-day `patch.stale` fit without a false warning.
2. A 60-minute, per-client grant on the first Line A cloud.
3. One full drill on our own factory, timed.

## Owner questions (business, not decided here)
1. Response hours, credits and any 24/7 add-on or partner.
2. Does the vision's A4 "retainer with SLOs" mean business-hours targets? This design assumes yes.
3. Contract terms: the Line A merge grant, the right to reuse sanitized field work in packs, offboarding.
4. Price of the fixed per-client cost (meeting, patching, drill).
5. When to make the first hire, and who the solo backstop is.
