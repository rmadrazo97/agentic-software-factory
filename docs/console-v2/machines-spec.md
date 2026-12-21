# Machines screen: spec v2 (mock approved 2026-12-20; v2 applies the Fable spec review)

Mock: `/private/tmp/claude-501/s/277496461711/scratchpad/mock/index.html`, route `#app/<id>/machines`
(http://127.0.0.1:5180/#app/factory/machines; the `v19: Machines` script block). Screenshots:
`scratchpad/ship/m3-*.png`. Pattern: Pipeline (factory #252 api, #254 service+CLI; console #99).

## Goal

A simple, minimalist, **view-only** page of the machines the factory uses: a grid of cards grouped as
**Workspaces** (the sandbox slots, where agents work) and **CI runners** (this repo's own ci-local
runner VMs). Click a card for its detail. Nothing is changed from the console in this version.

Future, not built: remote machines (PCs, Raspberry Pi, phones, servers, cloud). The contract carries
`kind` and `host` so a new kind is one more card.

## Rule: only facts the factory reads

Every value comes from a factory read; anything else shows "not reported". Fixed explanatory copy is
allowed only where marked "fixed copy" and never phrased as a measured fact.

### Sources, element by element

| Element | Source |
|---|---|
| Header "N slots, K working" | `machines` workspace count; K = workspaces whose slot has a live step (`slots[k].liveStep`, or with one slot `status.liveStep`) |
| "runs today X of Y" | `status.dailyRuns` |
| "N protections off" chip, Security tab badge | count of `status.health.localMode.protectionsOff` |
| Card: name, state, CPU, memory, disk | `machines` (limactl) |
| Card: OS, memory/disk use bars, uptime (workspaces) | `machines` probe fields (`os`, `memoryUsedBytes`, `diskUsedBytes`, `uptimeSeconds`); null → "not reported", no bar |
| Card: "Idle" / "<KEY> · <kind> step" | `slots[k].liveStep` (one slot: `status.liveStep`), **text only on the card** |
| Card: "Toolchain mismatch" tag | this slot's comparison (Toolchains below), only on the mismatching card |
| Overview: Runs on | `kind` + `host` ("Lima VM · This machine") |
| Overview: Sandbox | `config` view's sandbox adapter, if served; else "not reported" |
| Overview: Agent | `status.health` harness pin / found |
| Overview: Model, Run limits | `config.runner` (`modelTier`, `maxTurns`, `timeoutMinutes`); budget cap not shown |
| Overview: Now | live step key (link to the run, detail only) + kind; app from the status items by key; elapsed only from `status.liveStep.startedAt` when keys match, else omitted |
| Toolchains tab | declared: `vmToolchains.apps`; found: that slot's `slots[k].toolchains`, or for slot 1 / one slot `vmToolchains.check.found`; `null` → "not reported", no tag; plus the check status and rule (kept from the current screen); rows not compared show a grey dot and "not compared" |
| Connectivity: Factory service | the status read answered |
| Connectivity: Database | `health.postgres` |
| Connectivity: VM | `slots[k].vm` + `rule`, else `health.vm` |
| Connectivity: Agent login | `slots[k].login`; one slot → "not reported" |
| Connectivity: Internet from runs | `protectionsOff` contains the egress entry → "Open", else the delivered egress if served, else "not reported" |
| Connectivity: GitHub row | **dropped** (no read says "reachable") |
| Security (workspace) | `localMode` mode, route and `protectionsOff`, one row per entry; "Recommended" text is fixed copy per known entry; Repos row from the route |
| CI runner Overview | name, state, CPU, memory, disk, `createdAgo` (from the clone's epoch: "created 13 min ago", not uptime); the template says "Template: each job clones it" (fixed copy); OS and use bars are **not shown** for CI VMs (one muted line "Use not measured: the factory never enters a CI job VM") |
| CI runner Security | measured from limactl: host folders (`hostMounts`), this Mac's services (`hostLoopback`), port forwards (`portForwardsBlocked`); "Fresh VM per job" shown as **"Declared by ci-local, not verified"** with the clone name and age as the observed facts |
| CI checks (per app) | `status.health.ciCheck` = the **CI credential check of each app's workflows** (not results from these VMs). It lives in a small "CI checks" list **under the CI runners group**, shown even when there are no CI VMs; failures listed with file:line, rule and fix (kept from the current screen) |

**Named deviations from the approved mock** (tell the owner): CI runner cards lose OS and use bars
(the factory never enters a CI VM); the GitHub connectivity row is dropped; CI checks move from a CI
runner tab to a list under the CI runners group; the card shows "created X ago" for CI clones.

## The read: `machines` (factory repo)

- Optional action `machines`, `POST /v1/machines`, doors `['cli','console']`, `mcpTool: null`,
  `mutates: false`, level `status`. **Always bound** (no route switch, as `pipeline`); `reason:
  'not-local'` when the sandbox adapter is not the PoC VM. Input `{}` `.strict()`.
- `core/packages/api/src/machines.ts`, zod `.strict()` schemas and a `MACHINES_LIMITS` const (as
  `PIPELINE_LIMITS` in `pipeline.ts`):

```ts
{
  at: string
  source: 'lima' | null
  reason: 'not-local' | 'no-lima' | 'failed' | null
  machines: Array<{
    id: string
    role: 'workspace' | 'ci-runner' | 'ci-template'
    slot: number | null            // workspace slot 1..4; null for CI
    ciSlot: number | null          // the clone's ci-local slot number; null otherwise
    kind: 'lima-vm'
    host: 'this-machine'
    state: 'running' | 'stopped' | 'other'   // Running / Stopped / anything else
    arch: string | null
    vmType: string | null
    limaVersion: string | null
    cpus: number | null
    memoryBytes: number | null
    diskBytes: number | null
    os: string | null              // workspaces, from the stats verb
    memoryUsedBytes: number | null
    diskUsedBytes: number | null
    uptimeSeconds: number | null   // workspaces, from the stats verb (since boot)
    createdAt: string | null       // CI clones, from the 10-digit epoch suffix
    isolation: {
      plain: boolean | null        // config.plain
      hostMounts: number | null    // absent or [] → 0; non-array → null; count only, never paths
      hostLoopback: boolean | null // config.networkOpts.hostLoopback (the Lima setting only)
      portForwardsBlocked: boolean | null  // true when plain === true, or the FIRST rule (Lima applies the first
                                           // match) is ignore:true, guestIP 0.0.0.0, guestIPMustBeZero:false,
                                           // guestPortRange [1,65535], proto any
    }
  }>
}
```

- **Which VMs.** Workspace VMs are exactly the names derived from this service's own config
  `vm.sshTarget` and `vm.slots[].sshTarget` (host part minus the `-vm` suffix; slot = index + 1).
  Among the remaining names only: `asf-ci-base` → `ci-template`, `^asf-ci-(\d+)-(\d{10})$` →
  `ci-runner` (`ciSlot`, `createdAt`). **Every other VM is dropped and never returned** (its name is
  the owner's data). Tests: an instance named `ci-base` (its slot VM is `asf-ci-base`: workspace wins),
  a foreign VM, other factory instances.
- **limactl read.** `execFile('limactl', ['list','--json'])`, minimal env (HOME, PATH), no stdin,
  timeout 5 s, output ≤ 1 MiB, parsed **line by line** (one JSON object per line), ≤ 64 lines, a bad
  line skipped. **Allow-list**: `name, status, arch, cpus, memory, disk, vmType, limaVersion,
  config.plain, config.mounts (count), config.networkOpts.hostLoopback, config.portForwards (→ bool)`.
  Nothing else is read into memory objects returned (no `dir`, `IdentityFile`, `sshConfigFile`,
  `sshLocalPort`, `hostname`, `config.user`, `config.provision`, PIDs). A custom `LIMA_HOME` is not
  supported (documented: empty workspace match or `failed`). No limactl → `no-lima`. Cached 15 s,
  single-flight.
- **Stats verb (workspace usage).** The slot SSH route is a forced command into `core/vm/asf-runner`
  with a fixed verb list, so add a read-only verb **`stats`** modelled on `toolchains`
  (`core/vm/asf-runner` ~820-828, 876-881): fixed reads of `/etc/os-release` (PRETTY_NAME),
  `/proc/meminfo` (MemTotal, MemAvailable), `df -B1 /`, `/proc/uptime`; prints validated `key=value`
  lines only; exits **before `take_lock`**, kills nothing; safe beside a live step. Adapter method
  `stats(slot)` in `core/packages/sandbox-poc` (PocVmSandbox and SlotSandbox, like `toolchains(slot)`).
  An older runner answers `unknown verb` → nulls. Never `limactl shell`. Stats probes run in parallel,
  timeout 3 s each, cached 60 s; the whole answer stays well under the console proxy's 10 s. A VM
  the list says is not running shows no usage (its probe is not waited for) and its cached numbers are
  dropped.
- Masking: every string field length-capped and masked like `pipeline`; unknown/malformed → null,
  never a throw.
- CLI `factory machines`: one line per machine, the reason when empty.
- OWNERS rows. Read `context/security.md` first: this adds a host command and a runner verb; argv is
  fixed and nothing from a request or a repo reaches either.

### Split (each its own PR, stacked)

- **M1** api contract `machines.ts` + action + the compile-forced `http.ts` `optionalLevelAs` entry
  (`machines: 'status'`) and handler slot (as #252 did). Full review.
- **M2** `core/vm/asf-runner` `stats` verb + `asf-runner.test.sh` + the sandbox-poc adapter method.
  Full review. Note in the PR: the runner re-syncs into the slot VMs at the next `factory up`/restart
  (`asf_vm_runner_sync`), which is the owner's call.
- **M3** service `core/packages/service/src/machines/` (index, lima parser, tests) + wiring + CLI +
  OWNERS. Works without M2 (usage "not reported").

Tests: parser fixtures in the **real** shape (keys absent: `mounts`, `portForwards` on plain VMs;
`plain:true` workspaces with `hostLoopback:true`; CI template/clones with the ignore-all rule and
`hostLoopback:false`), the leak fixture above, malformed line, >64 lines, >1 MiB, timeout, no limactl,
not-local, one slot vs two, stats parse and `unknown verb`, name collisions.

## The screen (console repo, PUBLIC)

### Routing

- `#app/<name>/machines` and `#machines` render the **same factory-wide screen** (no per-app
  filtering; the mock shows all). Detail in the hash: `#app/<name>/machines/<vmId>` (and
  `#machines/<vmId>`); "‹ Machines" goes back to the grid. Tab is local state.
- The "N protections off" chip opens the first workspace's Security tab; with no workspace it is
  shown without a link.
- Migrate tests: `App.test.tsx:263`, `useScreenReads.test.tsx:53`, `nav.test.ts:149` and `:566`,
  `Machines.test.tsx`.

### Plumbing

- Add `/v1/machines` to the proxy `ALLOWED_ACTIONS` (read key), update `proxy.test.ts`,
  `guard.test.ts` and `docs/security.md` (remote viewers with the read key get it), add the route and
  `/v1/vm/toolchains` to `e2e/stub-factory.ts`.
- `src/machinesApi.ts` hand-written types until M1 merges, then regenerate `docs/api/v1-schemas.json`
  and check the fixture in `src/api.test.ts`.

### States

- Join: a workspace card = the `machines` row with `slot = k`, joined to `slots[k]`; with one slot
  (no `slots` route: 404) to `status.health.vm` and `status.liveStep`, login and per-slot toolchains
  "not reported".
- `machines` 404 (older factory) or `reason` set: **build workspace cards from `slots`/health**
  (allocation and use "not reported") with a quiet line giving the reason; CI runners group shows
  only the CI checks list. Every existing fact (slots, toolchains, mode/protections, CI checks) stays
  visible in every state — one unit test per reason asserts it.
- Loading, failed, out-of-date, offline and not-live states keep today's `ReadState`, `OutOfDate`
  and the "never sample data" note (`Machines.tsx:63-66`).
- Empty group → hidden, except CI runners when CI checks exist.

### Display rules

- Cards as in the mock; stopped muted; `ci-template` in CI runners with its line; `other` → muted
  dot, "Not reported"; long names truncate, full name in the detail header. The card is a button;
  no nested links.
- Mock-only preview checkboxes are **not** built.

### Read-only notice (popover)

- Header pill "Read-only" and a footer line "View only in this version: managed as code in the
  factory". Each is a real `button` with an accessible name; the panel opens on hover, focus and
  tap, stays open while hovered, closes on Escape, blur and outside tap, is tied with
  `aria-describedby` / `role="tooltip"` (or a Radix popover also opened on hover/focus), and stays
  inside the viewport at 390 px.
- Text (fixed copy): "View only, for now. This first version shows machines; it changes nothing.
  They are managed as code: policy, toolchains and runners in `.factory/factory.yaml` by pull
  request; workspace slots at setup (`--slots`, 1 to 4) and the VMs with `factory up`; CI runners in
  `core/scripts/ci-local/runners.yaml` with `ci-local.sh apply`, their label in policy `ciRunners`."

### Fixture and tests

- `src/fixtures/v1-machines.ts`: names only from `shop`, `asf-gui` (apps) and VM names `asf`,
  `asf-2`, `asf-ci-base`, `asf-ci-1-<epoch>`; no owner app names, host paths, user names or the
  owner's real versions/sizes. Hand-written in the pipeline fixture's manner.
- Unit: grouping, join rule, one slot, each `reason`, 404, nulls everywhere, per-slot mismatch on the
  right card only, 64 machines, routing, chip target.
- e2e at 1440 and 390 px: grid, every tab, detail route and back, popover by keyboard (Tab, visible,
  Escape), hover, and tap at 390 px for both triggers; no console errors; add Machines to
  `e2e/overflow.e2e.ts`.

## Out of scope

Any action (start, stop, restart, add machine), remote machines, usage history or charts.
