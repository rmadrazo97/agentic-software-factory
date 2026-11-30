# Operator model v0 — Review C (real world and safety)

> 2026-11-30 · Lens C. Verdict: **4 blockers**, fixable in wording or deployment config. No spec delta.

## Blockers

**1. A stolen operator laptop is still a fleet channel (value 5 fails).**
An infostealer takes the solo operator's forge session and cloud token. Three paths reach every client: (a) the Line A operator merge (item 4): poison a pack tag, then open and merge N release PRs, ignoring rings and the 7-day age; (b) one cloud account holding all Line A VMs: its admin self-issues 60-minute grants or snapshots disks; (c) Solo's "second person" is the weekly digest: detection, a week late.
Fix: (a) keep security line 70: **the client merges** releases; a Line A operator merge needs a second approval, and a required CI check in the client's repo refuses a pinned tag younger than 7 days; (b) one cloud project per client [S-457, S-458]; grants need a hardware key; no long-lived tokens on laptops; (c) at Solo the client approves write grants, and `operator.access` posts to the client's chat at once.

**2. Unplanned absence has no owner.**
The solo operator is in hospital for three weeks. Nobody sets the change lock or tells clients; pages land in an unread chat; `patch.stale` fires on day 14; the backstop holds a runbook but no access and cannot open the fleet list.
Fix: pages and `patch.stale` also go to the client's named contact (chat destination, config). The backstop can read the fleet list and declares the lock. No acknowledgement in one working day means the client may act alone.

**3. Line A fails value 9 if we vanish.**
The emergency key opens a host in *our* account; a lapsed card or dead owner takes host, Postgres and audit log with it.
Fix: the per-client project is transferable (client is co-owner); the nightly dump goes to client-held storage, key with the client; one restore drill a year.

**4. The response promise breaks on the first holiday.**
"Next working day" from one person fails on day 2 of leave; the change lock stops releases, not faults. Vision A4 sells "SLOs (triage, RCA, fixes)" on the client's *product*, which the Q16 table hands back to the client.
Fix: state the Solo shape: acknowledgement only, never resolution; 2 working days; announced closures; capped credits. Owner question 2 blocks selling A4.

## Major

5. **Ring 1 refused.** With no volunteer, ring 2 is a big bang; Solo's "0 and 2" always is. Fix: no consent ring; ring 2 goes in waves from the fleet list, first client alone for 3 working days. Ring 1 membership becomes a price term.
6. **`pause` has no end.** Fix: an expiry; after it the digest says "unsupported version" (N-1, S-457).
7. **"Product is not touched" at night** is false for a working factory that auto-merges at 02:00. Fix: say so; default to the client's CI deploy freeze outside business hours.

## Minor

8. One sealed key; S-463 says two, alert on every use; rotate after each drill.
9. The drill's kill-switch pull stops live runs: use the maintenance window.

## Defaults per client size

| | Solo | Startup | SMB |
|---|---|---|---|
| Release merge | Client | Client; Line A two approvals | Code owners |
| Grant approver | Client | Our colleague | Client's SSO |
| Promise | Acknowledge in 2 working days | Next working day | Per contract |
| Rings | Waves | Waves; opt-in ring 1 | Their window |
