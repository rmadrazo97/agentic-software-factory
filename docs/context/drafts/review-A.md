# Review A: correctness and alignment (context draft v0)

Verdict: **change before final.** Two blockers, five majors. Source reads are mostly accurate.

## Issues

| # | Sev | Issue and evidence | Fix |
|---|---|---|---|
| 1 | Blocker | **Learning loop breaks security invariant 1.** `core:context-review` and prune read other runs' pull-request text and the agent-written `Context-Used:` line. Invariant 1: nothing a run writes is read by a later run except through its own branch, pull request or a raised request. Signals: runs never get comments. | The **service** computes fixed counts (merged, rejected, paths, citations) from run log and forge; the skill gets numbers only. Or amend invariant 1 and count the new tool. |
| 2 | Blocker | **`ask` is not a `session` run.** F-003: session is "a person, in their own session", interactive; session-only lanes need no agent. Draft makes it headless with a factory agent. `session` is "always allowed and not listed": no Policy can switch `ask` off, and level 1 apps are exposed. No approved brief exists (signals 2). | Make `ask` its own service action: input is data; caps on turns, budget and rate; a Policy switch. Count it as new surface (open question 1). |
| 3 | Major | **`ask` is a read oracle.** Default is everyone Propose, so any member gets private app code relayed in chat. "Only from certified files" is skill prose while the app and `readers` are mounted. | Service mounts **context files only** (open question 4) and verifies each cited `path@commit`. |
| 4 | Major | **Refresh cannot count commits.** `dataBoundaries.history` defaults to `aggregates`: agents get shallow clones. | Service computes staleness with a fixed script and adds the "stale" note; today "the service checks none of this" contradicts "served with a note". |
| 5 | Major | **Traces have no read path.** The ingest key "sends and cannot read", is "never a run credential"; traces hold no text, expire at 30 days. | Read fixed run-log fields through the service. |
| 6 | Major | **`ask` missing from the CLI.** ADR-0003: all doors "expose the same small set of actions". | Add it. |
| 7 | Major | **Shadow is not held-out.** I-028: agreement on **new** live decisions. Draft replays "recent" items, graded by the proposer. | Compare on items arriving after the proposal; service records agreement. |
| 8 | Minor | **Usage counter.** F-001 principle 6 wants a counter; an agent-reported line can be forged. Changing the reviewer brief (I-021) is uncounted surface. | Use the service count from issue 1 (open questions 2, 3). |
| 9 | Minor | **Source drift.** S-057: Coram's bot holds customers and deals, which the draft defers. S-246: direct SQL may be enough with one source "and a fixed set of questions". "`ask_question` returns live data" is inferred: mark unverified. "Runtime §5" does not exist. | Reword. |
| 10 | Minor | Surface count omits front matter, `Context-Used:`, asker-only replies, stale note. `docs/context/README.md` already equals this draft. | Count them. |

Correct: never-auto-merge list [S-353]; always-human `.factory/**`; `readers: ["*"]`; 400 lines; identity 5; I-034; S-246 engines, licence, lifecycle, unauthenticated ingestion.

## Values

| # | Test | Result |
|---|---|---|
| 1 | Surface counted, tied to named uses | **Fail** (2, 10) |
| 2 | Same actions at every door | **Fail** (6) |
| 3 | Vendor replaceable by configuration | Pass |
| 4 | Nothing written that a proven project provides | Pass |
| 5 | Holds if the agent is fooled | **Fail** (1, 3, 8) |
| 6 | No waiting on a person; widening needs a human merge | **Fail** until `ask` has caps and a switch (2) |
| 7 | Non-engineer, no local setup | Pass |
| 8 | Evidence from an executed run | Pass once citations are service-checked (3) |
| 9 | Client holds and understands it | Pass |
