# The Attended Lane

> Final design, 2026-11-30, from [draft v0](drafts/v0.md) and reviews [A](drafts/review-A.md), [B](drafts/review-B.md), [C](drafts/review-C.md) in `drafts/`. Research: Q34, [F-029](../../research/findings/F-029-attended-lane.md) (S-562 to S-576, S-582 to S-601). Fits F-003 lane C, ADR-0003, [model access](../model-access/README.md), the [operating model](../03-operating-model.md), [security](../security/README.md), [identity](../identity/README.md), [telemetry](../telemetry/README.md) and [delivery](../delivery/README.md). *(ours)*: our own number. *(unverified)*: no source record.

## Summary
Engineers who are actively developing run several agent sessions at once and lose track of them [S-571]. The **attended lane** is lane C, formerly "human hours": the person drives their own agents, in their own tool, on their own seat. Lanes A and B are the **unattended lanes**. Attended work stays on the same production line: same work items, same skills, same gates, one quality bar.

The factory builds no cockpit. It adds four things no single tool holds:
1. **One view.** A person's own `session` pull requests appear in their "Needs you", next to their unattended items.
2. **A review budget that binds.** The `session` lane's `maxOpenPRs` limits how many attended pull requests reach reviewers at once.
3. **Handoff through the branch**, in both directions, with no lock.
4. **A takeover check**, so files written in a sandbox do not load unseen on a person's machine.

**Spec delta: none. New service action: none. New store, kind, field or telemetry attribute: none.**

| New surface | Named use | New or restated |
|---|---|---|
| Name "attended lane" | Owner's request, 2026-11-30 | Rename of lane C |
| Own `session` pull requests in "Needs you", with overlap | One view of what needs the person | New rows on an existing read |
| `session` lane `maxOpenPRs` applied at the review step | Reviewers are not flooded (value 8) | Existing field, one new rule |
| A run starts from the requester's open `session` pull request | Hand unfinished work to the factory | One new service rule |
| Takeover check and `--reviewed <commit>` | Review C blocker 1 | New, in the local launcher |
| Live-run refusal; own-count print | Review C blocker 2; early warning | New, in the local launcher |

## Service vs skill
- **The service enforces** the lane number at the review step, builds the rows, and starts a handed-over run from the right commit.
- **The launcher** (`factory start`, a local CLI, not a service action: model access) runs the takeover check, refuses on a live run and prints the person's count.
- **Kit start text** says: plan first [S-567]; one item, one branch, one worktree per session; before handing over, write what is done and what is next into the brief.
- **People** stop runs, close superseded pull requests and choose their session tools.

## Attended vs unattended
| | Unattended (A, B) | Attended (C) |
|---|---|---|
| Driver | The factory's agent, in a sandbox | The person, in their own tool |
| Questions | Parked in "Needs you" | Asked live, in the person's tool |
| Spend | Metered and capped ([cost](../cost/README.md)) | The seat; uncounted |
| Branch | `factory/**`, written only by the service | Any other branch |
| Item, brief, gates, merge tiers | The same | The same |

How a session starts is unchanged: [model access](../model-access/README.md), "Launch with your own agent". No item, no start (signals 1).

## One view
"Needs you" ([actors](../02-actors-and-journeys.md) §6) gains the person's own attended work. The rows are built on read from the forge. Nothing about a session is stored.

| Row state | Source |
|---|---|
| Draft, or branch pushed with no pull request | Forge |
| Waiting for a review slot | Lane number, below |
| In review; changes requested | Forge |
| Checks red; base conflict | Forge |
| Approved, not merged | Forge |

- **Overlap.** A row lists file names it shares with other open pull requests on the app, from the changed-file lists the service already reads for merge tiers. It is a hint. Git and the forge's merge queue decide real conflicts.
- **Read rights.** Names show only where the viewer can read the other pull request; otherwise a count, as actors §6 already rules.
- **Pull, not push** [S-563]. The rows add no notification.
- **Limit, stated plainly.** A local session that has pushed nothing is invisible to the factory. Its live question stays in the person's tool.

## A review budget that binds
The limit is review, not the tool [S-565, S-566].

- The `session` lane's `maxOpenPRs` means what it means on every lane: at most that many of the lane's pull requests are in front of reviewers.
- The factory cannot stop a person opening a pull request, and never locks their tool (value 2). So it gates **its own surface**. A ready `session` pull request gets its review brief, and enters reviewers' "Needs you", only while the lane has room. The rest wait, oldest first, with a pending status that says so.
- Draft pull requests and scout work never count [S-562].
- **Early warning.** `factory start` prints the person's own unreviewed count and the lane's waiting count, then opens. The warning starts at 3 *(ours; one kit default)*.
- The count is shown to that person only. It is not stored or exported (delivery, "no per-person numbers").
- Paid review slots (decision 42) are unchanged: a slot is a unit of an unattended lane's `maxOpenPRs`.

## Handoff through the branch
Git carries the code [S-591, S-593]. No conversation moves, and there is no hold to expire.

**One writer per branch, by existing rules.** Runs write only `factory/**` (identity). The launcher never writes there: it always creates the person's own branch. If someone pushes to a run's branch by hand, the run's next push fails closed *(unverified: assumes the service never force-pushes)*.

**Attended to unattended.**
1. The person pushes, updates the brief and requests the item at any door. A changed brief needs a new accept (operating model, stage 3).
2. The run is an ordinary lane A run: the accepter's level, the budget and that lane's `maxOpenPRs` apply. Its pull request takes a review slot like any other.
3. New rule: if the requester has an open `session` pull request on the item, the run's `factory/<key>` branch starts at that head, not at base.
4. The person closes their own pull request. Left open, it keeps counting against the `session` lane.

**Unattended to attended (takeover).** `factory start <item>` on an item with a run branch:
1. **Refuses while the run is `queued`, `running` or `waiting`.** It prints the state and stops nothing. A person ends the run with the existing run-level kill switch (identity). No start can end someone else's run.
2. **Runs the takeover check.** It diffs the `factory/**` branch against its merge base. If the diff touches security's never-auto-merge list, a dependency manifest, a lockfile or an always-human path, it prints the files and stops. The person reads them on the forge, then repeats the command with `--reviewed <commit>`. Only that commit opens.
3. Opens the person's agent on a new branch from that commit. The person closes the run's pull request.

The list is security's, built into the CLI: no new list. `--strict-mcp-config` still applies (model access).

## Telemetry and privacy
- The service exports no new span or attribute. The launcher sets no telemetry variable. An attended session is not a run and has no trace.
- **Harness telemetry is not ours.** It carries an email, account IDs and active time [S-592], which telemetry invariant 2 forbids. If a client turns it on, it goes to a project that is not the factory's. It is monitoring of employees, so decision K6 and the [shadowing](../shadowing/README.md) consent rules apply first.
- No session-state hook, no activity history, no per-person number in the digest or the heartbeat.

## What stays in the client's own tools
Session boards, agent views, multiplexers, worktree managers, live notifications, conversation handoff, local conflict checks (Clash [S-600]) and automatic fix-up of red pull requests [S-582, S-591]. We depend on none: three tools we read shut down, pivoted or changed brand (F-029).

## Invariants
Pointers first: signals 1 (no item, no start); identity 6 (the service publishes only to the run's branch); security 3 (never-auto-merge paths); telemetry 2 (allow-list); model access (the brief is data; no widened rights).

**New (2):**
1. `factory start` never stops, resumes or writes to a run. It opens a `factory/**` branch only as a new branch, and only after the takeover check.
2. A `session` pull request beyond the lane's `maxOpenPRs` gets no review brief and no place in reviewers' "Needs you" until one clears.

## Defaults per size
| | Solo | Startup | SMB |
|---|---|---|---|
| `session` lane `maxOpenPRs` *(ours; pilots tune)* | 2 | 5 | 10 |
| Own-count warning | 2 | 3 | 3 |
| Takeover check | On, no switch | The same | The same |
| Harness telemetry | Off | Off; the client's choice under K6 | Off until K6 is met |

At Solo one person is requester and reviewer; auto-merge is off (security).

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted, each with a use | Pass: the table above |
| 2 | Own tool, every door | Pass: any `factory start` agent; "Needs you" and request are the same on every door. The launcher is CLI by design (model access) |
| 3 | Vendor by configuration | Pass: no vendor named; the agent table lives in model access |
| 4 | Nothing rebuilt | Pass: git, the forge's pull-request states and file lists |
| 5 | Holds if fooled | Pass: runs cannot write a person's branch; files that load on open are stopped by a fixed check. Residual: other run-written code executes when the person or their agent runs it, as with any checked-out pull request |
| 6 | No waiting; human merge to widen | Pass: a handed-over run is an ordinary run; the lane number changes by pull request |
| 7 | Non-engineer, no setup | Pass by the unattended lanes; the list is on every door. The attended lane itself needs a local agent |
| 8 | Executed evidence | Pass: reviewers receive an attended pull request only with its review brief, and only within the lane number |
| 9 | Client holds it | Pass: branches, pull requests and the lane number are in the client's forge and `.factory/` |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| Takeover loads sandbox-written files | C | Launcher check against security's list; `--reviewed <commit>` | Safety blocker; fixed check, no new list |
| Hold with no end; start stops anyone's run | A, B, C | No hold. Start refuses on a live run and stops nothing | Branch rules already give one writer; no new action |
| Advisory cap does not protect reviewers | C | Lane `maxOpenPRs` gates the review step; the print stays advisory | Attention wins (tensions); our surface, not their tool |
| `maxOpenPRs` with two meanings; spec sentence | A, B | One meaning, per lane; spec delta none | The per-person count is a print |
| Fix-up (babysitting) | A, B, C | Cut; the client's tools. Reopen after O1 closes, on a named need | Rests on open item O1; vendors ship it |
| State hook | B, C | Cut | One harness; activity monitoring (K6) |
| `TRACEPARENT`, resource attribute | A, B, C | Cut both | No run, so no trace; harness records carry an email |
| Brief fields "allowed paths", "done when" | B | Cut; plan-first is kit text | Acceptance criteria and path tiers exist |
| `merge-tree` in the service; `factory/mergeable` | B | File-name overlap from lists already read | No service checkout; review C's real-conflict check stays local |
| Overlap leaks private items | A, C | Names by forge read rights, else a count | Actors §6 |
| Four ask moves; wrap-up skill; size table of options | B | Cut; one kit paragraph | Restated or unused |
| "Never the only approver" | A | Dropped; merge tiers govern | A finding, not an enforced rule |
| Pull request after a mode switch | A | A run's pull request takes a slot; a session's counts in its lane | Decision 42 unchanged |
| Cap citations; "no conversation moves" | A | Number marked *(ours)*; claim narrowed to "git carries the code" | Sources measure sessions |
| One person fills the lane | — | Oldest first; the print warns | No fairness engine before a client needs one |

**Pointer for other owners, no edit made:** F-003 still says "human hours".

## Owner questions (business)
1. **Price.** The `session` lane's number is not a paid review slot here. Should Evolve price it, or include a fixed number?
2. **Offer.** Is the attended lane part of every offer, or only where the client's engineers are in scope (Evolve)?
