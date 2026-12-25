# Roadmap

This page shows where the project is going: what is in progress now, what is built and needs proof next, and what waits for a named need. Each item carries one status word and a link to its evidence.

```mermaid
flowchart LR
  L["Local mode<br/>works today"] --> C["Cloud sandbox proven<br/>built, not proven"]
  C --> K["Key route proven<br/>built, not proven"]
  K --> S["Seat route removed<br/>planned"]
```

The seat route is your Claude subscription login, inside the Lima VM that runs every step today. The key route holds a metered API key at the run proxy, never inside the sandbox.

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
| **GitHub sign-in and roles.** A person's GitHub role on a repo decides what they may do. | off by default | [F-005](research/findings/F-005-everyone-builds.md) | [Role table](core/packages/api/src/roles.ts) |
| **Context pull request split.** The service's own notes go to a second pull request that the factory may merge alone. | planned | [Context design](docs/context/README.md) | [Spec](docs/context/context-pr-split.md) |
| **Decisions and run control from the console.** On this computer, after GitHub sign-in. The owner can also switch it on for the console's remote address. | works today | [Console audit](docs/console-v2/audit-2026-12-10.md) | [Console README](https://github.com/rmadrazo97/asf-gui#sign-in-to-decide) |
| **Approve and request changes from the console.** Each one becomes a GitHub review, so GitHub stays the source of truth. | planned | [Console audit](docs/console-v2/audit-2026-12-10.md) | [Plan](docs/console-v2/operate-from-console-prd.md) |
| **New product with a design input.** A request carries a design, a saved HTML page, that the plan and build steps read. | planned | [F-017](research/findings/F-017-starting-a-new-product.md) | [Design](docs/new-product/README.md) |
| **Open Factory Spec format.** `.factory/` loads in the Open Factory Spec format or the old one. | works today | [F-009](research/findings/F-009-factory-as-code.md) | [Release notes](docs/releases/r1-v0.9.0.md) |
| **Drop the old format.** Until then, installs on the key route, the Slack door, webhook alerts or the accept page's sign-in stay on it. | planned | [F-009](research/findings/F-009-factory-as-code.md) | [Release notes](docs/releases/r1-v0.9.0.md) |

## Next

Each item here is built and needs one proof on a real machine or account.

| Item | Status | Backed by | Evidence |
|---|---|---|---|
| **Cloud sandbox.** Each step runs in an E2B microVM, and one Envoy proxy per run is its only way out. It needs one run of the contract tests on a real account. | built, not proven | [F-011](research/findings/F-011-runtime.md), [F-015](research/findings/F-015-security-and-isolation.md) | [Runbook: sandbox and egress](core/README.md#8-sandbox-and-egress-v06) |
| **Key route, then the end of the seat route.** A real API key sits only at the proxy, which meters each call. | built, not proven | [F-025](research/findings/F-025-model-access.md) | [Runbook: key route](core/README.md#9-the-key-route-v07) |
| **Docker and Compose on a real host.** The image and compose file pin every base by digest; neither has run on a real host. | built, not proven | [F-011](research/findings/F-011-runtime.md) | [Runbook: the image](core/README.md#87-the-image-optional-spike-rt-1b) |
| **Credential injection.** The proxy would add a registered test credential, only on that credential's endpoints. The code holds it off until a hostile-sandbox test passes. | built, not proven | [F-013](research/findings/F-013-identity-and-access.md) | [Identity design](docs/identity/README.md) |
| **Budget enforcement.** Today the factory records spend and stops no run; your provider's spend limit is the hard stop. The enforcing code stays behind one constant. | built, not proven | [F-024](research/findings/F-024-cost-and-routing.md) | [Record-only budgets](docs/decisions/README.md#round-11-owner-answers-on-the-build-2026-12-01) |
| **Team-reachable doors and a served factory.** The doors bind to this computer only, and the service refuses a team address at start. Next: serve the factory over HTTPS, with GitHub sign-in. | planned | [F-004](research/findings/F-004-one-server-thin-clients.md) | [Listen checks](core/packages/service/src/people/listener.ts) |

## Later

Each item here is researched or designed, and held until someone names a need for it.

| Item | Status | Backed by | Evidence |
|---|---|---|---|
| More harnesses (the agent program a step runs): Codex, OpenCode, goose | planned | [F-019](research/findings/F-019-agents-and-runners.md) | [Execution design](docs/architecture/execution.md) |
| Kubernetes sandbox | planned | [F-011](research/findings/F-011-runtime.md) | [The hold decision](docs/decisions/README.md#round-11-owner-answers-on-the-build-2026-12-01) |
| Microsoft Teams and wider chat | planned | [F-004](research/findings/F-004-one-server-thin-clients.md) | [The hold decision](docs/decisions/README.md#round-11-owner-answers-on-the-build-2026-12-01) |
| GitLab and Bitbucket | planned | – | [Identity design](docs/identity/README.md) |
| Remote machines on the Machines screen | planned | – | [Machines spec](docs/console-v2/machines-spec.md) |
| OpenBao and SPIRE | planned | [F-013](research/findings/F-013-identity-and-access.md) | [The hold decision](docs/decisions/README.md#round-11-owner-answers-on-the-build-2026-12-01) |
| Cloud model routes | planned | [F-025](research/findings/F-025-model-access.md) | [The hold decision](docs/decisions/README.md#round-11-owner-answers-on-the-build-2026-12-01) |

## Not planned

| Item | Why |
|---|---|
| Configuration through the UI | Config stays code. The console shows a command or prompt to copy. ([plan](docs/console-v2/operate-from-console-prd.md)) |
| Agents approving or merging their own work | A person or a merged rule says yes. ([vision](docs/01-vision.md#9-what-we-will-not-do)) |
| The factory deploying apps | The factory merges and stops; your CI deploys. ([deploy guide](docs/getting-started/09-deploy.md)) |

## Open-source readiness

Three gaps stand between this repo and an open-source release. The maintainer decides each one.

| Gap | Status | Today |
|---|---|---|
| A licence | planned | No licence file; every package is `UNLICENSED`. |
| CI that outside contributors can run | planned | CI runs on a self-hosted runner on the maintainer's machine. |
| An API reference generated from the action catalogue | planned | The action schemas in the code are the only reference. |

## History

[The original build order](docs/08-roadmap.md) records the build order this project followed. It is history: this page holds the current plan.

## Read next

- [Contributing](CONTRIBUTING.md): build, test and send a change.
- [Docs index](docs/README.md): every page, and the design records behind them.
