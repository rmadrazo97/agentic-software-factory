# CI fix: why GitHub Actions fails while the container suite passes

Source: run 46664031949 (main @ ca96ddc), jobs `test` 142700966269, `envoy` 142700965881, `sshd` 142700966405.
The runs for v0.4, v0.5 and v0.6 fail the same way. No change under `.github/`. No test, invariant or check is
skipped or loosened. The runner's `secure_chain` and the service's `checkPostgresUrl` are not changed.

## 1. Unit, contract, store and e2e (107 failed)

| Failure (log line) | Cause | Fix | Verified here / CI must confirm |
|---|---|---|---|
| 91 e2e scenarios and 18 `service/main.test.ts` cases: `ServiceConfigError: postgres must be local, with no password in the URL`, plus `expected ServiceConfigError … to match ServiceStartError` | CI's `DATABASE_URL` is `postgresql://postgres:postgres@localhost:5432/postgres`. The e2e world and `main.test.ts` pass it to `postgres.url`, and `checkPostgresUrl` refuses a password by design. The container suite uses dev-pg (a unix socket with trust auth), so it never had a password. | `e2e/src/support/db.ts` and `main.test.ts` take the password out of every URL they build and put it in `PGPASSWORD`. `pg` and `psql` read it from there. The service check is unchanged. | Reproduced locally with a CI-like Postgres 16 (TCP on 5432, scram-sha-256, password `postgres`): 18 `main.test` failures and e2e (a) fail before the fix and pass after it. Full suite results are below. |
| `store/log-and-state.test.ts` "refuses to open for a login that cannot take the service role": `password authentication failed` instead of `permission denied to set role` | The test creates `CREATE ROLE … LOGIN` with no password. Under password auth the login is refused before it reaches `SET ROLE`. | When the admin URL has a password, the role gets the same one. The assertion is unchanged. | Reproduced and fixed against the same CI-like server. |
| `sandbox-e2b` "no Docker socket inside": `expected '0' to be '1'` | The fake microVM (unprivileged namespaces) shares the test machine's file system. A GitHub runner has `/var/run/docker.sock`, so the fake VM saw it. | `testing/namespaces.ts`: the fake VM mounts a fresh tmpfs over `/run` (and over `/var/run` when that is a real folder). A microVM has its own `/run`. | Reproduced inside a private mount namespace with a socket at `/run/docker.sock`: it fails before the fix and passes after it. All 116 `sandbox-e2b` tests pass. |
| `sandbox-e2b` "the in-VM probe reaches outside": `reached 3 destination(s)`, expected 1 | The "network left open" rig shares the host's network, so the default host probe ports on 127.0.0.1 hit the runner's own services. CI's Postgres service is mapped to 5432. | `testing/harness.ts`: when `leaveNetworkOpen` is set, the rig probes one loopback port known to be closed instead of the defaults, so `outside` is the only destination it can reach. Closed-network rigs still use the defaults, and an explicit `adapter.hostProbePorts` still wins. | Locally, with Postgres on 5432: `reached 2` before, passes after. **CI must confirm** the third destination; it is probably sshd on 22 or the gateway, and the fix covers both. |

## 2. Envoy (pinned 1.34.1)

| Failure | Cause | Fix | Verified here / CI must confirm |
|---|---|---|---|
| `open-inject validates` and inv-54 "an injected secret reaches only its host…": `Empty route/virtual host per filter configuration for asf.inject.0 filter` | `render.ts` enabled each disabled `credential_injector` per route with `{"@type": "…route.v3.FilterConfig"}` and no `config`. Envoy rejects a `FilterConfig` without `config`. An empty `config: {}` is the documented way to enable a disabled filter as it is. | `render.ts` now emits `config: {}`. `schema.ts` now requires `config: {}` on a route `FilterConfig`, so the structural check refuses the shape Envoy rejects (stricter, not looser). The `inject.json` golden is regenerated (only these 3 lines change). The render.test mutation that puts a filter config on a mirror route uses the new shape, so it still reaches the "filter config outside inject" check. | All `@asf/proxy` tests pass. Envoy is not run here (no external binaries), so **CI must confirm** that 1.34.1 validates and serves `open-inject`. |
| `counts denials per host and port`: times out after 5000 ms | The denial count reads Envoy's file access log. Envoy flushes file logs every 10 s by default (`--file-flush-interval-msec`), and the test polls for at most about 5 s. The `NodeProxy` contract run, which writes at once, passes. The same lag would affect any denial read during a step. | `envoy-runner.ts` starts Envoy with `--file-flush-interval-msec 1000`. | The stand-in binary tests pass. **CI must confirm** with real Envoy. This cause is inferred: the log shows only the timeout. |

## 3. Runner and VM contract through sshd

| Failure | Cause | Fix | Verified here / CI must confirm |
|---|---|---|---|
| 11 `poc-vm.ssh.test.ts` cases: `runner exec failed (exit 5): binary outside the harness folder`. The direct root channel passes. | The ssh suite uses `makeSystemFixture`, which puts the harness under the runner's default `/opt/asf/harness`. `pin_binary` requires every folder above the binary to be root-owned and writable by root only (`secure_chain`). GitHub's Ubuntu image runs `chmod -R 777 /opt`, so `/opt` is world-writable without the sticky bit, and the runner correctly refuses every binary there. The direct-channel fixture uses a private harness folder under `/tmp` (sticky), which is why it passes. | The runner is unchanged: its refusal is correct. `sandbox-poc/src/testing/fixtures.ts` `makeSystemFixture` now takes group/other write off each root-owned, non-sticky folder above the harness and skeleton folders, as `provision.sh` assumes and Ubuntu's default `/opt` (0755) already is, and puts the old modes back in `cleanup`. This follows the precedent of `ensureLinkProtection`, which sets the sysctls the runner requires. | Reproduced in a private mount namespace (overlay `/opt` set to 0777, private `/srv`, `/usr/local/lib` and `passwd` with `asf-run`, runner defaults over the direct channel): **11 failed / 6 passed**, the same as CI, without the fix; **17 passed** with it. The ssh hop itself was not reproduced. **CI must confirm** that `/opt` was the only insecure link. If `/usr/local` or `/usr/local/lib` were also writable, the same fix covers the skeleton chain. |

## Full suite here
- **CI-like run** (`CI=true`, Postgres 16 on TCP 5432 with scram auth, `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres`, `pnpm test`): 7572 passed, 38 skipped, **10 failed**.
  The 10 failures are in `api/wave-b.test.ts` (takeover event schema), `service/replay/replay.test.ts` (80% rule), and e2e `bj-run-cap`, `bk-bl-month` and `bn-bq` (budget). They come from the in-progress
  owner-decisions work on this base (7590926), not from this change: the same 10 fail with this diff reverted, and they also fail under dev-pg.
  Before this change, these jobs failed with 107 / 3 / 11 failures; none of those remain.
- **Container style** (`scripts/dev-pg.sh run --`): the affected packages (proxy, sandbox-e2b, sandbox-poc, store, `service/main.test.ts`, e2e (a) and (bd/be/bh)) pass: 1016 passed, 18 skipped.
- Not run here: real Envoy (the `envoy` job), the ssh hop of the `sshd` job, the kit `node --test` step, and
  `actionlint` and `diff-cover`.

## Also
- `.build/notes/ahead-v06-egress.md` says "an empty `FilterConfig`". That now means `FilterConfig` with `config: {}`.
- On this base, `biome check` reports organizeImports in `forge-github/src/forge.ts`, `seams/src/fakes/forge.ts`,
  `seams/src/index.ts` and `service/src/wiring.ts`. None of these files is touched here.
