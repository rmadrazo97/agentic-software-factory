# Draft decision 85: local mode runs the harness on the `sandbox` host (2026-12-04)

For the owner's approval. Amends decision 80 (local mode); cloud installs are unchanged. The
decisions table in `docs/decisions/README.md` ends at 82 on this branch; this draft takes 85 as asked.

| # | Decision | Why | What local mode already sets aside |
|---|---|---|---|
| 85 | **In local mode (`deploy.mode: local`) only, the seat route runs the harness on the `sandbox` host: the step's own folder in the Lima VM, with Claude's built-in tools** (`STEP_TOOLS`: Read, Grep, Glob, Edit, Write and Bash, by step kind, plus `mcp__factory__get_step_input`), as the v0.5 PoC VM did. The task still arrives over MCP (`get_step_input`), through the runner `exec`'s ssh forward of `ports.mcp`. Local mode wires no `seat-box` host and no seat tools (`sh`, `read`, `write`, `edit`), so the MCP door does not list them. Cloud installs keep `SEAT_ROUTE` on the seat box (candidate A). | On the first real local install (2026-12-04), every build and onboard step ended `publish.unchanged` and the run ended `failed (harness)`. The seat-box argv gives Claude no built-in tools (`--tools ""`), so files and the shell come only from the four MCP tools. Each tool call is a runner `exec` in the same VM step folder as the harness, and the VM runner refuses any binary outside the harness folder (`pin_binary`, exit 5) after it has run `kill_all` on the step folder. So every tool call answered `refused: unavailable`. A loopback capture confirmed it: `get_step_input` worked and every `sh` or `read` call was unavailable. | Local mode already shares one VM between the `claude` login and the agent's commands (`LOCAL_MODE_PROTECTIONS_OFF`: `microvm`, `egress-proxy`, `login-separation`; shown at start, in `status`, `/healthz` and the digest). The seat-box split therefore adds no protection there. What stays the same as v0.5: the MCP config file with the run token is in the step's harness folder (0600), which the agent's Bash can read in the same VM. The token is scoped to the step and dies with it. Nothing new leaves the VM: egress was already open. |

## What changes in code

- `service/src/wiring.ts`: `LOCAL_SEAT_ROUTE` (route `seat`, `harnessHost: 'sandbox'`). `modelRoutesFor` picks it when `deploy.mode` is `local`. `localModeParts` wires `harnessHosts: { sandbox: vmSandboxHost(vm) }` and no `seatTools`.
- `sandbox-poc/src/local.ts`: `vmSandboxHost` (name `sandbox`, `holdsLogin: true`) replaces `vmSeatHost`. The open-local proxy accepts the MCP door rule (it starts nothing for it) and still refuses a malformed rule.
- `service/src/local-mode.ts`: `localEgressPlan` requires the `sandbox` host and refuses `seat-box`. It keeps the MCP door rule the step asks for (port and `/mcp`) on the plan and refuses a malformed one. It still refuses a model rule and any app credential.
- `service/src/run/executor.ts`: the harness digest check (inv-66) runs for key routes only. It already never ran on the seat route in cloud installs (the seat box). Invariant 4's version check still runs on every host.

## Not verified here

- A real Lima VM run (the owner's install) has not been done after this change.
- If two local steps run at once, each harness `exec` carries `-R <ports.mcp>` with `ExitOnForwardFailure`, so the second forward would fail. This was already true before this change.
