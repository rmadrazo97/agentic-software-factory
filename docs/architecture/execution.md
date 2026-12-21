# How the factory runs agents

> Design record. For the system as built, see [docs/architecture.md](../architecture.md).

Design phase: nothing is built; *(spike)* marks what is unproven. Diagrams: [11](diagrams/11-run-execution.html), [12](diagrams/12-three-ways-to-run.html), [13](diagrams/13-laptop-install.html).

## How a run executes
The factory does not contain an agent. It starts a vendor's harness, pinned by digest, headless, inside a disposable sandbox ([agents](../agents/README.md), [runtime](../runtime/README.md)).

1. A worker claims an accepted item; the service starts the run's proxy with the client's model key.
2. `create` makes the sandbox; `putFiles` puts in the service's checkout, the brief, skills and the harness config.
3. `exec` starts the harness. Model calls leave only through the proxy, which adds the key and counts spend. The sandbox holds no key and no forge credential ([identity](../identity/README.md)).
4. `getFiles` takes out commits, diff and evidence. The service publishes the run's branch and pull request.
5. While CI runs, `destroy` removes the sandbox and proxy; a resume is a new sandbox on the branch. After green checks a fresh sandbox writes the review brief and the service merges by tier.

## The commands per harness
The Runner names `harness: {type, version}` and a model tier ([factory-as-code](../factory-as-code/README.md)). Day one is OpenCode. Flags below are from the vendors' docs [S-492, S-493]; the exact set per harness is spike 3 in [agents](../agents/README.md).

| Harness | Headless command | Factory MCP server |
|---|---|---|
| Claude Code | `claude -p "<prompt>"` with `--append-system-prompt-file`, `--max-turns` | `--mcp-config <file>` with `--strict-mcp-config` |
| Codex | `codex exec "<task>"` with `--ephemeral`, `--json`, `--sandbox workspace-write` | `-c key=value` override; the key path *(spike)* |
| OpenCode | `opencode run "<prompt>"` | The project config the service writes |
| goose | `goose run -t "<text>"` with `--system`, `--max-turns` | `--with-streamable-http-extension <url>` |

Pointing each harness at the proxy with no real key in the sandbox is a *(spike)*.

## Three ways to run
1. **Factory lanes, per-token API.** Autonomous and sandboxed, on the client's own Anthropic API key (default), OpenRouter or a cloud. Any host, a laptop too. The client pays per token; the proxy caps it.
2. **`factory start <item> --agent claude`** (or `codex`, `gemini`, `copilot`, `opencode`, `goose`). Opens your own logged-in CLI, interactive, in the item's worktree; the brief arrives over MCP. No `-p`; API-key variables are cleared, so your plan pays ([model-access](../model-access/README.md)).
3. **Personal mode, the owner's PoC only (decision 47).** Unattended lanes on the owner's own Claude Code plan: own machine, own repos, the owner the only requester, the unmodified logged-in `claude -p`. Never for client work. It loses the proxy cost cap (plan limits, one run at a time and a daily cap replace it), and the login sits beside agent commands: a dedicated VM or OS user holding nothing else bounds the loss until the containment spikes pass.

## Can the factory run on my laptop with my Claude Code subscription?
**What works today, within the terms we read:**
- `factory start` with your own Claude Code: ordinary use of your own CLI [S-478].
- The factory on a laptop with Compose and an API key: lanes on commercial terms. A microVM needs Linux with KVM; on a Mac, E2B Embed only inside a Linux VM *(spike)*; `sbx` is optional, pending Docker's written terms. Without KVM a run fails closed. Always-on lanes want a Linux host with KVM ([runtime](../runtime/README.md)).
- Your own `claude -p` scripts or `setup-token` CI on your own repos: documented for the person [S-479]; the factory never uses a `setup-token`.

**What needs Anthropic's written answer:** unattended factory lanes on a subscription. Our sources read them as not allowed on Pro/Max and unclear at best on Team or Enterprise [S-478]; a factory we deliver is not clearly "own scripts" [S-479]. The stake is the whole Claude account. The owner accepts that risk for the PoC only.

**What you can do next:**
1. Use `factory start` for interactive work now.
2. Send Anthropic the written question in the [decision log](../decisions/README.md) (K4a). A "no" ends the PoC route.
3. Create a Console organisation with a spend limit, so lanes can move to an API key with one pull request.
4. Run spike 1 in [runtime](../runtime/README.md) on your own machine: does E2B Embed run there, locked to the proxy?
