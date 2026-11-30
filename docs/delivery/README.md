# Client Delivery: Heartbeat and Handover — Design Draft v0

> Status: **draft for review** · 2026-11-30 · Closes the scope items "Handover and client understanding" (Q6, Q20) and "Weekly heartbeat: 7–8 numbers instead of status reports" (F-005, Q15). Research: S-422 to S-435, with S-014, S-057, S-147; F-003, F-005, F-006. Builds on: [telemetry](../telemetry/README.md), [signals](../signals/README.md), [context](../context/README.md), [new-product](../new-product/README.md), [onboarding](../onboarding/README.md), [agents](../agents/README.md), [factory-as-code](../factory-as-code/README.md), [operator model](../operator-model/README.md), [vision](../01-vision.md), [decisions](../decisions/README.md). *(spike)* marks a mechanism with no source record yet.

## Summary
Two things a client sees from us, both built from what the factory already records.

- **The heartbeat** is eight numbers per app in the weekly digest. Speed is never shown without stability. Each number is computed from recorded events and set beside the client's own "before" from onboarding. Nobody fills in a survey, and nobody is ranked.
- **Handover** is judged by one question: can the client's own people handle a change request without us? Documents do not answer it. Four exit checks do, and each is an ordinary work item that a client person completes.
- **The client keeps everything**: code, factory definition, context, packs, the service image, the run log, the accounts.
- **An installed factory stays alive** while two client people own it, use it and merge its updates.

Spec delta: none. New surface: one digest block, one skill, one plain-git script.

## Service vs skill
**The service** computes the heartbeat with one fixed script and shows it in the digest. It enforces nothing new. **The `core:handover` skill** drafts the exit work items, writes teach-back questions from `context/`, and fills the `HANDOVER.md` template. **People** lead the changes, judge the teach-back and sign the exit.

## The heartbeat
Coram replaced status reports with seven or eight weekly numbers, each with a defined "good" [S-057]. Ours are chosen to pull against each other, so that no single number can look good while the system gets worse [S-433].

| # | Number | Computed from | Onboarding "before" |
|---|---|---|---|
| 1 | **Changes released** per week | "released in `<app>@<version>`" comments from the client's release step (signals) | Merge frequency; deployment frequency where deploy events existed |
| 2 | **Lead time**, accepted brief to released: median and p75 | `brief.accepted` in the run log; the release step's completion time on the tracker item | DORA change lead time where deploy events existed; else none, and the report says so |
| 3 | **Change fail rate**: releases rolled back or reverted ÷ releases | "rolled back" comments; forge reverts carrying the same `Refs:` key | Revert and hotfix rate |
| 4 | **Change size**: median changed lines per merged pull request | Forge | Change size |
| 5 | **Review load**: pull requests waiting on a person ÷ `maxOpenPRs`, and median wait from ready to first human review | Forge timestamps; the lane's `maxOpenPRs` | Review wait |
| 6 | **Acceptance**: factory pull requests merged within 14 days ÷ opened | Forge; run link stamped on each pull request | None: new with the factory |
| 7 | **Cost per merged change** | Run cost in the run log, summed per work-item key ÷ merged keys | None |
| 8 | **Spend on unmerged work**: share of the week's cost on items closed unmerged or open past 30 days | The same, joined to forge state | None |

**Rules**
- **Speed with stability.** Numbers 1 and 2 are always rendered with 3 and 4. Size is how AI output turns into instability [S-431]; one vendor data set found review time up 91% and change size up 154% at high adoption [S-434], and agent pull requests waited 5.3 times longer for pickup [S-147, S-435].
- **Against the client's own baseline**, never against vendor bands or DORA's survey tiers [S-431, S-432]. The baseline is the onboarding report, in the client's git. A number with no "before" says so; its first four weeks become the reference.
- **Per app, never blended**; lanes are a breakdown [S-432]. **Never per person**: rows are grouped by app and lane, and telemetry holds only opaque IDs [S-430, S-433].
- **No self-reported time saved.** Developers who felt 20% faster were measured 19% slower [S-429]. The footer reads: "measured from events; not a with-and-without-AI comparison".
- **Medians and p75**, because times are skewed [S-435].
- **Cost.** The service reads its own run log, never Langfuse: the ingest key cannot read, and traces are never read back (decision 26). Langfuse's session view, keyed by work item, is the link for detail. On a flat-rate plan the figure is the harness's notional cost, and the digest labels it so.
- **What it cannot show:** understanding. Velocity and DORA numbers are blind to comprehension debt [S-014]. The exit checks below cover that.

**Where it shows.** One block at the top of the weekly digest, at every door (CLI, MCP, chat), for apps the reader can read on the forge. The digest already carries the "Needs you" items; the weekly meeting is built on it (operator model). No dashboard and no store: the script recomputes from the run log (rows kept 12 months), the forge and the tracker.

**A miss.** A fail rate above baseline, or review load above 1.0, for two weeks adds one line that names the lever: lower `maxOpenPRs` or shrink `mergeTiers.autoMerge`. A person makes that change by pull request. Nothing changes by itself.

## Handover
A program stays alive only while people hold its theory and can answer modification requests [S-422]. Agents may draft intent (decisions, context), but shared understanding must be rebuilt by people, and merging a document is not proof of it [S-427, S-014]. So the exit is a set of work items in the client's tracker, each with an accountable client person [S-424].

| Exit check | What the client does | Evidence | Source |
|---|---|---|---|
| **Client-led change**, one per app | A named owner takes a real request from brief to release through their own door. We advise only | The item's run links and release comment | S-422, S-424 |
| **Teach-back**, one per app | The owner sketches their area, then explains one agent-written change (plan, how it was verified) and one decision record. One of us checks it against `context/system-map.md` and the run's evidence. Gaps become raised context gaps | Checklist in the handover pull request | S-427, S-428 |
| **Reverse-shadow window** | Client owners run the "Needs you" queue as primary; we watch. The window includes one Policy change, one pack-update merge and one emergency-key drill | Digest for the window; drill result | S-425 |
| **Bus-factor script** | Plain git plus the forge, in the core pack. Per app and for `.factory/**` it counts the people who **led or merged** changes, not commit authors, since agents write most commits. Pass: at least two client people, both with merge rights | Script output: counts, no names | S-426 |

Before the window closes, the owner merges one "next intentions" decision record [S-423]. Evidence lands in one pull request that updates `HANDOVER.md` (new-product) with three sections: code, engineering, process [S-424]. An existing codebase gets the same file.

**Honest limits.** The bus-factor measure was built for human commits and is unproven on agent-written repos [S-426]. The teach-back evidence comes from students using a chat assistant [S-428]. No source gives a tested exit threshold [S-424]. A solo founder cannot reach two owners: the script records the gap, and the founder names a backup person.

## What the client keeps
Everything that runs (value 9):

| Asset | Where it lives |
|---|---|
| Code, `AGENTS.md`, `context/**`, decisions | The client's repos |
| `.factory/`: policies, skills, lock | The client's control repo |
| Packs | The client's mirror, one `packs.allow` line (factory-as-code) |
| Service image | A pinned, self-hostable image (vision §11.3) |
| Run log | Postgres on the client's host; on Line A, a dump at exit |
| Traces and cost history | The client's Langfuse organisation |
| Forge, platform and vendor accounts | Client-owned organisations |
| Emergency key | The client's vault (operator model) |
| Baseline and heartbeat | The onboarding report in git; recomputable from the above |

If the service stops, context and skills are plain Markdown that any coding agent reads (context).

## After we leave (Q20)
Abandoned projects survived in 41% of cases, and mostly when someone who **used** the project and had push access took over [S-426]. A platform that carries the practice needs far less handover per app [S-425]. So:

1. **Two owners.** `CODEOWNERS` for `.factory/**` names two client people. The bus-factor script runs quarterly in the client's CI.
2. **Updates stay pull requests.** Pack, image and runner updates arrive as pull requests the client merges (security, agents). With no upstream, the factory runs on its pins, and the digest lines that already exist (`patch.stale`, `retiresOn`) say what is ageing.
3. **Use is visible.** Zero released changes for four weeks is a digest line.
4. **The drill continues**: emergency key and kill switch, every 90 days.
5. **B3 Factory Care is optional.** It supplies updates and a responsive maintainer; the factory does not need us in order to run.

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Heartbeat | One app; CLI or chat | Per app; chat; weekly meeting | Per app and lane; client's on-call sees 3 and 5 |
| Client-led change | One, by the founder | One per app | One per app and area owner |
| Teach-back | 30 minutes | One hour per app | Per area |
| Reverse shadow | 1 week | 2 weeks | 4 weeks |
| Bus factor | Founder plus a named backup | 2 with merge rights | 2 per app and for `.factory/**` |
| Line | A: checks at contract end | A or B | B: checks close B2 Calibrate |

## New surface
One digest block (eight lines and a footer) from one fixed script; one skill, `core:handover` (checklist, teach-back questions, the `HANDOVER.md` template moved from `core:new-product`); one plain-git script; two digest lines (miss, no use). No component, kind, field, store, event or door action. Named uses: the owner's two scope items, F-005, F-006 implication 6.

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted, tied to named uses | Pass: list above |
| 2 | Own tool, same actions on every door | Pass: the digest at every door; exit checks are tracker items |
| 3 | Vendor replaceable by configuration | Pass: numbers come from the run log, forge and tracker seams; none from Langfuse |
| 4 | Nothing written that a proven project provides | Pass: DORA definitions, git, the forge API; one small script each |
| 5 | Holds if the agent is fooled | Pass: fixed scripts over service records; cost uses numbers reported by the harness, labelled as such |
| 6 | Finishes alone; widening needs a human merge | Pass: nothing waits on the heartbeat; a miss only suggests a pull request |
| 7 | Non-engineer, no local setup | Pass: the digest in chat; a client-led change through any door |
| 8 | Evidence from an executed run | Pass: every number is computed from events; exit checks cite runs and releases |
| 9 | Client holds and understands it | Pass, with the solo limit above: holding is the table, understanding is the four checks |

## Spikes before build
1. Completion time of a tracker item, read through the tracker door.
2. "Led or merged" from forge data, on one agent-heavy repository.
3. One heartbeat computed by hand for our own factory.

## Owner questions (business, not decided here)
1. Is passing the exit checks a contract term, and who pays for the client's hours?
2. May a solo founder exit with one owner and a named backup?
3. Is the heartbeat the proof of value in the contract (Q15), or information only?
4. Does a Line A exit include the image and run-log dump at no charge?
