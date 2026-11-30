# Proving Value Against the Baseline

> Draft v0, 2026-11-30. Closes "Proving value against the baseline" (Q15). Research: S-496 to S-509, S-394, S-429 to S-435. Fits [delivery](../delivery/README.md) (owns the heartbeat and the like-for-like baseline), [cost](../cost/README.md), [onboarding](../onboarding/README.md), [model access](../model-access/README.md), [operator model](../operator-model/README.md), the [vision](../01-vision.md) and the [values](../values/README.md). "Ours" marks a default with no source; *(spike)* marks behaviour not yet proven.

## Summary
We prove value with three things the client holds, all built from numbers the factory already records.

- **Success criteria, merged by the client before the first lane opens.** They name which heartbeat numbers should move, which way, the smallest change the client's own history could show, and the judging week.
- **One judgement at week 12**, repeated at week 24. It compares the weeks after install with the trend before it, and gives a range, never a bare percentage. "Cannot tell" is an allowed answer, and at Solo size the usual one.
- **A monthly value note.** It shows the all-in cost with every line labelled measured or estimated, and model spend as a band under the cap. Saved time is capacity, never cash.

Spec delta: none. Service change: none. New surface: one skill (`core:value`) holding one fixed script and two templates; one section in the onboarding report; one file per month. Delivery changes by one line (below).

## Service vs skill
**The service** does nothing new; the heartbeat script (delivery) and the run rows (cost) are the only inputs. **The skill** `core:value` runs its fixed script on the existing `schedule` trigger and opens the note as a pull request. The script computes every number; the model writes none. **People** write and merge the criteria, enter invoice lines, and merge the note.

## 1. Success criteria, before the first lane
A new section, "Success criteria", in the onboarding report. The client edits and merges it in the control-repo pull request that already has to merge before an app is live (onboarding §1), so there is no new gate [S-500, S-502].

| Line | Content |
|---|---|
| Outcome and scope | The business reason, in the client's words; lanes include ordinary work the client picks, not only easy wins [S-500] |
| Judged numbers | Chosen only from numbers with a same-rule "before": heartbeat 3, 4 and 7 (delivery). Number 3 is always a guard: it must not get worse [S-431, S-434] |
| Expected direction and shape | Up or down; a step or a slope; after what lag [S-499] |
| Smallest detectable change | Computed by the script from the pre-install weekly series: about 2.8 × the standard error of the weekly mean [S-502] |
| Placebo result | The same analysis on a fake date inside the pre-install history. If it "finds" a change, that number is not judged [S-498] |
| Judging weeks | 12 and 24 (ours for 24) |
| Other changes | Onboarding's own fixes (tests, CI), hires, releases: listed, not removed [S-499] |
| "No better" | What happens then. A contract term (owner question 1) |
| Expected dip | The first month may look worse; it is not read as failure [S-505] |

## 2. The method
- **Interrupted time series.** The post-install weeks are compared with the committed pre-install **weekly series and its trend**, not with one "before" figure [S-499]. Standard segmented regression from a proven statistics package; a client's analyst may run CausalImpact or a sceptical-prior analysis on the same committed file [S-498, S-501]. We ship neither.
- **Pre-install series.** At least 12 weeks with 10 events each (ours). Fewer means no judgement, said at install.
- **Several apps or teams.** Apps are already onboarded one at a time. Their order is drawn at random and committed with the criteria, two weeks apart (ours), six weeks in total at most. Apps on are compared with apps not yet on in the same weeks, by assignment [S-497].
- **Never adopters against non-adopters.** People who choose a tool differ from those who do not [S-497, S-434].
- **Throughput.** Heartbeat 1 and 2 have no "before", so no speed claim is judged. Onboarding's merge frequency and open-to-merge time may be added if the same fixed tool reruns after install *(spike 1)*.

## 3. The judgement
- **Week 12, not earlier.** Eight to twelve weeks is practice, not a measured threshold [S-500]. Early gains fade: in one field study only the first two months were significant, while complexity stayed up [S-394]. Hence week 24.
- **Form.** Per judged number: the estimate, a 90% interval (ours), the count, and one of three fixed words: **improved**, **worsened**, **cannot tell**. One chart: pre-trend, projection, actual weeks [S-499].
- **Reference points we do not promise:** controlled studies found about 21% faster on one task with a wide interval, and 26% more pull requests [S-496, S-497]; one found experienced developers 19% slower while believing the opposite [S-429].

## 4. The monthly value note
One Markdown file per month in the control repo, opened as a pull request and linked from the digest. It adds no weekly number (delivery).

| Line | Source | Label |
|---|---|---|
| Our fee, never indexed to token spend (model access) | Invoice | Measured; fixed |
| Model spend | Run log (cost invariant 1). On a flat-rate plan, the plan price | Measured; in count mode "harness-reported" |
| Seats (forge, tracker, harness) | Client's bills | Measured, or "client estimate" |
| Hosts, telemetry plan, any reserved capacity (only after three steady months, the client's own contract [S-509]) | Client's bills | Same |
| Review minutes × the client's hourly rate | Heartbeat 7 × a rate the client enters | Estimated; "a floor" (cost). Hidden under three reviewers |
| One-off costs (onboarding, skill writing) | Invoice | Own line, never folded into a ratio [S-507] |

- **Variance.** Model spend is shown as actual, the monthly cap, and the lowest and highest of the last three months, with any 80% or 100% notice that fired [S-508]. All-in cost is therefore a floor (the fixed lines) and a ceiling (fixed lines plus the cap). Before three months exist: "no range yet".
- **Per lane:** spend beside accepted changes, all lanes listed, so a lane that spends without accepted changes is visible and the client can cut it [S-507, S-508]. Never a ranking of people or teams.
- **Value side:** accepted changes and heartbeat 3 against the series; before week 12, "not yet judged".
- **Capacity, not cash.** Wording: "work the team reviewed instead of wrote". No hours-saved figure; delivery bars self-reported time [S-429, S-505]. A client's own business case halves any time claim [S-506].
- **Footer.** "Before and after on your own trend. Other changes in the period are listed, not removed. Measured by the vendor; rerun the script to check."

## 5. Never claimed
| Never | Why |
|---|---|
| A bare percentage, or "X times faster" | No interval, no count [S-496] |
| A vendor's multiplier or ROI percentage as an expectation | Best-case, composite, vendor-defined [S-506, S-507] |
| Cash saved or headcount avoided | Saved time is not all output [S-505, S-506] |
| The first four weeks as proof | Inside the novelty window [S-500, S-394] |
| That the agents alone caused the change | Onboarding fixes land at the same time [S-499] |
| Speed without stability; lines of code; pull-request counts | Delivery; vision §9 |
| Our best client as typical | Sales material pools all judged clients, misses included [S-502] |

## 6. Small teams
Detecting a 20% change in a noisy weekly number can need hundreds of changes per side (our illustration from [S-502]). A team releasing ten a week will not get there in twelve weeks. So the criteria state the smallest detectable change **before** any result exists. Where it is larger than any plausible effect, the note says "no conclusion is possible at this size" and shows counts, totals and cost only. That is a valid, pre-agreed outcome.

## 7. Outcome-unit pricing (business question)
Not designed here. If the owner prices per unit, the sources set four conditions: the unit is cost's **accepted change**, with a public counting rule; a later revert is deducted, even in a later month; every billed unit is listed by work-item key; and only for lanes that run unattended [S-503, S-504]. Volume stays under `maxOpenPRs` and the caps. "Features shipped" is not a fair unit, because client people co-author them (value 7), which touches A2's "features/fixes per month".

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Judged numbers | 3 only, if 12 weeks of history exist | 3, 4, 7 | 3, 4, 7 per app |
| Design | Before and after | Staggered, with two or more apps | Staggered random order |
| Likely verdict | "Cannot tell"; counts and cost | Direction and interval | Interval; improved or not |
| Review-time line | Founder's own estimate, or blank | Measured at three reviewers | Measured |
| Note | Monthly, cost first | Monthly | Monthly, per app |

## Delivery: one line to change (not applied)
In "Like-for-like baseline", replace "commits the result beside the onboarding report. Only 3, 4 and 7 have inputs from before. For the others the first four weeks become the reference, and the block says so." with:

> commits the result **as a weekly series** beside the onboarding report. Only 3, 4 and 7 have inputs from before. For the others the first four weeks are shown as "early weeks, inside the novelty window", never as a baseline [S-500].

Other follow-ups, not applied: a decision-log row; the scope item's status.

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted | Pass: Summary. Use: Q15, delivery owner question 2 |
| 2 | Doors | Pass: the note and criteria are pull requests; the digest links them at every door |
| 3 | Seams | Pass: run log, forge and tracker door only; no vendor named |
| 4 | Borrow | Pass: segmented regression from a standard package; no new store or format |
| 5 | Fooled agent | Pass: a fixed script computes every number; with no skill loaded there is no note and no claim |
| 6 | Autonomy | Pass: no run waits; the criteria ride an existing human merge |
| 7 | Non-engineer | Pass: read and merge in the forge |
| 8 | Evidence | Pass: every number carries its count, label and source link |
| 9 | Client owns | Pass: criteria, series, script and notes are in the client's git. We measure our own product, so the client can rerun it [S-496] |

## Spikes
1. Onboarding's delivery-baseline tool rerun over post-install weeks, same rule.
2. Criteria, placebo and one judgement computed by hand for our own factory.

## Owner questions (business)
1. What happens at "no better" or "cannot tell": stop without fee, shrink lanes, or nothing? We recommend that the week-12 judgement, not the weekly heartbeat, is the contract's proof (delivery owner question 2).
2. Any per-unit price at all (§7), and how A2 is worded if not.
3. May sales material publish the pooled record, misses included?
