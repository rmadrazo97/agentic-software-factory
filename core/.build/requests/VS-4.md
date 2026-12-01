# VS-4 requests (Watch): shared files VS-4 does not own

## 1. `seams/src/contract/forge.ts`: `lockfiles` cases in `forgeContract` (VS-0)

The cases run today as `forge-github/src/dependencies.test.ts` (GitHubForge on the emulator). For
every adapter and FakeForge, add after the `permission` case:

```ts
    it('v0.8 agentic defence: lockfiles lists table names only, sorted, at most LOCKFILE_MAX_DEPTH deep', async () => {
      const head = await f.defaultBranch(r);
      for (const ref of [head.name, head.sha]) {
        const list = await f.lockfiles(r, ref);
        expect(list.map((l) => l.path)).toEqual([...list.map((l) => l.path)].sort());
        for (const l of list) {
          const base = l.path.slice(l.path.lastIndexOf('/') + 1);
          expect(Object.hasOwn(LOCKFILE_TABLE, base)).toBe(true);
          expect(l.ecosystem).toBe(LOCKFILE_TABLE[base as LockfileName]);
          expect(l.path.split('/').length - 1).toBeLessThanOrEqual(LOCKFILE_MAX_DEPTH);
          expect(l.path.split('/')).not.toContain('..');
        }
      }
    });

    it('v0.8 agentic defence: lockfiles of an unknown ref is not-found, never an empty list', async () => {
      await expect(f.lockfiles(r, 'f'.repeat(40))).rejects.toMatchObject({ code: 'not-found' });
    });
```
(imports: `LOCKFILE_MAX_DEPTH`, `LOCKFILE_TABLE`, `type LockfileName` from `@asf/api`.)

## 2. `api/src/tracker.ts` `EventFields` and `seams/src/fakes/tracker.ts` (VS-0)

- `EventFields` gains `package?: string; version?: string` (`PACKAGE_TOKEN_RE`, security-update only).
  `tracker-github/src/mapping.ts` already renders them (code spans, shape-checked) and accepts
  severity `unknown`. Then `service/src/events/fields.ts` can pass a watch finding's package and
  version (not for a `MAL-` item, which stays kind and severity only) and `unknown`.
- `FakeTracker.create`: `EVENT_FIELDS += package, version` (same check) and severity `unknown`, to
  match the real adapter. Until then `fields.ts` leaves out `unknown` and the package.

## 3. `seams/src/fakes/forge.ts` `FakeForge.lockfiles` (VS-0)

Match `GitHubForge` (`forge-github/src/dependencies.ts` `lockfilesOf`): skip paths inside a
`node_modules` folder (a vendored dependency's lockfile) and unsafe tree paths (empty segment, `.`,
`..`, backslash, NUL).

## 4. `api/src/store.ts` `DepWatchStore` (VS-0; store impl VS-4 or later)

A read for "Closed items follow agent requests' blocking rule": `closedDepItem(app, depKey)` →
`{ closeReason, closedAt } | null` (latest), so the watch skips a finding whose item a person closed
within `KEY_BLOCK_DAYS[reason]`. Today a cancelled watch item reopens at the next daily run while
the vulnerable version stays (shown, never silent; noisier than the rule).

## 5. VS-6 wiring (for the wiring agent, no shared-file change)

- `DefencePorts.dependencyScanner = osvScanner({ exec, digest })` (`@asf/advisory-osv`): `exec` runs
  the `ScannerJob` in a sandbox with no model, no credential and `allowHosts: []`; `digest` is the
  release's pinned OSV-Scanner digest (the adapter refuses to run without one).
- `DefencePorts.advisories = osvSource()` only when `depWatch.osv` is not false (the service's own
  egress to `api.osv.dev`; never a sandbox's).
- Loop: `tickDepWatch(ctx)` (`service/src/watch`), e.g. each minute; it runs each watched app once
  per UTC day from `depWatch.hourUtc`. `factory-admin depwatch --app <a>`: `runDepWatch(ctx, { apps: [a] })`.
- inv-88: before a run of app `a` starts, `maliciousRunGuard(ctx, a)`: `testCredentials: false` →
  no test credential; `deny` → the versions VS-3's package-manager files deny where the manager can.
- The forge poll joins watch findings by itself once `ctx.defence.depWatch` is set.
