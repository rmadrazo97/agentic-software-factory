# Agentic defence and local mode: correctness review (`e734ec5..HEAD -- core/ packs/`)

Lens: code vs plan-v0.8-security, decisions 74–82, notes VS-0..VS-5 and local-mode. Skipped: `service/src/{wiring,loop,main}.ts`, `e2e/**` (VS-6 in flight). Paths under `core/packages/`. Migrations (order, CHECKs, applying over v0.8 rows), start class at all five insert sites, claim order, the 7-day ledger, caps, the 8 KiB limit and local-mode start checks match the plan.

## Findings

**1. High: a later `MAL-` on an open item skips the inv-88 guard.** `service/src/watch/watch.ts:299` marks the item private but writes no `event.item_opened` row with `malicious: true`. `openMalicious` (`:402`) reads only those rows, so `maliciousRunGuard` returns `{testCredentials: true, deny: []}`. Verified with a temporary test built on `watch.test.ts`'s setup. The brief also keeps the non-malicious acceptance text. Fix: log a malicious row (or store package/version on the item), and assert the guard in "a later MAL- record…".

**2. Medium: the guard and dedupe read only the oldest 20,000 rows.** `watch.ts:394` and `events/poll.ts` read `event.item_opened` from epoch, `ORDER BY id ASC LIMIT`. Past 20k rows install-wide, new `MAL-` rows are not seen and the guard fails open. Fix: query by app, kind and `malicious` in the store, newest first, or keep a `malicious` column.

**3. Medium: forge-poll runs bypass the per-app cap (decision 78, A7).** `events/poll.ts:297` starts every new forge `security-update` run, `critical`/`high` as `security`. They count toward `depFixRunsOn` but never check it. A repo's first Dependabot sweep can queue dozens of claim-first runs. Fix: route forge security items through `startUnderCap`.

**4. Medium: the post-install check reads version labels, not sources.** `service/src/egress/pm-config.ts:240` (npm ignores `resolved`), `:234` (pnpm keys only, no `resolution`) and `:267` (uv treats `git`/`url` sources as registry). An entry `lodash@4.17.21` resolved from `git+ssh://…` passes as the 2021 registry release. Verified: `checkLockfile` returns `ok: true`. This is the control FL-1 relies on, and decision 81's auto-merge gate. Fix: count a non-public-registry source (reuse `advisory-osv` `registry.ts`) as `age-unknown`.

**5. Medium: decisions 76, 81 and 82 are not implemented.** `gates/auto-merge.ts:176` and `gates/automerge.ts:55` block every run with an exception, but §4 says a low-risk watch fix on a review-optional repo "may still merge". `code-health/src/automerge.ts:107` still adds `dependency-manifest` to every lockfile change, so no watch fix can auto-merge (decision 81). No npm/PyPI metadata reader exists for `LockfileCheckInput.publishedAt` (`pm-config.ts:339`, decision 82). Fix: add the 81 exemption, tied to `checkLockfile` passing and the diff touching only the advisory package. Settle 76 with the owner. Add the read-only registry adapter (fail closed).

**6. Medium: production wiring is still missing in HEAD** (expected from VS-6; listed so none is dropped). `maliciousRunGuard`, `packageManagerFiles`, `setCooldownVersion`, `checkLockfile`, `withCooldownException`, `tickDepWatch`, `handleAlert`/`purgeHookDeliveries`, the `security.fix` and "rotate CI secrets" pages, and `DigestView.security`/`alerts` have no non-test caller. No release image list holds an OSV-Scanner digest, and `osvScanner` throws without one (`advisory-osv/src/scanner.ts:105`). The digest's `waiting` field is not stored anywhere: `depwatch_runs` and `depwatch.ran` lack it.

**7. Medium: OSV-Scanner flags are unproven.** `scanner.ts:78` runs `--offline-vulnerabilities --no-resolve` in a sandbox with no egress and no local database. If v2.2.2 errors without a cached database, every scan exits non-zero and the watch never reports anything but "not checked". `fixtures/scanner/recorded.json` does not come from this argv. Fix: run the pinned image once and record the result as a spike line. A "list packages only" mode may need different flags.

**8. Medium: some lockfiles are skipped without a trace.** `forge-github/src/dependencies.ts:26` drops lockfiles deeper than 4 folders, and the forge lists table names only, so `bun.lock`, `pdm.lock`, `Package.resolved` and the like never appear. Exit 9 ("each not-watched lockfile explained") and (ce)'s "uncovered lockfile" cannot see either case. Fix: list depth-capped and known-unsupported lockfile names as "not watched".

**9. Medium: a transient failure loses an alert.** `webhooks/src/intake.ts:316` claims `alert:<id>` before `onWake`. When `handleAlert` throws (for example on `readLogRuleIds`, `triggers/alert.ts:132`), the tool gets a 500 and retries. The retry then hits the ledger and gets 200 `duplicate` (`intake.ts:222`), so the alert is never run. Fix: release the key on `error`, or have a known-but-unrun key answer 503 for a bounded time.

**10. Low: a source with no `rule` field is capped at 2 per hour.** `store/src/triggers.ts:89` counts all of that source's alerts as rule `''`, so `perRuleHour` (2) applies before `perHour` (6). Fix: skip the rule cap when there is no rule.

**11. Low: retries never get the exception.** `store/src/runs.ts:466` and `cooldownException` require trigger `security-update`. A retried watch fix (trigger `retry`) waits 7 days.

**12. Low: old `alert` rows resume behind person-accepted runs.** `service/src/budget/month.ts:76` ranks them after person-accepted, while the claim order puts them with `security` (§4: "claims as `security`").

## Tests

- `watch.test.ts` "a later MAL- record…" asserts only `private`, which hides finding 1.
- The (cf) "one real test behind FL-1" does not exist; every pm-config case is config-level.
- No test feeds `checkLockfile` a git or tarball source.
