# Security model

This page says what the factory trusts, what it does not, and which protections are off today. The rules agents must follow live in [the security rules](../context/security.md).

**The threat:** the agent, and everything it reads (request text, repo files, web pages, packages), is untrusted.

![Trust zones: the host holds the service and every secret; the sandbox holds the agent with no GitHub credential; only the service reaches GitHub](assets/trust-zones.svg)

## Trust zones

- **Host.** The service, Postgres and every secret: the GitHub App key and the door tokens. Trusted.
- **Sandbox.** The worktree and the agent. Destroyed after each step. It holds no GitHub credential. Untrusted.
- **GitHub.** The service pushes only `factory/**` branches, through a GitHub App, and merges only after a person approves the head commit.

## Standing rules

- The service publishes. The agent never commits, pushes or opens a pull request.
- Publish treats the worktree as hostile. It refuses forbidden paths (`.factory`, `.github`, `CODEOWNERS`, `.claude`, `.mcp.json`, `.gitmodules`, `.git`), hidden text, likely secrets, oversized changes and a moved head.
- When the service cannot read a fact, the run stays where it is. Nothing passes by default.
- By default a person says yes twice: accept the plan, then approve the head commit.
- A change to `.factory/**`, `.github/**` or `CODEOWNERS` is always merged by a person.
- The doors bind loopback only. The service refuses to start with a network listen address.
- Secrets live in 0600 files on the host, never in a repo.
- The run log is append-only: the database refuses updates and deletes.

## Local mode and cloud mode

| Protection | Local mode (works today) | Cloud mode (built, not proven) |
|---|---|---|
| Isolation | one Lima VM per slot, shared by its runs | one E2B microVM per step |
| Egress | open; the VM blocks the host and private ranges | Envoy proxy per run, allowed hosts only |
| Claude login | in the same VM as the agent's commands | outside the microVM, or an API key held at the proxy |
| GitHub credential in the sandbox | none | none |
| Repos | the owner's own account only | not limited to the owner's account |

Local mode turns off three protections: the microVM, the egress proxy and login separation. A prompt-injected agent could read the Claude login or send data out. The service accepts that risk only for the owner's own repos. Local mode refuses to start unless `deploy.clientWork` is `false` and no organisation is set. It refuses any repo outside the owner's account, and open egress for an app that lists credentials.

```mermaid
flowchart LR
    subgraph Host["Host"]
        K["GitHub App key<br/>door tokens<br/>(0600 files)"] --> S[Service]
        S --> P[(Postgres)]
    end
    subgraph VM["Lima VM, local mode"]
        A["Agent<br/>gets a run token"]
        L["Claude login"]
    end
    S -->|"run token, one step"| A
    L -.-|"same VM"| A
    S -->|"push, open PR, merge"| G[GitHub]
    A x-.-x|"no credential"| G
```

## Not enforced yet

- **Budget:** the factory records spend and stops no run; your model provider's spend limit is the hard stop. Enforcement is built, not proven, and one constant holds it off.
- **Credential injection:** the proxy adds no app secret to a run. Injection is built, not proven; the code refuses it until a hostile-sandbox test passes. Until then an app that lists a credential cannot run.
- **GitHub roles:** off by default. When on, a person's GitHub role decides what they may request and decide. Either way, only the configured owner's approval merges a pull request.

## Remote access

Only the console can sit behind a Cloudflare tunnel, and by default everyone there is view only: decisions, run control and sync answer "only possible on this computer". The API and the MCP door refuse any `Origin` header and any non-loopback host, so a tunnel cannot reach them.

The owner, and nobody else, can be allowed to decide and control runs at the console's remote address. That is off unless the console's own `remote.yaml` has a `decisions` block, and it needs a console version with [asf-gui #126](https://github.com/rmadrazo97/asf-gui/pull/126) and [#129](https://github.com/rmadrazo97/asf-gui/pull/129). It takes two locks together: the owner's Cloudflare Access email, checked on every request, and the owner's GitHub sign-in made at that address. Reviews, sync and an item's visuals stay on this computer. [The security rules](../context/security.md) list the risks that remain, a stolen signed-in phone first.

## Reporting a problem

Do not open a public issue for a vulnerability. GitHub private vulnerability reporting (Security tab, "Report a vulnerability") is planned, not yet on. Until then, open an issue that asks for a private channel and holds no details.

## Read next

- [The security rules](../context/security.md): what must keep holding, and what is still open.
- [The console's security notes](https://github.com/rmadrazo97/asf-gui/blob/main/docs/security.md): sign-in, decisions on this computer and at the remote address, cookies and tokens.
- [The security design record](security/README.md): the full threat analysis.
