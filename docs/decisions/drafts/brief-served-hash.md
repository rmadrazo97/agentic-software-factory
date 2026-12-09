# Draft: a brief's hash names its served body (proposed decision 91)

> 2026-12-09 · **Draft for the owner's approval.** Fixes issue #37. Decisions 86 to 90 are the autonomy release's (`docs/poc/plan-autonomy.md`). The code is in the same pull request.

## Proposed decision row

| # | Item | Decision | Why | Changed files |
|---|---|---|---|---|
| 91 | What a brief's hash covers | **The served body only.** `briefSha256` hashes the brief as `status` serves it and the doors show it: the stored classification (AU-16 `kind`, `risk`) is left out. One migration rehashes the classified rows already stored, only where the stored hash provably is the old hash of the row's body | The autonomy release hashed the classified body, which no door is shown, so `factory accept` refused every classified brief (issue #37) | `api/src/canonical.ts`, `service/src/intake/triage.ts`, `service/src/run/status.ts`, `store/migrations/20261209000000015_brief_served_hash.sql`, tests |

## The problem

AU-16 stores triage's `kind` and `risk` on the brief body and hashed that stored body, "so the hash covers it". The served brief leaves both out (X-1), and `factory accept` recomputes the hash over the brief it printed, so the two hashes never matched. The accept page, the tracker `/accept` and auto-accept pass the stored hash through without recomputing it, so only the terminal broke. A run's changed criteria broke the same way, because the changed draft copies the accepted (classified) body.

## Why this does not weaken the accept

- The hash binds what the person was shown to what is accepted. The classification is not shown as part of the brief (it is shown from the `brief.classified` row), so covering it bound nothing the person saw.
- The classification is written by the service when the draft is stored, never by the acceptor. A new classification is only ever a new draft row, with a new version, and accept names the version as well as the hash.
- Every served field still changes the hash, and the service still refuses a hash that is not the stored one (`sha-mismatch`).
- What `status` serves and what is hashed come from one function (`servedBriefBody`), so they cannot drift apart.
- The hash is not a MAC: anyone who can rewrite a stored body can rewrite its hash too, so it never protected the stored classification from a database writer.

## Rows already stored

The migration rehashes, in place, every brief row whose body carries `kind` or `risk` (draft, accepted or superseded), but only when its stored hash equals the hash of the canonical JSON the migration rebuilds from the row's body. A row the rebuild does not reproduce, or whose hash does not match its body, is left as it was. Bodies are unchanged. A redacted row has no classification and is untouched. The `brief.accepted` log rows keep the hash that was named at the time. A replay set fixed before the migration that names a rehashed brief ends `inputs-expired`; none can exist on an install that has not merged classified work.

**No log row per rehash.** The run log is the audit table, but every log event is part of the served `status` schema (its `event` enum). A new `brief.rehashed` event would change the X-1 snapshot, which only the owner re-records, and a row with an event the service does not know would break `status` for that item. So the migration writes no log row. The rehash stays auditable without one:
- `pgmigrations` records when `20261209000000015_brief_served_hash` ran;
- both hashes can be recomputed from the unchanged body (the old one over the whole body, the new one without `kind` and `risk`);
- the rehashed rows are exactly the unredacted rows whose body has `kind` or `risk` and whose hash is the new one: `SELECT id, work_item_id, version, status FROM briefs WHERE redacted_at IS NULL AND (body ? 'kind' OR body ? 'risk')`.

Rejected: comparing both hashes at accept. It leaves two rules for every reader of a brief's hash (replay compares a brief's stored hash with its body's) and keeps a legacy branch in the accept path for good.
