# Client Delivery: Heartbeat and Handover

> Final design, 2026-11-30, from [draft v0](drafts/v0.md) and reviews A, B, C in `drafts/`. Closes "Handover and client understanding" (Q6, Q20) and "Weekly heartbeat" (F-005, Q15). Research: S-422 to S-435, S-014, S-057, S-147. Fits F-003, F-005, F-006, [telemetry](../telemetry/README.md), [signals](../signals/README.md), [onboarding](../onboarding/README.md), [new-product](../new-product/README.md), [operator model](../operator-model/README.md), [runtime](../runtime/README.md), [cost](../cost/README.md) and [code health](../code-health/README.md). "Ours" marks a default with no source; *(spike)* marks behaviour not yet proven.

## Summary
The client sees two things from us, both built from what the factory already records.

- **The heartbeat** is at most eight numbers per app, at the top of the weekly digest. **This design is its only home**: cost and code health define inputs, and no other design adds a standing weekly number. Speed is never shown without stability. A "before" is shown only where it is computed by the same rule.
- **Handover** is not a phase. From month one, client people lead changes and run the "Needs you" queue. Three exit checks and one `CODEOWNERS` line confirm it, recorded in the existing `HANDOVER.md`.
- **Nothing is produced at exit.** The client holds the dump, the image and the handover file from week one, so an abrupt exit loses nothing.
- **A factory with no owner stops merging alone.**

Spec delta: none. New surface: one digest block, two digest lines, one fixed merge rule, one invariant. No skill and no script beyond the heartbeat's.

## Service vs skill
**The service** computes the heartbeat with one fixed script, shows it in the digest, and applies the no-owner rule. **Skills:** none new; the `HANDOVER.md` template in `core:new-product` gains one section. **People** lead changes, do the teach-back, and merge the exit pull request.

## The heartbeat
Coram replaced status reports with seven or eight weekly numbers [S-057]. Ours pull against each other, so none can look good while the system gets worse [S-433]. The heartbeat is information only; the contract's test is the [value](../value/README.md) verdict (owner, 2026-11-30).

| # | Number | Rule | Before |
|---|---|---|---|
| 1 | **Changes released** | Work items completed in the window and not reopened. Item status through the tracker door | None |
| 2 | **Lead time**, median | From `brief.accepted`, or from run start on event-triggered lanes, to item completion | None |
| 3 | **Change fail rate** | Merged changes reverted or hotfixed ÷ merged changes, by onboarding's rule; after install, reopened items are added | Yes |
| 4 | **Review wait**, median | Pull request ready to first human review [S-147, S-435] | Yes |
| 5 | **Merge rate** | Factory pull requests that needed a person, merged within 30 days ÷ opened [S-435]. Auto-merged ones are excluded | None |
| 6 | **Model cost per accepted change** | As [cost](../cost/README.md) defines it: proxy-log tokens of every run, failed ones included, ÷ accepted changes | None |
| 7 | **Review minutes per accepted change** | As cost defines it *(cost spike 2)* | Yes |
| 8 | **Health-gate trips** | Failed `code-health` checks, as [code health](../code-health/README.md) defines them; "not measured" where no job runs | None |

**Rules**
- **Eight is the cap.** Other designs get event lines (shown only when a threshold trips, such as 80% of the monthly budget) and detail behind each number's link: p75, waste by reason, cache share, debt left, change size.
- **Speed with stability.** Numbers 1 and 2 are always rendered with 3, and 5 beside 3, so rubber-stamping shows [S-431, S-434].
- **Like-for-like baseline.** At install the same script runs once over the pre-install history and commits the result as a weekly series with counts ([value](../value/README.md) judges against its trend). Only 3, 4 and 7 have inputs from before. For the others the first four weeks are shown as "early weeks", never as a baseline [S-500]. The one asymmetry (reopened items in 3) can only count against us. No vendor bands, no survey tiers [S-431, S-432].
- **Release data.** Completion is read as item status, so the client's CI release step and a tracker's native releases count alike. A cross-app item counts when a person completes it (decision 21). A rollback reopens the item (signals): it leaves 1 and joins 3. With no release step, 1 and 2 read "no release data", never zero. The service still reads no deploy event.
- **Small counts.** Every number shows its count. Under 10 events in the week, the window is the last four weeks. Under 10 there too, the block shows counts and totals only.
- **No per-person numbers.** A lane breakdown needs three people active in it; otherwise it rolls up to the app. Numbers 4 and 7 need three reviewers in the window, or they are hidden: at Solo the block has six numbers. The Results page is the one exception: with one owner and no `levels`, they see their own two numbers, which hide again when a team is set up. Rows carry opaque IDs only (telemetry) [S-430, S-433].
- **Cost.** The service reads its own per-run sums (cost invariant 1), never traces (decision 26). On a flat-rate plan number 6 is labelled "at list price, not a bill". If telemetry spike 1 fails it is labelled "harness-reported".
- **Every run counts** in 6, with or without a work item; replay spend stays apart (cost).
- **No self-reported time saved** [S-429]. Footer: "measured from events; not a with-and-without-AI comparison".
- **Readers.** The block shows only apps the reader can read on the forge, cost included.

**A miss.** Number 3 or 4 worse than its reference for two windows, each with at least 10 events, adds one line naming the lever: lower `maxOpenPRs` or shrink `mergeTiers.autoMerge`. Code health's "trend worsens" line is this line. A person makes the change by pull request.

**No store, no dashboard.** The script recomputes from the run log (rows kept 12 months), the forge and the tracker door. Understanding is not measurable this way [S-014]; the exit checks cover it.

## Handover
A program lives while people hold its theory [S-422]; merging a document proves nothing [S-427, S-014]. There is no handover phase [S-424]: the work below starts in month one, and exit only confirms it. The four checks are a contract term, and each side pays its own people's time (owner, 2026-11-30).

| Exit check | What the client does | Evidence |
|---|---|---|
| **Client-led change**, one per app | A named owner takes a real request from brief to release through their own door. We advise only | The item's run links |
| **Teach-back**, one per app | The owner explains one agent-written change and one decision record. Questions come from `ask` (context). Gaps become raised context gaps | "Done, date" and the gap links. No grading in git |
| **Client primary** | Client owners run "Needs you" as primary for a window that includes one Policy change, one pack-update merge and one drill [S-425] | The window's digests |
| **Two owners** | `CODEOWNERS` for `.factory/**` names two client people, each of whom led a client-led change | The file |

- **Record.** `HANDOVER.md` exists from onboarding (new-product; `core:onboard` proposes the same file for an existing codebase). Its template gains one section: the four checks, the owners, where the dump and image live, and next intentions [S-423].
- **No bus-factor script.** Checks 1 and 4 prove the same thing, and the measure is unproven on agent-written repos [S-426].
- **Exit with open checks is allowed.** They are listed in `HANDOVER.md`, and the exit pull request empties `mergeTiers.autoMerge`. The client merges it; widening again is their own pull request.

## Continuous export
- **Dump.** The nightly encrypted dump (runtime) goes to client-held storage on both lines, and the client's vault holds the dump key beside its account-owner login, the break-glass path (operator model). Each 90-day drill (operator model, Access) also decrypts and lists the latest dump.
- **Image.** The pinned image sits in the client's registry beside its pack mirror from week one (vision §11.3).
- Everything else already lives in the client's repos, forge, tracker and backend organisation (value 9). Context and skills are plain Markdown any coding agent reads.

## After we leave (Q20)
New maintainers of surviving projects were mostly people who used them [S-426].

1. **No owner, no auto-merge.** If no person in `CODEOWNERS` for `.factory/**` has merged a pull request or accepted a brief for **8 weeks** (ours), or the file names nobody, the service decides every merge as approve-merge. One digest line and one chat notice say so. An owner's next merge lifts it. Runs continue; pull requests queue under `maxOpenPRs`.
2. **Duties have doers.** The two owners hold the drill; "days since last drill" is the alarm (operator model).
3. Updates stay pull requests (security, agents). B3 Factory Care is optional.

## Invariants
Existing: decision 26; telemetry 1 to 3; signals 1; cost 1; always-human `.factory/**`; operator model's drill. New:
1. With no active owner of `.factory/**`, nothing auto-merges.

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Window | Rolling four weeks | Weekly, counts shown | Weekly |
| Breakdown | App; six numbers | Lane at three people | App and lane |
| Client-led change | One, by the founder | One per app | Per app and area |
| Client primary | 1 week | 2 weeks | 4 weeks |
| Second owner | A named backup who holds the break-glass login (operator model) and does one drill before exit | Second owner | Two per app |
| Checks confirm | Line A: from month one | A or B | B: close of B2 Calibrate |

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted | Pass: Summary. Uses: the two scope items, F-005, F-006 |
| 2 | Doors | Pass: the digest at every door; checks are tracker items |
| 3 | Seams | Pass: run log, forge and tracker door; nothing from the backend |
| 4 | Borrow | Pass: forge and tracker data, onboarding's rules; one script |
| 5 | Fooled agent | Pass: cost from the proxy log; the no-owner rule only narrows |
| 6 | Autonomy | Pass: nothing waits on the heartbeat; lifting the rule takes a human merge |
| 7 | Non-engineer | Pass |
| 8 | Evidence | Pass: every number has its count and links to runs |
| 9 | Client owns | Pass for holding. **Exception at Solo** for "understands": one owner plus a backup ([values exceptions](../decisions/README.md)) |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| Cost from the harness | A | Cost's proxy-log definition | Value 5 |
| Two heartbeats, twelve numbers | A, B | One block here, capped at eight | One home |
| Change size, unmerged spend, open ÷ cap, p75 | B | Cut to detail | Gated, or already inside 5 and 6 |
| Lead-time start on event lanes | A | Run start | No accept exists there |
| Native releases, cross-app, rollback | A | Item status and reopen | Already at the tracker door |
| Unlike baselines | A, C | Same script on both sides, or none | Honest as contract proof |
| Small counts | C | Count shown; minimum 10 | No panic line |
| Per-person at small sizes | C | Roll up or hide under three | S-430 |
| `core:handover`, template move | A, B | Extend the existing template | Runs once; fixed list |
| Bus-factor script, quarterly job | B | Cut | Checks 1 and 4 cover it |
| Line A abrupt exit | C | Dump and image client-held from week one | Value 9 |
| Solo backup | C | Holds the key, one drill; exception recorded | A name is not an owner |
| Never-owning client | C | Start in month one; exit empties auto-merge; 8-week rule | An end state; thin wins over a deadline |
| "14 days"; S-426 misread; vision §11.3 | A | 30 [S-435]; corrected; cited as a constraint | Sources |

## Spikes
1. Item completion and reopen times through the tracker door.
2. One heartbeat computed by hand for our own factory.

## Owner questions (business)
None open. Answered 2026-11-30 ([decision log](../decisions/README.md#round-7-owner-answers-2026-11-30), Round 7):
1. The exit checks are a contract term; each side pays its own people's time (C4).
2. The heartbeat is information only; the [value](../value/README.md) verdict is the contract's test (C5).
3. A departing client keeps the image under a perpetual licence to keep and run what it has (L1).
