# Proving Value Against the Baseline

> Final design, 2026-11-30, from [draft v0](drafts/v0.md) and reviews A, B, C in `drafts/`. Closes "Proving value against the baseline" (Q15). Research: S-496 to S-509, S-394, S-429 to S-435. Fits [delivery](../delivery/README.md) (owns the heartbeat and its script), [cost](../cost/README.md), [onboarding](../onboarding/README.md), [model access](../model-access/README.md) and the [factory-as-code spec](../factory-as-code/README.md). "Ours" marks a default with no source; *(spike)* marks behaviour not yet proven.

## Summary
We prove value with three files the client holds, all computed by the heartbeat script from what the factory already records.

- **Criteria and a baseline series**, merged by the client before the first lane opens. They say which number is judged, how big a change the client's own history could show, and what happens if the answer is "no better" or "cannot tell".
- **A value note at weeks 12 and 24**, then every 12 weeks. Each judged number gets one of three words: **better**, **no better**, **cannot tell**. Week 12 can only count against us; "better" stands from week 24.
- **Cost in the same note**: every known line, with model spend as a band against a reference fixed at install. Saved time is capacity, never cash.

"Cannot tell" is a valid result. For a Solo client or one with no history it is the expected one, and the terms then rest on plain facts.

Spec delta: none. No skill. New surface: one series mode on delivery's script; one folder, `.factory/value/`, with three kinds of file; one digest event line. Named use: Q15, delivery's owner question 2.

## Service vs skill
**The service** runs delivery's fixed heartbeat script in a second mode, over any range of weeks, and opens the result as a pull request. No run and no model takes part: an agent cannot write under `.factory/**`, and the digest line shows the service's own result, so an edited file disagrees with the digest. **Skills:** none. `core:value` is cut: a script that computes every number is a fixed rule, and a sandboxed run can read neither the run log nor review events. **People** write and merge the criteria and merge each note. **The client** can rerun the same script in its own CI on the committed series, with no service and without us.

## 1. What is pinned at install
The service opens one pull request with `.factory/value/criteria.md` (a template) and `baseline.csv` (the script's weekly series over the pre-install history, with counts). Both sit on an always-human path. The script reads them as merged before the app's first run row.

- **Never merged, or too little history:** every note says "cannot tell: no baseline agreed before install". Nothing blocks the lane.
- **Later edits** are printed with date and author. An edit to the constants or to "other changes" is expected. An edit to the first three lines below voids the verdict: "cannot tell: criteria changed".
- **The committed series is the evidence.** Forge history changes; the note prints how many weeks a fresh recompute differs.

| Criteria line | Content |
|---|---|
| Outcome | The business reason, in the client's words [S-500] |
| Judged numbers | One **primary** (3 or 4) with its direction; number 3 is always the **guard**, with a not-worse margin in points |
| Smallest detectable change | Computed, never typed (§3) |
| Excluded weeks | Holidays and release freezes, named in advance, dropped on both sides |
| Other changes | Hires, re-organisations, big releases: dated, listed, never removed [S-499] |
| Terms | Two required lines: "if no better" and "if cannot tell or no history" (§5). While either is blank, every note prints "no term agreed" |
| Constants | Our fee, seats, hosts, telemetry plan, the client's hourly rate, the reference monthly spend. Entered once; changed by pull request |

## 2. Which numbers have a true "before"
| Heartbeat number | Judged? | Why |
|---|---|---|
| 3 Change fail rate | Yes, as **reverts and hotfixes ÷ merged changes**, onboarding's rule on both sides | Reopened items exist only after install: a built-in step [S-499]. They are shown beside the judged figure, not in it |
| 4 Review wait | Yes, as primary only. Labelled "client-controlled"; never triggers a term alone | The client sets review speed |
| 7 Review minutes | Shown, not judged | It falls mechanically as `mergeTiers.autoMerge` widens, and rests on cost spike 2 |
| 1, 2, 5, 6, 8 | Shown "since install" | No before. No speed claim is ever judged |

**Gaming, both sides.** Small or auto-merged changes would swell number 3's denominator, so it is computed twice, with and without auto-merged changes, and the worse reading is judged. The hourly rate is fixed in the criteria. A change listed after a note is merged does not alter that note.

## 3. The judgement
- **Week 0** is the week of the app's first run row, per app. Weeks 1 to 4 are never judged: ramp-up and novelty [S-500, S-394]. Week 12 judges weeks 5 to 12; week 24 judges 5 to 24 and governs, because early gains fade [S-394] and a surprising result needs a replication [S-502].
- **Method.** Interrupted time series: the judged weeks against the baseline's weekly series **and its trend**, not one "before" figure [S-499]. One model per number, fixed in the script: a level change, a pre-trend, a proportion model for number 3, log scale for number 4, errors robust to autocorrelation, from a proven statistics package *(spike 1)*. One interval level, 95%, everywhere. Baseline minimum: 12 weeks with 10 events each (ours).
- **Smallest detectable change (d).** S-502's "2.8 standard errors" is for a difference between two arms; v0 applied it to one weekly mean. Instead the script simulates [S-499]: from the baseline's own counts and noise, d is the smallest true change the rule below calls "better" in 80% of 1,000 series. It also runs the method on every possible fake install date inside the baseline [S-498]; if the largest change "found" there is bigger, that is d.
- **The rule.**

| Word | When |
|---|---|
| **Better** | The whole interval is on the good side of zero, **and** the guard's interval lies inside its margin |
| **No better** | The interval rules out an improvement of d, or lies wholly on the bad side (printed "no better: worse") |
| **Cannot tell** | Anything else. Forced when: the baseline is short; d exceeds the number's whole baseline level; an "other change" is dated inside the judged weeks |

- **Wording** is always "since install (factory, onboarding fixes, listed changes)". Twelve baseline weeks cannot show a season; the note says so, and shows the same calendar weeks a year earlier where history exists.
- **Stagger.** Not a default: apps two weeks apart are all on inside the novelty window, and two to four apps give no power. Only where the client itself holds a comparable app back for 12 weeks or more does its series go on the same chart, labelled "one app, not a control group". Never adopters against non-adopters [S-497].

## 4. The value note
One file per judging week, `.factory/value/week-NN.md`, linked from one digest event line.

1. **Verdicts:** per judged number the word, estimate, interval, counts, d, and one chart: trend, projection, actual weeks.
2. **Facts since install:** accepted changes, reverts, heartbeat 1 to 8 as series, delivery's exit checks done.
3. **Cost, "all known lines":**

| Line | Source | Label |
|---|---|---|
| Fee, seats, hosts, telemetry plan | Constants | "As entered on <date>" |
| Model spend | Run rows (cost invariant 1); on a flat-rate plan the plan price, with use "at list price, not a bill" | Measured; "harness-reported" in count mode |
| Review time | Cost's Σ review minutes × the fixed rate; hidden under three reviewers | "A floor" |
| One-off work | Constants | Own line, never in a ratio [S-507] |

- **Spend band:** each month's spend, the lowest and highest month, against the **reference** in the criteria. The monthly cap moves (cost re-sizes it), so it is shown only as dated changes, with days spent at 80% or more.
- **Per lane:** a pointer to number 6's detail, under delivery's three-people rule.
- **Capacity, not cash.** "Work the team reviewed instead of wrote." No hours-saved figure [S-429, S-505].

## 5. Solo and no-history clients
A team releasing ten changes a week cannot show a 20% change in twelve weeks (our illustration from S-502); a new product has no baseline at all. The criteria print d before any result exists, so this is known at install. The "cannot tell or no history" term must rest on facts in section 2 of the note: reverts, spend against the reference, exit checks. The owner's terms (2026-11-30): at "no better", the last month is credited and the client may exit free; at "cannot tell", a credit only if an agreed plain fact fails.

## 6. Never claimed
| Never | Why |
|---|---|
| A percentage without interval and count; "X times faster" | [S-496, S-502] |
| A vendor's multiplier or ROI figure as an expectation | [S-506, S-507] |
| Cash saved or headcount avoided | Saved time is not all output [S-505] |
| That agents alone caused a change | Onboarding fixes land with them [S-499] |
| Anything from weeks 1 to 4 | Novelty |

**Sales** gets one tally across all clients: started, left early, reached week 24, better, no better, cannot tell. No pooled effect size, no best client, no client named without written consent.

## Invariants
Existing: always-human `.factory/**`; cost 1; delivery's same-rule baseline, small counts and no per-person numbers. New: none.

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Judged | Usually nothing; guard if history allows | 3; 4 at three reviewers | 3 and 4, per app |
| Expected word | Cannot tell | Cannot tell or a direction | A verdict |
| Terms rest on | Facts | Guard, then facts | Guard per app |
| Contrast app | No | No | If the client holds one back |

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted | Pass: Summary |
| 2 | Doors | Pass: files and pull requests; the digest line at every door |
| 3 | Seams | Pass: run log, forge, tracker door |
| 4 | Borrow | Pass: a standard statistics package; no store |
| 5 | Fooled agent | Pass: no run computes, writes or merges any of it |
| 6 | Autonomy | Pass: nothing waits; unmerged criteria only yield "cannot tell" |
| 7 | Non-engineer | Pass: read and merge in the forge |
| 8 | Evidence | Pass: every word carries interval, counts and the series |
| 9 | Client owns | Pass: criteria, series, notes and script rerun without us |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| `core:value` cannot read inputs; an agent holds the pen | A, B, C | No skill; a mode of delivery's script | Values 1 and 5 |
| Service or client CI | A, B vs C | Service computes; CI can rerun on committed files | CI cannot read the run log |
| Criteria can drift | C | Pinned under `.factory/value/`; edits printed or voiding | Always-human path, no new rule |
| 2.8 × SE misapplied | A, C | Simulated from the judging model, floor from fake dates | S-499, S-498 |
| Words without a rule; many comparisons | A | Fixed rule; one primary; week 24 governs | S-502 |
| Guard cannot guard | A | Margin; guard "cannot tell" blocks "better" | Honest at small counts |
| Number 3's reopens; number 7 | A, C | Same-rule variant judged; 7 shown only | Delivery's heartbeat is unchanged |
| Stagger, random order | A, B, C | Cut to a client-held contrast | No client named it |
| Week origin, novelty | A | Week 0 per app; weeks 1 to 4 out | S-500 |
| Season, same-time changes | C | Excluded weeks; forced "cannot tell" | S-499 |
| Monthly note, invoice typing | B | Per judging week; constants once | S-505 asks quarterly |
| Ceiling from a moving cap | A, C | Fixed reference; cap changes dated | The cap is re-sized |
| Empty proof at Solo | C | Two required term lines on facts | The main market |
| Pooled sales record | C | A tally | No headline percentage |
| Outcome-unit pricing, reference percentages, CausalImpact | B | Cut; one owner question | Not design |

## Spikes
1. Criteria, d and one judgement computed by hand for our own factory, including the model choice.

## Owner questions (business)
None open. Answered 2026-11-30 ([decision log](../decisions/README.md#round-7-owner-answers-2026-11-30), Round 7):
1. The two terms (P8): "no better" means the last month is credited and exit is free; "cannot tell" means a credit only if an agreed plain fact fails. The value verdict, not the heartbeat, is the contract's test (C5).
2. No per-unit price (P9).
