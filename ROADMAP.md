# Roadmap

This page shows where the project is going: what is in progress now, what is built and needs proof next, and what waits for a named need. Each item carries one status word and a link to its evidence.

```mermaid
flowchart LR
  L["Local mode<br/>works today"] --> C["Cloud sandbox proven<br/>built, not proven"]
  C --> K["Key route proven<br/>built, not proven"]
  K --> S["Seat route removed<br/>planned"]
```

The runtime path above is the spine of the roadmap. Today every agent step runs in local mode: a Lima VM on your Mac, with your Claude subscription login inside it. That login is the seat route. Two pieces of code replace it, and both are tested only on fakes. The cloud sandbox runs each step in a microVM behind a per-run proxy. The key route holds a metered API key at that proxy, never inside the sandbox. Once both pass on real accounts, the seat route ends.

## How to read this

| Status | Meaning |
|---|---|
| works today | In daily use on a real machine. |
| built, not proven | Code and tests exist; it has not run on a real account or host. |
| off by default | Built and merged; a merged settings change switches it on. |
| planned | Specified or researched; not built. |

The "Backed by" column links the finding or design doc that backs an item. A dash means no research covers it yet.

## Now

| Item | Status | Backed by | Evidence |
|---|---|---|---|
| **GitHub sign-in and roles.** People sign in with GitHub, and their role on a repo decides what they may do. Still open: counting any write-role approval toward a merge, and binding the console's decision token to one person. | off by default | [F-005](research/findings/F-005-everyone-builds.md) | [Role table](core/packages/api/src/roles.ts) |
| **Context pull request split.** The service's own notes go to a second pull request that the factory may merge alone, so one learned line no longer forces full review of the code. The first work packages have merged. | planned | [Context design](docs/context/README.md) | [Spec](docs/context/context-pr-split.md) |
| **Operate the factory from the console.** Decide, approve and request changes from the console, with GitHub as the source of truth. The plan is approved. | planned | [Console audit](docs/console-v2/audit-2026-12-10.md) | [Plan](docs/console-v2/operate-from-console-prd.md) |
| **New product with a design input.** A request carries a design, a saved HTML page, that the plan and build steps read. The service already stores it. | planned | [F-017](research/findings/F-017-starting-a-new-product.md) | [Design](docs/new-product/README.md) |
| **Open Factory Spec migration.** `.factory/` moves to the Open Factory Spec format. Both formats load today. Installs that use the key route, the Slack door, webhook alerts or the accept page's sign-in must stay on the old format. Dropping the old format is planned for the next release. | works today | [F-009](research/findings/F-009-factory-as-code.md) | [Release notes](docs/releases/r1-v0.9.0.md) |

## Next

Each item here is built and needs one proof on a real machine or account.

| Item | Status | Backed by | Evidence |
|---|---|---|---|
| **Cloud sandbox.** Each step runs in an E2B microVM, and one Envoy proxy per run is its only way out. It needs one real conformance run. | built, not proven | [F-011](research/findings/F-011-runtime.md), [F-015](research/findings/F-015-security-and-isolation.md) | [Runbook: sandbox and egress](core/README.md#8-sandbox-and-egress-v06) |
| **Key route, then the end of the seat route.** A real API key sits only at the proxy, which meters each call. | built, not proven | [F-025](research/findings/F-025-model-access.md) | [Runbook: key route](core/README.md#9-the-key-route-v07) |
| **Docker and Compose on a real host.** The image and compose file pin every base by digest; neither has run on a real host. | built, not proven | [F-011](research/findings/F-011-runtime.md) | [Runbook: the image](core/README.md#87-the-image-optional-spike-rt-1b) |
| **Credential injection.** The proxy would add a registered test credential, only on that credential's endpoints. The code holds it off until a hostile-sandbox test passes. | built, not proven | [F-013](research/findings/F-013-identity-and-access.md) | [Identity design](docs/identity/README.md) |
| **Budget enforcement.** Today the factory records spend and stops no run; your provider's spend limit is the hard stop. The enforcing code stays behind one constant. | built, not proven | [F-024](research/findings/F-024-cost-and-routing.md) | [Decision 59](docs/decisions/README.md) |
| **Team-reachable doors and a served factory.** The doors bind to this computer only, and the service refuses a team address at start. Next: serve the factory over HTTPS, with GitHub sign-in. | planned | [F-004](research/findings/F-004-one-server-thin-clients.md) | [Listen checks](core/packages/service/src/people/listener.ts) |

## Later

Each item here is researched or designed, and held until someone names a need for it.

| Item | Status | Backed by | Evidence |
|---|---|---|---|
| More harnesses: Codex, OpenCode, goose | planned | [F-019](research/findings/F-019-agents-and-runners.md) | [Execution design](docs/architecture/execution.md) |
| Kubernetes sandbox | planned | [F-011](research/findings/F-011-runtime.md) | [Decision 70](docs/decisions/README.md) |
| Microsoft Teams and wider chat | planned | [F-004](research/findings/F-004-one-server-thin-clients.md) | [Decision 70](docs/decisions/README.md) |
| GitLab and Bitbucket | planned | – | [Identity design](docs/identity/README.md) |
| Remote machines on the Machines screen | planned | – | [Machines spec](docs/console-v2/machines-spec.md) |
| OpenBao and SPIRE | planned | [F-013](research/findings/F-013-identity-and-access.md) | [Decision 70](docs/decisions/README.md) |
| Cloud model routes | planned | [F-025](research/findings/F-025-model-access.md) | [Decision 70](docs/decisions/README.md) |

## Not planned

| Item | Why |
|---|---|
| Configuration through the UI | Config stays code. The console shows a command or prompt to copy. ([plan](docs/console-v2/operate-from-console-prd.md)) |
| Agents approving or merging their own work | A person or a merged rule says yes. ([vision](docs/01-vision.md#9-what-we-will-not-do)) |
| The factory deploying apps | The factory merges and stops; your CI deploys. ([deploy guide](docs/getting-started/09-deploy.md)) |

## Open-source readiness

Three gaps stand between this repo and an open-source release. The owner decides each one.

| Gap | Status | Today |
|---|---|---|
| A licence | planned | No licence file; every package is `UNLICENSED`. |
| CI that outside contributors can run | planned | CI runs on a self-hosted runner on the owner's machine. |
| An API reference generated from the action catalogue | planned | The action schemas in the code are the only reference. |

## History

[The original rung ladder](docs/08-roadmap.md) records the build order this project followed. It is history: this page holds the current plan.

## Read next

- [Contributing](CONTRIBUTING.md): build, test and send a change.
- [Docs index](docs/README.md): every page, and the design records behind them.
