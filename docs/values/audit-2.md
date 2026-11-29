# Values audit 2

> 2026-11-29 · Audited against [the values](README.md): agent-requests, signals, security, telemetry, new-product, decisions. Cross-checked with factory-as-code, identity and runtime (read-only). Tests not listed passed. Fixes are one sentence each.

| Value | File | Finding | Action |
|---|---|---|---|
| 5 Safe | agent-requests:56 | "One-click accept" in the digest contradicted security 5 (whole brief shown, forge-authenticated session) | fixed: accept goes to the accept screen |
| 2 Doors | security:50 | "A chat click is not enough" means the chat door cannot accept. No tension row covers doors vs safe | open: record in the decision log |
| 8 Attention | agent-requests:22 | `unverified` raises reach a person with no executed evidence (kept because filters lose 12–25%). No tension row covers it | open: record in the decision log |
| 4 Borrow | agent-requests:20 | Evidence IDs "resolve in the service's store": no design defines a store for alerts or scanner findings, and the service cannot read the trace backend (send-only key) | open |
| 5 Safe | signals:64, agent-requests:13, factory-as-code:113 | Invariant 1 says "starts no run until accepted", yet triage must run first to draft the brief | open: one wording in all three ("no run except tool-less triage") |
| 5 Safe | signals:11 | "Read the tool's count" contradicted "the factory never reads the support tool" (signals:16) | fixed: count read from the tracker item |
| Alignment | signals:33, factory-as-code:114 | Mask patterns differ: signals adds "card-like numbers"; the spec omits them | open: spec edit |
| 1 Thin | security:6 | Surface count left out the never-auto-merge list and the four CI checks | fixed |
| Alignment | security:118, telemetry:100 | Security 8 said "masked values"; telemetry builds an allow-list with "nothing to mask" | fixed: pointer to telemetry 2 |
| Alignment | security:164, telemetry:143 | Follow-ups already done still read as pending | fixed: marked done |
| Alignment | security:65, 164; identity:62 | The four CI checks at level 3 are not yet in identity or onboarding | open: their owners |
| Alignment | security:31, runtime:78 | Security says Postgres dumps are encrypted; runtime does not require it | open: runtime edit |
| Alignment | telemetry:77 | Stale: "runtime said 90 … is corrected"; runtime already says 30 | fixed |
| Alignment | telemetry:77–78, 112 | "One number: 30 days" does not hold for traces on Hobby, Core, self-hosted or SMB ("client policy") | open: say "run log 30 days; traces where the plan allows" |
| 5 Safe | security:80, identity:74, runtime:78 | The run log is the audit record but expires after 30 days | open: owner — is 30 days of audit enough for clients? |
| Alignment | new-product:13, security:55, factory-as-code:120 | Never-auto-merge list restated in part, with no pointer. The spec repeats security's full list word for word | fixed in new-product (pointer); spec copy open |
| 3 Seams | new-product:42–44 | The `core:new-product` skill names Next.js and Render; "we don't name a vendor in a skill" | open: "Seams vs thin" likely covers it (one reference); record in the decision log |
| 7 Everyone | new-product:22–23 | Accounts and scaffold need a person with a local toolchain; a non-engineer founder cannot do step 3 alone. "Safe" wins, but who does it is not stated | open |
| 4 Borrow, 9 Client owns | decisions:90 (item 19), runtime:19 | Default microVM `sbx` is free but not open source and unproven; licence terms unrecorded | open: already tied to spike 1; record as a values exception |
| How to use 3 | decisions | The log has no place for "failed a value test, kept because…" entries | open: add a short section when the first is recorded |
| Business | security:168–169 | Who contracts for keys; counsel and insurer | open: owner |
| Business | new-product:101 | Vision sells "fixed-scope milestones"; the design fixes time, not scope | open: owner |

## Checked and consistent
- Retention is 30 days in runtime, signals and telemetry. Approval and raise expiry are both 14 days; patch warning 14 days; release age 7 days everywhere.
- Security's 15 events match telemetry's table. Cross-references to identity 2–7, 9, runtime 3–5 and signals 1–2 point at the right invariants.
- Raise caps (2 a day, 3 open) match the spec's built-in defaults. Decisions 16 to 22 match runtime, signals and security.
- Tests 6 and 9 pass in all six files: no run waits on a person, and signals, traces, accounts and CI stay in the client's own tools.
