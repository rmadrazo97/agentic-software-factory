# Values audit 2

> 2026-11-29 · Checked against [the values](README.md): agent-requests, signals, security, telemetry, new-product, decisions; cross-checked with factory-as-code, identity, runtime (read-only). Unlisted tests passed.

| Value | File | Finding | Action |
|---|---|---|---|
| 5 Safe | agent-requests:56 | "One-click accept" contradicted security 5 (whole brief, forge-authenticated session) | fixed |
| 2 Doors | security:50 | "A chat click is not enough": the chat door cannot accept. No tension row covers doors vs safe | open: decision log |
| 8 Attention | agent-requests:22 | `unverified` raises reach a person without executed evidence. No tension row covers it | open: decision log |
| 4 Borrow | agent-requests:20 | Evidence IDs "resolve in the service's store": no store for alerts or scanner findings is designed, and the trace key is send-only | open |
| 5 Safe | signals:64, agent-requests:13, factory-as-code:113 | "Starts no run until accepted", yet triage runs first to draft the brief | open: one wording in all three |
| 5 Safe | signals:11 | "Read the tool's count" contradicted "the factory never reads the support tool" | fixed: read from the tracker item |
| Alignment | signals:33, factory-as-code:114 | Signals masks "card-like numbers"; the spec omits them | open: spec |
| 1 Thin | security:6 | Surface count omitted the never-auto-merge list and four CI checks | fixed |
| Alignment | security:118 | "Masked values" contradicted telemetry's allow-list ("nothing to mask") | fixed: pointer |
| Alignment | security:164, telemetry:143 | Finished follow-ups read as pending | fixed |
| Alignment | security:65, identity:62 | The four CI checks are not yet in identity or onboarding | open |
| Alignment | security:31, runtime:78 | "Dumps are encrypted" appears only in security | open: runtime |
| Alignment | telemetry:77 | Stale: "runtime said 90 … is corrected" | fixed |
| Alignment | telemetry:77–78, 112 | "One number: 30 days" fails for traces on Hobby, Core, self-hosted and SMB | open |
| 5 Safe | security:80, runtime:78 | The run log is the audit record but expires after 30 days | open: owner |
| Alignment | new-product:13, factory-as-code:120 | Never-auto-merge list restated without a pointer; the spec copies security's list | fixed in new-product; spec open |
| 3 Seams | new-product:42–44 | The skill names Next.js and Render. "Seams vs thin" likely covers it | open: decision log |
| 7 Everyone | new-product:22–23 | Scaffold needs a local toolchain; who does it for a non-engineer founder is unstated | open |
| 4 Borrow, 9 Owns | decisions:90, runtime:19 | Default `sbx` is not open source; licence unrecorded | open: values exception, with spike 1 |
| How to use 3 | decisions | No place for "failed a test, kept because…" entries | open |
| Business | security:168–169 | Who contracts for keys; counsel and insurer | open: owner |
| Business | new-product:101 | Vision sells fixed scope; the design fixes time | open: owner |

## Consistent
- Run-log retention is 30 days in runtime, signals and telemetry. Expiry 14 days, patch warning 14 days, release age 7 days everywhere.
- Security's 15 events match telemetry's table; invariant cross-references resolve.
- Raise caps match the spec's defaults; decisions 16 to 22 match runtime, signals and security.
- Tests 6 and 9 pass in all six files.

## Resolution

> 2026-11-29 · Alignment fixer 2. Decisions are in the [decision log](../decisions/README.md), round 3. "Other fixer" marks files outside this pass.

| Item | Result |
|---|---|
| Chat door cannot accept | Fixed: security (Briefs, invariant 5), agent-requests Routing; decision 24 and a values exception. A "doors vs safe" Tensions row needs an ADR: other fixer or owner |
| `unverified` raises reach a person | Fixed: agent-requests, Admission and Routing (counted, never pushed); decision 25 |
| Evidence IDs and the missing store | Fixed: agent-requests, Admission (run log only); decision 26 |
| "Starts no run" vs triage | Fixed: signals 1 and 2, agent-requests invariants, security Rule of Two; decision 23. Factory-as-code:113 and identity:113 need the same "except triage": other fixer |
| "Card-like numbers" missing from the spec | Other fixer (spec) |
| Four CI checks not in identity or onboarding | Other fixer |
| "Dumps are encrypted" only in security | Other fixer (runtime) |
| "One number: 30 days" for traces | Fixed: telemetry, Retention; decision 28 |
| Run log is the audit record but expires | Fixed as a default: text 30 days, text-free audit rows 12 months (telemetry, security, signals); decision 27. **Owner may veto.** Runtime:78 should say the same: other fixer |
| Never-auto-merge list copied in the spec | Other fixer (spec) |
| Skill names Next.js and Render | Fixed: new-product, Stack (replaceable reference); decision 29 and a values exception |
| Scaffold needs a local toolchain | Fixed: new-product, "Who scaffolds"; decision 30. **Owner may veto** |
| `sbx` not open source | Recorded as a values exception (decision 31); the licence check stays with spike 1 |
| No place for "failed a test, kept because" | Fixed: "Values exceptions" table in the decision log; decision 33 |
| Context follow-ups: signals 3, I-034 | Fixed: signals 3 note; I-034 card, ideas README, verdict table; decision 32 |
| Who contracts for keys; counsel and insurer | Left for the owner (business) |
| Fixed scope vs fixed time | Left for the owner (business) |
