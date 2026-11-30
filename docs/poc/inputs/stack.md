# PoC input: engineering stack and repo layout

> Proposal, 2026-11-30, for the owner to accept. Builds on the values, ADRs 0001–0005, [architecture](../../architecture/model.md), [execution](../../architecture/execution.md), [factory as code](../../factory-as-code/README.md), [model access](../../model-access/README.md), [runtime](../../runtime/README.md), [telemetry](../../telemetry/README.md), [identity](../../identity/README.md), decisions 47 and L1–L4. Versions and licences read from the npm registry on 2026-11-30; other claims marked *(unverified)*.

## Summary
- **TypeScript on Node 22, pnpm workspaces**, in a top-level `core/` folder, one package per component or seam.
- **Each seam has one PoC adapter:** `local-user` sandbox, `claude-code` harness, GitHub App forge (not a PAT), `seat` model route, Postgres (not SQLite), OTel with an optional exporter.
- **Tests:** unit, a shared contract suite per seam that adapters and fakes both pass, end to end with a fake harness and fake forge, GitHub Actions. No CI job holds the owner's seat.
- **Owner:** a one-time setup script, then `pnpm poc` daily.

## 1. Language and libraries
**TypeScript (strict, ES modules) on Node 22.**
- **Doors:** the reference MCP SDK is TypeScript; Slack's official Bolt (for the later chat door) is JavaScript.
- **Forge:** Octokit is GitHub's own SDK, with App auth.
- **One action catalogue:** a single Zod definition per action feeds the API, CLI and MCP door, so "same actions on every door" (value 2) is a type check.
- **Value 9:** the client keeps readable code under its perpetual licence (L1).
- **Runner-up Go** (official MCP SDK v1.9, go-github, pgx, OTel Go; single binary): loses on chat SDKs and one shared action schema. **Python** loses on licences: PyGithub and psycopg are LGPL-3.0 under a proprietary core.
- Node 22 reaches end of life April 2027 *(unverified)*: CI tests 22 and 24; move to 24 before the first client.

| Job | Library | Licence | Version |
|---|---|---|---|
| MCP door | `@modelcontextprotocol/sdk` (reference SDK; Zod 3.25 or 4) | MIT | 1.32 |
| GitHub | `@octokit/app`, `@octokit/rest`, retry and throttling plugins (GitHub-maintained) | MIT | 16.1, 22.0 |
| Tracing | `@opentelemetry/api`, `sdk-trace-node`, `exporter-trace-otlp-proto` (exporter still 0.x) | Apache-2.0 | 1.10, 2.12, 0.301 |
| Postgres | `pg`; migrations `node-pg-migrate` with plain SQL | MIT | 8.23; 9.0 |
| API server | `fastify` (OpenJS Foundation) | MIT | 5.12 |
| Schemas | `zod` v4 (actions, emits JSON Schema); `ajv` strict (manifests) | MIT | 4.6; 8.20 |
| YAML, CLI, processes | `yaml`; `commander`; `execa` | ISC; MIT; MIT | 2.9; 15.1; 10.2 |
| Tests | `vitest`, `testcontainers`, `nock` | MIT | 5.1, 12.2, 15.0 |
| Checks | `@biomejs/biome`; `dependency-cruiser`; `license-checker-rseidelsohn` | MIT/Apache-2.0; MIT; BSD-3 | 2.6; 18.9; 5.0 |
| Compiler | `typescript` 7 (new native compiler; fall back to 5.x if a tool lags *(unverified)*) | Apache-2.0 | 7.0 |

**Not used:** the Claude Agent SDK (decision 47: the unmodified `claude` CLI only); OTel auto-instrumentation (it would export SQL text and URLs off the allow-list); an ORM; a queue library (pg-boss, graphile-worker: MIT, mature, but the run table is the queue, claimed with `FOR UPDATE SKIP LOCKED`, closing runtime spike 3 unless contention shows otherwise). The licence gate allows only MIT, ISC, BSD, Apache-2.0 and Unlicense in the shipped core.

## 2. Repo layout
```
core/                      pnpm workspace: the Factory Core (ADR-0001), proprietary (L1)
  packages/
    api/                   C1/C2 action catalogue, HTTP client
    service/               C2 queue, gates, merge tiers, digest, apply, reaper, kill switch, health, wiring
    store/                 C3 queries, run log; migrations/<UTC timestamp>_<name>.sql (forward only)
    seams/                 interfaces + one contract suite per seam
    sandbox-local/         C4 `local-user`
    harness-claude/        C4 `claude -p` launch and preflight
    forge-github/          C9 GitHub App
    route-seat/            C10 `seat`
    telemetry/             C11 OTel setup, allow-list processor
    spec/                  C6 loader, validation layers, lock, explain
      schemas/asf.dev/v1alpha1/{factory,agent,policy,pack,lock}.schema.json
    cli/  mcp/             C1 doors
    testkit/               fake forge, fake harness
  e2e/  compose.yaml  scripts/poc-setup.sh  OWNERS
packs/core/  packs/kit/    C7 and C12 (skills, templates); split into own repos later
.github/workflows/core.yml
```
- **Created only when a step needs them:** `proxy/` (C5 Envoy, with the first key route), `sandbox-e2b/`, `route-anthropic/`, `chat/`, `sandbox-k8s/`. C8 has no package: the `ask` quote check lives in `service/context`.
- **The JSON Schemas are the source** (spec rule 2); types are generated from them. The CLI, CI and service share `spec`, so validation is identical in all three. `docs/factory-as-code/examples/` are test fixtures, so spec and code cannot drift.
- **First tables:** `work_items`, `runs`, `run_steps`, `run_log`, `credentials` (empty in the PoC). The service role has only INSERT and SELECT on `run_log`: append-only by grant.

## 3. Seams
The service imports `seams` only. One wiring file maps deployment config to adapters.

| Seam | Interface | PoC adapter | Next |
|---|---|---|---|
| Sandbox (C4) | `create`, `exec`, `putFiles`, `getFiles`, `destroy`; reports its isolation; `list(runLabel)` for the reaper | `local-user`: a per-run folder owned by OS user `asf-run` | E2B Embed host adapter (`vm`), then `k8s` |
| Harness | `launch(runner, brief) → {argv, env, files}`, `parseResult` | `claude-code` | OpenCode |
| Forge (C9) | `checkout(app, commit, denyPaths)`, `readProtected`, `pushBranch`, `openOrUpdatePR`, `checks`, `pollEvents`, `merge`, `comment` | GitHub App, polling | Webhooks once a host has an inbound door |
| Model route (C10) | `prepare(run) → {env, proxy?}`, `countsSpend`, tier → model ID | `seat`: no proxy, no key | `anthropic-api` behind Envoy |
| Telemetry (C11) | `startRun`, `step`, `generation`, `event`, `endRun` | OTel; exports only if `OTEL_EXPORTER_OTLP_ENDPOINT` is set | Unchanged; the backend is configuration |
| Store (C3) | Not a vendor seam: Postgres is the borrowed part | Postgres 16 in Compose | Client's Postgres |

**The PoC run** (the runner is the harness inside the sandbox):
1. The service checks out the app at the protected commit, minus `dataBoundaries.deny` paths.
2. `putFiles` copies the files into the `asf-run` user's run folder.
3. Preflight refuses to start if `.claude/**` or `.mcp.json` differ from the protected branch, or if a clear-list variable is set (`ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, …).
4. `exec` runs `claude -p` through `sudo -u asf-run` and one fixed wrapper (a single sudoers line), with an environment built from an allow-list. Flags: `--mcp-config --strict-mcp-config`, `--max-turns`, a narrow `--allowedTools`, `--output-format json`. Never `bypassPermissions` or `--bare`.
5. `getFiles` returns a `git bundle`, which the service fetches as data before pushing the run's branch.

**Copy, not worktree.** Each run gets its own copy rather than a `git worktree` of the service's mirror. A worktree would share `.git` and its config across the user boundary.

**Isolation gap.** `local-user` delivers none of `vm`, `gvisor` or `container`, so runtime invariant 4 would refuse every run. The service accepts it only on route `seat` inside decision 47's scope, and records `isolation: user` on the run row. This needs one line added to decision 47's exception row. No spec field changes.

**Forge: a GitHub App, not a PAT.** With a PAT the owner authors every run PR, and GitHub does not let authors approve their own PRs, so the review gate breaks. A PAT also loses `<app>[bot]` attribution and per-request narrowing, lasts months, and its adapter would be thrown away before the first client. The App is the identity design as written: 1-hour tokens narrowed per request, pushes limited to `factory/**` by a ruleset, no `workflows` or admin permission, webhook inactive (it polls). Setup is about five minutes with GitHub's manifest flow; the key is a 0600 file in a 0700 folder `asf-run` cannot read.

**Store: Postgres, not SQLite or embedded.** Runtime says "Postgres container, not SQLite", and needs `SKIP LOCKED`, grants and nightly dumps. SQLite would add a second dialect and a data migration mid-PoC. Postgres listens on 127.0.0.1 with a password `asf-run` cannot read.

**Telemetry.** A span processor drops attributes off the allow-list; export failures are counted, never thrown. On `seat` there is no proxy log, so each step gets one `generation` from the harness result, marked evidence (telemetry's fallback). Export to the owner's Langfuse is optional; the run log is the record.

## 4. Testing
- **Unit (Vitest):** policy combining, ceilings, merge-tier checks, digest selection, the command builder, the environment allow-list, preflight.
- **Contracts:** `seams` exports one suite per seam (`sandboxContract(make)`, …); real adapters and fakes both run it, keeping fakes honest. The sandbox suite holds runtime invariant 9's egress-escape tests; those `local-user` fails are listed as expected failures tied to decision 47, so the exception stays visible. The forge suite uses recorded fixtures (`nock`) in CI and runs live against a throwaway repo on the owner's machine.
- **Store:** real Postgres (`DATABASE_URL` or Testcontainers), one schema per file.
- **End to end:** service, real Postgres, a fake forge (in-memory API plus a local bare git remote) and a fake harness (edits, commits, prints `claude`-shaped JSON) through the real `local-user` adapter. Scenarios: request → accept → run → PR → green → tier → merge; a limit failure reaching the digest; kill switch; restart requeues from the branch; refusals (preflight mismatch, clear-list variable, non-owner requester).
- **Live smoke:** `pnpm test:live`, one tiny item on real `claude -p`, owner's machine only.
- **CI:** Biome, `tsc`, dependency-cruiser, licence gate; unit and contract tests on a `postgres:16` service container; end to end with a real `asf-run` user; `factory validate` over the spec examples. Actions pinned by SHA.

**Parallel agents.**
- **Interfaces first:** `api`, `seams`, the schemas and the first migration land as human-merged PRs; then adapters, doors and service modules build in parallel against the contract suites.
- **One work stream per package** (`core/OWNERS`); a task touches one package and its tests; an `api`, `seams` or schema change is its own PR, merged first.
- **dependency-cruiser** enforces: adapters import only `seams`, only the wiring file imports adapters, doors import only `api`.
- **Migrations** are timestamp-named, one per PR (node-pg-migrate refuses out-of-order runs); lockfile conflicts: rebase, rerun `pnpm install`.

## 5. Dev setup and day one
**Contributors** (this container has everything):
```
corepack enable && cd core && pnpm install
docker compose up -d postgres && pnpm test
```

**The owner:**
```
git clone <private repo> asf && cd asf/core && pnpm install && pnpm build
./scripts/poc-setup.sh                    # once
pnpm poc                                  # daily: Postgres + service on 127.0.0.1
pnpm factory request "…" --app my-app
```

**`poc-setup.sh`** prints each step, then: checks the tools; creates `asf-run` and its sudoers line (never in the docker group: invariant 10); starts Postgres and migrates; runs GitHub's App manifest flow and installs the App on chosen repos; has the owner sign in once by hand (`sudo -iu asf-run claude`); registers the MCP door.

**"One command?"** Daily, yes. The first time also needs sudo and two steps the design keeps human: the login and the App install. The service runs natively, not as runtime's single image, because it starts processes as a host user; the image arrives with the E2B adapter.

## Values check
1 Thin: yes, 14 packages each tied to a component or seam, 5 deferred. 2 Doors: yes, one catalogue. 3 Seams: yes, one wiring file. 4 Borrow: yes, no queue, ORM or crypto written. **5 Safe: no**, decision 47's exception, plus one line for `local-user`. 6 Autonomy: yes, turns, timeout, one run, daily cap. 7 Everyone builds: not in the PoC (owner only). 8 Attention: yes, same gates and evidence. 9 Client owns: yes, permissive dependencies, readable code, L1.

## Open points
1. **macOS login storage.** Can `claude` keep its login for an OS user with no GUI session (the keychain)? If not, run `asf-run` in a Linux VM, for example Lima, Apache-2.0 *(unverified)*. The VM would also deliver `vm` isolation.
2. **The headless permission mode** for a narrow tool list, a spike in model access.
3. **Blocking loopback for `asf-run`**, using `iptables -m owner` on Linux and `pf` on macOS *(spike)*.
4. **The repo README** says "No implementation until the full system design is complete". It needs updating when the build starts.
