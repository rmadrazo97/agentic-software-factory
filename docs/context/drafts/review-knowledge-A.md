# Review A: correctness and alignment (knowledge amendment v0)

Verdict: **change before final.** One blocker, four majors. Source reads are accurate: three kinds, flag-with-suggestion, "one workflow first" (S-517); `stale_after` rules (S-520); 18,282 → 122 (S-521).

## Issues

| # | Sev | Issue and evidence | Fix |
|---|---|---|---|
| 1 | Blocker | **Scheduled curator reads accepted gaps.** "Curator inputs" lists them for both triggers. Gap text is another run's text: context invariant 4 forbids it on a schedule, and the draft's decision row says "not a job reading the tracker". "Invariant 4 unchanged" is then false. | Split per trigger. Accepted gap: the approved brief only (signals 2). Scheduled: files, code, counts. |
| 2 | Major | **Flagging collides with raise limits.** Agent requests: one raise per run; solo 2 a day, 3 open; 14-day expiry; 3 digest slots. A corrected run that also found a bug drops one; at the cap the lesson is refused and lost. The old path cost no raise and no extra review. | Keep the in-PR lesson as a second exception (owner question 1; S-517's "lightest adoption"). Otherwise state that lessons compete with bug raises. |
| 3 | Major | **"Only the curator writes" is prose, worded as a rule.** The service fixes which skills a run gets (agents), not which it uses; any run can edit `context/**`. Nothing says `implementer` lists the skill; kinds are skill prose, so no gap is routed. | Summary: "by convention; the human merge is the control (security 3)". Add: `implementer` lists the skill; triage names it in the brief. |
| 4 | Major | **Kinds table contradicts closed text.** "Curator pull request" omits people and the `decisions/` exception. "How to query it" overstates: runs never connect to a client database (identity 5). Data files sit in app repos a control-repo curator cannot read without `readers`. | "People; curator pull request; `decisions/` by the deciding run". "Schema meaning and named SQL; runs do not query". Data files: the app's own lane. |
| 5 | Major | **Telemetry conflict (owner question 2).** Telemetry says "a later learning-loop skill may read traces as untrusted data". Decision 26, agent requests and cost say "traces are never read back"; telemetry itself says the key is send-only, with "no full-access key". | **"Never read back" wins**: it is a logged decision and structural. Reword: "Skills decide nothing; no run reads traces (decision 26); people read them in the backend." Add telemetry to the pointers. Agent requests, factory-change proposals: "attaches traces" → "run links". |
| 6 | Minor | **OKF attribution.** `stale_after` is an instant; `owner` and `trust` are not OKF keys (`generated`, `verified`). `sources` sits beside the existing `source` commit key. | Use OKF's names; one line on `source` vs `sources`. |
| 7 | Minor | Traces are service-written and hold no text, so security 1 is the wrong reason. | Cite decision 26 and invariant 4. |
| 8 | Minor | Header cites S-518, S-519, S-522, unused. No line says where we differ from Chase (his curator reads traces, Slack, Notion; edits skills). | Cite what is used; add that line. |
| 9 | Minor | Values table lacks tests and merges rows (values, How to use 1). | Nine rows. |

## Values

| # | Test | Result |
|---|---|---|
| 1 | Surface counted, named uses | Pass: two optional keys, though no client named `stale_after` |
| 2 | Every door | Pass |
| 3 | Vendor by configuration | Pass |
| 4 | Nothing reinvented | Pass |
| 5 | Holds if the agent is fooled | Pass through the human merge only; fails until issues 1 and 3 are fixed |
| 6 | No waiting; human-merged widening | Pass |
| 7 | Non-engineer | Pass |
| 8 | Executed evidence | **Fail as drafted** (issue 2); pass with the in-PR exception |
| 9 | Client holds it | Pass |
