# Local mode (decision 80): `deploy.mode: local`

2026-12-01. The latest version runs on the owner's Mac: the Lima VM sandbox (decision 66, open egress),
the seat route (decision 69), the owner's own repos, GitHub Issues on the owner's repo. Default
(mode absent or `cloud`) is unchanged: wiring still refuses without `deploy.sandbox` (`NO_DEPLOY_MESSAGE`).

## Built
- `api/deploy.ts`: `DEPLOY_MODES`, `deployModeOf`, `LOCAL_MODE_PROTECTIONS_OFF` (+ text), `LOCAL_OPEN_PROXY_ADAPTER`,
  `LocalModeViewSchema`, `localModeView`, `localModeLine`. `api/config.ts`: `DeployConfig.mode`, `.clientWork`
  (on `DeployConfig`, not `DeployLaunchFields`, so `ops/pages.test.ts`'s exhaustive v0.8 field list stays as is).
  `api/actions.ts`: optional `localMode` on status health and on `DigestView` (additive).
- `service/config.ts`: `mode`, `clientWork`; a `mode: local` block may omit `sandbox`/`proxy` (read as null; cloud unchanged).
- `service/local-mode.ts` (new): start checks, applied-config checks, local egress plan, view, log line.
- `service/main.ts`: refuses `config` on any local problem (before anything is opened), logs
  `startup.local_mode {mode, route, microVm:false, egressProxy:false, loginSeparated:false, protectionsOff}`,
  re-checks apps/model map after the first apply. `health.ts`: `localMode` in the report and `/healthz`.
  `observe/digest.ts`: `localMode` in the digest. CLI status/digest and Slack status/digest: local mode first.
- `wiring.ts`: `localModeParts({vm})` (open-local proxy, in-VM `seat-box` host, the four tools without the seat
  guard), `localSandboxAdapters` (PocVmSandbox over `vmChannel`; needs `ports.mcp`), local egress module.
- `sandbox-poc/local.ts`: `OpenLocalProxy` (starts nothing; refuses model rule, secret, inject, MCP rule),
  `vmSeatHost`, `OPEN_EGRESS`; `PocVmSandbox.create` accepts exactly `OPEN_EGRESS`, still refuses a real proxy.
- e2e `support/world.ts`: `local: true` option; scenario `(cu)` `cu-local-mode.test.ts`.
- Docs: getting-started README, 01 (new step 6 "Turn on local mode"), troubleshooting; `/factory-setup`, `/factory-doctor`.

## Choices
1. **Client-work rule (fail closed):** local starts only with `deploy.clientWork: false` literally (absent = unknown =
   refused), no `deploy.organisation`, `environment: local`, tracker/control/app repos all in `owner.login`'s account
   (case-insensitive). Per-run `repo-not-owned` (existing) covers apps added after start. A per-app
   `apps.<name>.owner: client` marker was not added: apps live in spec files outside my paths, and the ownership
   rule already refuses any repo that is not the owner's.
2. **Key route:** refused at start if any of `modelKey, openrouterKey, openrouter, modelAccount, meter, harness` is
   set, and when the applied model map selects a non-seat route. Cloud sandbox parts (`sandbox, proxy, seatBox`) refused.
3. **Harness placement:** the `seat-box` host colocated in the Lima VM (as v0.5 ran it): candidate A's argv (no
   built-in tools, four MCP tools), but no login separation. Run rows record `poc-vm`/`open`; `containment` reads
   `candidate-a` (tool surface only) — the isolation columns tell the truth. No seat guard in local mode.
4. **Egress:** local plan is `{open: true, nothing listed}`, given to the open-local proxy; app credentials (or an
   unknown list) are still refused (security 4's credential half).

## Open (requests)
- `core/.build/requests/local-mode.md` §1: the sandbox gate's local branch (`gates/sandbox.ts`, + new test file).
  Verified in a scratch copy: gates 93/93; e2e `(cu)` full request→merge green. Until applied, local mode starts and
  shows everywhere, but the gate refuses every step (fail closed); `(cu)`'s run case is `skipIf` on the exported
  `sandboxStartGate` and enables itself once applied.
- §2: `poc-setup.sh` rewrites `service.yaml` without the deploy block and still says "stay on v0.5" (guides tell the
  owner to re-add the block). `core/README.md` §1/§8 still point to v0.5.

## Verification (this tree)
tsc -b whole tree clean; Biome clean on touched files; depcruise clean. api+cli+slack+sandbox-poc 1054 passed.
service 2254 passed (the 6 `watch/watch.test.ts` failures were another agent's in-flight edit; 18/18 on rerun).
e2e cu, a, bd-be-bh, bi, br-bt, x1 on both routes: all green except x1's snapshots (new `scan` kind from packs/,
and the seat-route validate snapshot), not touched here.
