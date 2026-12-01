# Agentic defence and local mode: security review

`e734ec5..HEAD` (67fc511); wiring, loop, main and e2e skipped. Findings 1 and 3 reproduced on `dist/`.

## Findings

**1. High. The lockfile check reads name@version only.** `service/src/egress/pm-config.ts:204-209, 254-262, 292-297, 380-397`
- **Failure:** the run adds a git-sourced npm dependency, or a uv `source = { git = … }`, with an old version string. Or it rewrites `resolved`/`integrity` of an entry already in the base lockfile. The check returns `ok:true` (reproduced), so the 7-day cooldown is bypassed. Decision 81's planned test would accept it too.
- **Fix:** key each entry on its source. Fail any non-registry source, and any changed integrity of an existing entry.

**2. High. The `MAL-` guard fails open.** `service/src/watch/watch.ts:298-312, 386-421`
- **Failure (a):** a `MAL-` finding on an item that is already open only marks it private. `openMalicious` reads `event.item_opened` rows with `malicious:true`, so it finds nothing: test credentials stay, the version is not denied, and there is no "rotate" page.
- **Failure (b):** it reads only the *oldest* 20,000 `item_opened` rows install-wide (`ORDER BY id ASC`), so newer `MAL-` items go unseen.
- **Fix:** store `dep_malicious` on the item and query open malicious items per app. Re-brief and page it.

**3. Medium. The replay ledger is filled before the caps.** `webhooks/src/intake.ts:316-331`
- **Failure:** with a leaked token, unique `alert_id`s each claim a 7-day ledger row and are only capped afterwards. 100k rows give `ledger_full` (503) for genuine alerts for 7 days (reproduced). A 500 after the claim also loses the alert: the retry is a `duplicate`.
- **Fix:** run the caps and the service's checks before the claim, or let `insertAlertRun`'s `(source, delivery_id)` check be the token sources' ledger.

**4. Medium. Forge-poll runs skip the per-app cap and still take the fast lane.** `service/src/events/poll.ts:143, 297`
- **Failure:** `critical`/`high` Dependabot alerts start `security` runs, 10 per app per poll. `DEP_WATCH_RUN_CAP` is never checked, so a backlog starves person-accepted work.
- **Fix:** route these runs through `startUnderCap`.

**5. Medium. Install-time controls only act after install.** `pm-config.ts:159-187`
- **Failure:** a project `.npmrc` or `pnpm-workspace.yaml` overrides the user files. Scripts and fresh or `MAL-` versions run before `checkLockfile`. In local mode that sandbox holds the owner's `claude` login, with open egress.
- **Fix:** set `npm_config_*` and `UV_EXCLUDE_NEWER` in the step environment. Use `--ignore-scripts` and `--frozen-lockfile`.

**6. Medium. Private package names reach `api.osv.dev` by default.** `advisory-osv/src/registry.ts:193, 242, 322-338, 352-357`; `watch.ts:235`
- **Failure:** these rows all count as public:
  - pnpm rows from a private scoped registry (integrity only);
  - yarn berry `@npm:` rows;
  - NuGet private feeds;
  - private Go modules.

  `privatePrefixes` defaults to `[]` and skips PEP 503 normalisation.
- **Fix:** mark these rows not-public unless the repo's registry config names only public hosts. Normalise prefixes.

**7. Medium. Nothing in committed code enforces inv-88 or inv-90.** `service/src/run/executor.ts:433-436`
- **Failure:** every run, `trigger: alert` included, gets the app's credentials and mirrors. `maliciousRunGuard` is applied nowhere.
- **Fix:** in VS-6, add fixed code keyed on `run.trigger === 'alert'` (no credentials, model-only) and the guard, each with a test.

**8. Low. Unauthenticated clients can fill the in-flight slots.** `intake.ts:359, 263`
- **Failure:** the global `maxInFlight` (16) is counted before auth. Slow bodies on GitHub or HMAC sources make token alert sources answer 503.
- **Fix:** cap in-flight deliveries per source, and check the token before taking a slot.

**9. Low. Some lockfiles are dropped without a trace.** `forge-github/src/dependencies.ts:26-28`
- **Failure:** lockfiles deeper than 4 folders, and unlisted formats (`bun.lock`), get no "not watched" line, so the app reads clean (inv-88).
- **Fix:** report them as not watched.

**10. Low. Decision 82's lookups are not built, and the token shape is not URL-safe.** `api/src/sre.ts:57`
- **Failure:** `PACKAGE_TOKEN_RE` admits `..`, `/` and `:`, and `publishedAt` will take lockfile names the agent wrote. Concatenated, they allow path traversal on the registry host.
- **Fix:** check each ecosystem's name grammar, encode each segment, use `redirect:'error'`, and allow only the two fixed hosts.

**11. Low. The local-mode client-work guard is self-attested.** `service/src/local-mode.ts:73-108`
- **Failure:**
  - `owner.login` is never checked to be a User, so an organisation's login passes every `sameLogin` check.
  - `environment: local` says nothing about the host.
  - Troubleshooting says to write `clientWork: false`.
  - Hooks may listen on `0.0.0.0`, and every alert then answers `ignored` (route `seat`) after taking a ledger row.
- **Fix:** at start, check through GitHub that the owner is a User whose `id` matches. In local mode, refuse `hooks`.
- **Cloud installs:** not weakened (`PocVmSandbox` takes only `OPEN_EGRESS`).

## Checked, no finding
- **Hook intake:** constant-time token compared before the body is read; 8 KiB cap; POST only.
- **Alerts:** `rule` checked at the protected head; caps counted by the database clock.
- **OSV:** fixed host, ID regex, no redirects.
- **Pages:** `{kind, count}` to `ours`; the `MAL-` tracker item holds no content.
