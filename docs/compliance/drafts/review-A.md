# Compliance v0 — Review A (correctness and alignment)

> 2026-11-30 · Research, not legal advice. The draft's banner says so; issue 3 lists where the body still speaks as law.

## Issues

1. **Blocker — snippet decisions can be widened without a person (values 5, 6).** The allow-list is safe in the workflow file, but the decision file is only "read from the protected branch". With `autoMerge` on, an agent pull request marking a copyleft match as a false positive can merge alone. The source's decision file is ORT's `.ort.yml` [S-447]; the draft runs no ORT. **Fix:** name the file and put it under `.github/**`, already an always-human path (spec invariants). No list addition, no spec delta.
2. **Blocker — retention block misstates closed designs (value 3).** (a) "Provider: 30 days" is one provider's number [S-356] as fixed text; generate it from the pinned plan. (b) Decision 28: on Hobby, Core and self-hosted, traces stay until the client deletes them; Hobby is the Solo default. Say so. (c) Nightly dumps (runtime) hold brief text; "30 days" is untrue unless dump retention is stated.
3. **Major — sources read as legal conclusions.** "which meet GDPR Art. 28" (S-438 covers transfer Modules 2 and 3, and says the clauses do not fit an importer already under GDPR); "we are the deployer", "not high-risk" and "no bot to label" as fixed sheet text, though security says "possibly provider", the question is still with counsel, and the chat door talks to staff; "supports the client's copyright position" (S-359: review alone is not authorship); "the courts left open" (one US circuit [S-446]). **Fix:** word each as "our position, pending counsel"; templates carry a counsel-reviewed date before use.
4. **Major — "reviewed" is not always true.** Auto-merge tiers merge with no human; on approve-merge the forge may show the App as merger. The summary promise, the S-445 schedule and the S-359 argument all assume review. **Fix:** promise review per tier; name the record that holds the approver.
5. **Major — the listing needs a write token.** Posting matches "in the pull request" breaks security's read-only token check on `factory/**`. **Fix:** job summary and artifact.
6. **Major — sub-processors contradict telemetry.** The client owns the Langfuse organisation, and usually the forge, so they are not ours. Telemetry's follow-up (region, US parent [S-364]) is missing. **Fix:** two lists: ours, the client's own vendors.
7. **Major — "fill in, do not write" overstates (value 4).** The narrowed warranty, capped indemnity and AI schedule are Additional Terms; S-444 calls this custom drafting. Say "two counsel-drafted terms".
8. **Major — who generates the sheet?** Not the service ("no door action"); agents never write under `.factory/`. Name a kit script a person runs.
9. **Minor — claims beyond sources.** "Filters left on" is unrecorded, and S-357 says GitHub's is no longer required. "Copyleft matches removed" exceeds a threshold gate. $25,000 to $30,000 is S-440's floor; a three-month window means six to twelve months elapsed. "Cap at fees paid" rests on SaaS data [S-444]; the higher cap is Common Paper's Increased Cap, while S-443 is uncapped. S-447 did not verify what SCANOSS sends, nor self-hosting. Triage load comes from scanner false positives, not S-448's rate.
10. **Minor — counting.** The questionnaire is a "kit document" that never ships in the kit; list the five.

## Verified
S-356 exclusions and 15 days; S-439 30 days; S-361 carve-out and date; S-436 licence limit; S-362; S-449; decisions 22, 27; security invariant 6; identity (no `workflows`).

## Values
| # | Test | Result |
|---|---|---|
| 1 | Surface counted | Pass (issue 10) |
| 2 | Same actions at every door | Pass |
| 3 | Vendor swap by config | **Fail** (2a) |
| 4 | Nothing written that exists | Pass after 7 |
| 5 | Holds if the agent is fooled | **Fail** (1) |
| 6 | Widening is human-merged | **Fail** (1) |
| 7 | Non-engineer, no setup | Pass |
| 8 | Evidence from an executed run | Partial (4, 9) |
| 9 | Client holds it | Open: core and pack licence undecided |
