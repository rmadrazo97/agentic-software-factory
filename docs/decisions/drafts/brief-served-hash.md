# Draft: a brief's hash names its served body (proposed decision 86)

> 2026-12-09 · **Draft for the owner's approval.** Fixes issue #37. Number 86 assumes drafts 84 and 85 keep theirs; renumber at merge. The code is in the same pull request.

## Proposed decision row

| # | Item | Decision | Why | Changed files |
|---|---|---|---|---|
| 86 | What a brief's hash covers | **The served body only.** `briefSha256` hashes the brief as `status` serves it and the doors show it: the stored classification (AU-16 `kind`, `risk`) is left out. One migration rehashes the classified rows already stored, only where the stored hash provably is the old hash of the row's body | The autonomy release hashed the classified body, which no door is shown, so `factory accept` refused every classified brief (issue #37) | `api/src/canonical.ts`, `service/src/intake/triage.ts`, `store/migrations/20261209000000015_brief_served_hash.sql`, tests |

## The problem

AU-16 stores triage's `kind` and `risk` on the brief body and hashed that stored body, "so the hash covers it". The served brief leaves both out (X-1), and `factory accept` recomputes the hash over the brief it printed, so the two hashes never matched. The accept page, the tracker `/accept` and auto-accept pass the stored hash through without recomputing it, so only the terminal broke. A run's changed criteria broke the same way, because the changed draft copies the accepted (classified) body.

## Why this does not weaken the accept

- The hash binds what the person was shown to what is accepted. The classification is not shown as part of the brief (it is shown from the `brief.classified` row), so covering it bound nothing the person saw.
- The classification is written by the service when the draft is stored, never by the acceptor. A new classification is only ever a new draft row, with a new version, and accept names the version as well as the hash.
- Every served field still changes the hash, and the service still refuses a hash that is not the stored one (`sha-mismatch`).
- The hash is not a MAC: anyone who can rewrite a stored body can rewrite its hash too, so it never protected the stored classification from a database writer.

## Rows already stored

The migration rehashes, in place, every brief row whose body carries `kind` or `risk` (draft, accepted or superseded), but only when its stored hash equals the hash of the canonical JSON the migration rebuilds from the row's body. A row the rebuild does not reproduce, or whose hash does not match its body, is left as it was. Bodies are unchanged. A redacted row has no classification and is untouched. The `brief.accepted` log rows keep the hash that was named at the time. A replay set fixed before the migration that names a rehashed brief ends `inputs-expired`; none can exist on an install that has not merged classified work.

Rejected: comparing both hashes at accept. It leaves two rules for every reader of a brief's hash (replay compares a brief's stored hash with its body's) and keeps a legacy branch in the accept path for good.
