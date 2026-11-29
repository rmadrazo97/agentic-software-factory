# Review A: correctness and alignment (context draft v0)

Verdict: **change before final.** Two blockers, five majors. Source reads are mostly accurate.

## Issues

| # | Sev | Issue and evidence | Fix |
|---|---|---|---|
| 1 | Blocker | **Learning loop breaks security invariant 1.** `core:context-review` and prune read other runs' pull-request text and the agent-written `Context-Used:` line. Invariant 1: nothing a run writes is read by a later run except through its own branch, pull request or a raised request. Signals: runs get keys, status and briefs, "never comments". | Let the **service** compute fixed counts (merged or rejected, paths touched, citations) from the run log and forge, and hand the skill those numbers. Or amend invariant 1 explicitly and count the new service tool. |
| 2 | Blocker | **`ask` is not a `session` run.** F-003: session is "a person, in their own session… interactive"; the spec needs no agent for session-only lanes. Draft makes it headless, on a factory runner, with a factory agent. `session` is "always allowed and not listed", so no Policy can switch `ask` off and readiness level 1 apps are exposed. Signals 2 (runs read the approved brief) has no brief here. | Define `ask` as its own service action with stated rules: input is data, capped turns, budget and rate, and a Policy switch. That is new surface: count it (answers open question 1). |
| 3 | Major | **`ask` over an app is a read oracle.** Built-in default is everyone Propose, so any member can get private app code relayed in chat. "Answers only from certified files" is skill prose while the app and its `readers` are mounted: fails "if the agent is fooled". | The service mounts **context files only** for `ask` (open question 4: no code). The service, not the skill, checks each cited `path@commit` exists. |
| 4 | Major | **Refresh cannot count commits.** `dataBoundaries.history` defaults to `aggregates`: "agents get shallow clones"; only `full` gives history at run time. | Service computes staleness with a fixed script, as it does history aggregates, or use the commit-keyed cache. Also say who adds the "stale" note: "the service checks none of this" contradicts "served with a note". |
| 5 | Major | **Trace reading has no path.** Telemetry allows a learning skill to read traces as data, but the ingest key "sends and cannot read" and is "never a run credential"; traces hold no text and expire at 30 days. | Read fixed fields from the run log through the service; drop "traces". |
| 6 | Major | **`ask` missing from the CLI.** ADR-0003: all three doors "expose the same small set of actions". | Add `ask` to the CLI. |
| 7 | Major | **Shadow is not held-out.** I-028 verdict: "shadow agreement on **new** live decisions". Draft replays "recent live items", the cases the lesson came from, graded by the proposer. | Compare on items arriving after the proposal; the service records agreement. |
| 8 | Minor | **Usage counter.** F-001 principle 6 says every rule and skill "has a usage counter"; an agent-reported line can be forged to keep a poisoned line alive or prune a good one. Changing the reviewer brief (I-021) is uncounted surface. | Use the service count from issue 1 (answers open questions 2 and 3). |
| 9 | Minor | **Source drift.** S-057: Coram's bot holds customers and deals, not repo files, which the draft defers; "the same" overstates. S-246 says direct SQL may be enough "with one well-modeled source **and a fixed set of questions**". "`ask_question` returns live data" is inferred, not in S-246: mark unverified. "runtime §5" has no such section. | Reword. |
| 10 | Minor | Surface count omits front matter, `Context-Used:`, asker-only replies, the stale note. `docs/context/README.md` already equals this draft. | Count them; keep README as draft until reviews close. |

Checked and correct: never-auto-merge list and [S-353]; always-human `.factory/**`; `readers: ["*"]`; 400 lines; identity 5; draft = open pull request; I-034 "learn" deferral; S-246 engines, licence, lifecycle, unauthenticated ingestion.

## Values

| # | Test | Result |
|---|---|---|
| 1 | Surface counted, each tied to a named use | **Fail** (issues 2, 10) |
| 2 | Same actions at every door | **Fail** (6) |
| 3 | Vendor replaceable by configuration | Pass |
| 4 | Nothing written that a proven project provides | Pass |
| 5 | Holds if the agent is fooled | **Fail** (1, 3, 8) |
| 6 | Finishes without a person; widening needs a human merge | **Fail** until `ask` has caps and a switch (2) |
| 7 | Non-engineer, no local setup | Pass |
| 8 | Evidence from an executed run | Pass, once citations are service-checked (3) |
| 9 | Client holds and understands it | Pass |
