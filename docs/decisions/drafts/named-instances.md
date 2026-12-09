# Draft: named instances, several factories on one machine (proposed decision 92)

> 2026-12-09 · **Draft for the owner's approval. Not decided.** Issue #18. Decisions 86 to 90 are taken in [plan-autonomy §5](../../poc/plan-autonomy.md) and 91 by the brief-hash pull request (#44), so this draft takes 92; renumber at merge. Most of the code already shipped with the autonomy release (AU-11, #30); this records the scheme it built and the gaps the same pull request closes.

## Proposed decision row

| # | Item | Decision | Why | Code |
|---|---|---|---|---|
| 92 | Several factories on one machine | **One instance name derives every machine-wide resource.** `ASF_INSTANCE=<name>` or a leading `--instance <name>` (setup, `poc.sh`, the CLI) picks it; absent or empty means `default`, which is today's install with every path, port, VM and service name unchanged. A name is `^[a-z]([a-z0-9-]{0,14}[a-z0-9])?$`. Each other instance gets its own config folder, data folder, VM, user services, `factory-<name>` link and a port block chosen once by setup. A port that another instance claims is refused, with that instance named, both at setup and at `up`. | One factory per client or per product, without shared secrets or a second install failing to start. Existing installs need no change. | `api/src/local.ts` (the derivation), `scripts/poc.sh` and `poc-setup.sh` (the bash copy), `cli/src/commands/instances.ts` |

Approve it, change it or reject it. Until then, the scheme below is what main runs.

## The scheme

| Resource | `default` (today) | instance `<name>` |
|---|---|---|
| Config, secrets, `service.yaml`, setup state | `~/.config/asf` | `~/.config/asf/instances/<name>` |
| Mirrors, logs, run folder, Postgres data, pack cache | `~/.local/share/asf` (pack cache `~/.cache/asf/packs`) | `~/.local/share/asf/instances/<name>` (pack cache inside it) |
| Ports: API, MCP, accept page; Postgres socket number | 7461, 7462, 7463; socket 7463 | block *n* ≥ 1: `7461+10n`, `+1`, `+2`; socket `+3` |
| Lima VM, ssh alias | `asf`, `asf-vm` | `asf-<name>`, `asf-<name>-vm` |
| launchd / systemd user services | `dev.asf.service`, `dev.asf.slack` / `asf-service`, `asf-slack` | `dev.asf.<name>.service`, `dev.asf.<name>.slack` / `asf-<name>-service`, `asf-<name>-slack` |
| CLI link | `factory` | `factory-<name>` (or `factory --instance <name>`) |

- **One source.** `instanceConfigDir`, `instanceDataDir`, `instanceLocalFile` and `instancePortBlock` in `@asf/api` are the derivation. `poc.sh` keeps a bash copy (`asf_instance_paths`, `ASF_PORT_BLOCK_*`, `ASF_INSTANCE_RE`). A test (`api/src/local.test.ts`) holds the two copies equal.
- **The port block.** Setup picks the first block, from 1 up, whose four numbers no other instance claims and whose three TCP ports are free at that moment. It keeps the block in the instance's setup state (`port-base`) so that a rerun keeps it, and writes the API and MCP ports into that instance's `service.yaml`. The CLI reads the API port from there. A Postgres socket number is never a TCP port of any block. The one exception is `default`, which keeps socket 7463, the same number as its own accept page: a unix socket and a TCP port do not collide, and changing the number would move an existing install's database URL.
- **Claims.** An instance claims the ports in its `service.yaml` (`ports.api`, `ports.mcp`, the Postgres URL's socket number, and `deploy.accept.listen.port` when it is written), plus its whole block. `default` with no block claims block 0. An instance claims only an accept port it wrote; its own `up` also checks the page's default port. Another instance's accept port that falls inside this instance's own claims (its block or `ports.*`) is ignored when this instance checks, so one instance's mistake is refused at its own `up` and never blocks another's. `poc.sh` reads `service.yaml` with node and the `yaml` package; before `pnpm install` it falls back to a line-based reading of the layout setup writes.
- **Refusals, each naming the other instance.** Setup refuses an `ASF_API_PORT` or `ASF_MCP_PORT` that another instance claims. `up` refuses a listener that another instance claims, and, while the service is not running, a listener that another program holds. `factory up` and `factory vm toolchain sync` always hand the resolved instance to `poc.sh` (`--instance default` too), so the CLI and the script never disagree, and the CLI gets the same lines.
- **Seeing them.** `factory instances` and `poc.sh instances` list every instance, its ports and whether it runs. `factory status` and `poc.sh status` print the instance on the first line when the instance is named or another one exists. A single default install prints exactly what it did before.
- **The VM is per instance.** Each VM holds its own `claude` login and run folders, so one instance's agent never sees another's.

## What this pull request adds

- The accept page's port is checked at `up` and claimed when written. Before this change, a named instance that set `deploy.accept` without `listen.port` would have bound 7463, the default instance's port, without a check. `up` now refuses it, names the default instance and gives the fix (`deploy.accept.listen.port: <base+2>`). A port acme writes inside the default's block (7463, or 7461) refuses acme only.
- An empty `ASF_INSTANCE` now means `default` in the CLI, as it already did in `poc.sh` and the Slack door. An empty `--instance ""` is refused in all three instead of silently meaning `default`.
- The CLI always passes `--instance <resolved>` to `poc.sh`, `default` included.
- Tests for the derivation itself (`api/src/local.test.ts`): `default` unchanged, the block arithmetic, no socket number on a TCP port, the name pattern, and the bash copy equal to the TypeScript one (constants, and `poc.sh` sourced with block 2). `service/src/poc-instances.test.ts` covers the accept-port claims with both readers. A named instance's rendered `service.yaml` names only its own folders and VM.

## Differences from the issue's wording

- The issue named the folders `~/.config/asf/<name>`. They are `~/.config/asf/instances/<name>`, so that an instance name can never collide with the default's own files and folders (`setup`, `pg`, `logs` and so on).
- `status` names the instance only when there is more than one instance, or when the instance is named. This keeps a single install's output byte-for-byte the same.
- The issue allowed the VM to be shared or per instance. Only per instance is built; a shared VM is not offered.

## How to use it

```sh
./scripts/poc-setup.sh --instance acme     # its own folders, VM, services and port block
factory --instance acme up                 # or ASF_INSTANCE=acme factory up, or factory-acme up
factory instances                          # every instance, its ports, running or stopped
```

- **A second console.** The asf-gui console reads the default instance's API and token. A console for another instance is started with that instance's API URL and token file: `--api-url http://127.0.0.1:7471 --token-file ~/.config/asf/instances/acme/api-token`, or `ASF_API_URL` and `ASF_API_TOKEN_FILE` (asf-gui GH-19). `factory instances` shows the API port.
- **The accept page** of a named instance needs `deploy.accept.listen.port` set to its block's third port. Without it, `up` refuses to start.

## Not in this decision (later work)

- **The team Slack door** (`slack/src/team-run.ts`) still reads the default folder's files. `poc.sh` does not start it today. When it does, the door should take `ASF_INSTANCE` the way the personal door does (`doorPaths`).
- **A two-VM smoke test.** Two instances (`default` and `acme`) running `up` side by side on one machine, each with its own VM, have not been run. The tests drive the scripts with fakes only. This is a manual check for the owner's machine.

## What does not change

- An existing install: no file moves, no port changes, no service is renamed, and nothing needs to be rerun.
- Every security property of a single install holds per instance. Files stay 0600 in 0700 folders, listeners bind loopback only, and each instance has its own API tokens, App key, VM key and Postgres cluster.
