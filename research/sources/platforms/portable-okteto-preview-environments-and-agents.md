# Okteto: ephemeral application environments on Kubernetes for developers, coding agents and pull requests (llms.txt brief), Preview Environments docs, and "Agentic Workflows" docs (Okteto agent skills and plugin)

> **Source record**
> - **ID:** S-275
> - **Author / org:** Okteto
> - **Type:** platform/repository: vendor brief and product documentation (folder: `platforms/`)
> - **Date:** living documents; current as retrieved
> - **URL:** https://www.okteto.com/llms.txt ; https://www.okteto.com/docs/previews/ ; https://www.okteto.com/docs/agentic/ ; https://github.com/okteto/okteto (CLI LICENSE)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 the llms.txt brief was read in full; the two docs pages were read through a summarising fetch; the CLI LICENSE header was read. Not read: the Okteto Manifest reference, Divert and Garbage Collector docs, the pricing page itself, the agent-skills repository
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (vendor content is copyrighted; the Okteto CLI is Apache-2.0)

## Summary
Okteto is a self-hosted platform that gives **every developer, coding agent and pull request its own application environment** (the whole multi-service app, with data and cloud dependencies) in a dedicated Kubernetes namespace, all built from one `okteto.yaml` manifest. Pull requests get **preview environments** with a live URL that redeploys on every push, runs `okteto test`, reports on the PR and is deleted on close. Idle environments **sleep** and unused ones are **garbage-collected**; **Divert** deploys only the services that changed and routes requests to them over a shared environment. For agents, Okteto deliberately **separates the agent sandbox from the application environment**: the agent is a light process that edits code and calls Okteto to build, deploy and test remotely, through skills published in the open Agent Skills format. Pricing is per seat, not per environment, agent or minute.

## Detailed notes

### What Okteto is (llms.txt)
- Runs **Self-Hosted on the customer's Kubernetes clusters**, air-gapped included. An "application environment" is the app running on Kubernetes with its services, data and cloud dependencies; developers, agents and test pipelines create one on demand from the same definition.
- Capabilities: one definition (Okteto Manifest) for every environment; a preview environment per PR (live URL, updates on push, deleted on merge); cost control (CPU/memory/storage quotas per environment; "Idle environments go to sleep, and unused ones are deleted, including cloud resources like buckets and databases"); scale ("hundreds of concurrent environments in one cluster"; deploy only services that change; infer resources from real usage; reuse builds); security (credentials managed centrally and injected only at deploy and test time, so nothing sensitive lives on laptops or in agent sandboxes).
- **Namespaces** are the unit of isolation: one per developer, PR or agent. **Divert** develops/tests only changed services against a shared environment by routing requests. **Garbage Collector** sleeps idle environments and deletes unused ones.
- **Coding agents:** agents (Claude Code, Codex, or your own) run on the cluster with scoped credentials and network policies, with a built-in orchestrator; "the agent sandbox is decoupled from the application environment"; teams with their own agent system ("bring your own software factory") install the Okteto skill so the environment layer stays independent of the agent launcher. "Verified before review": the agent tests against running services, then opens a PR with a preview.
- Comparisons stated by Okteto: mirrord runs changed code locally connected to a shared cluster; Signadot forks changed workloads on a shared baseline with sidecars or Istio; Qovery copies the infrastructure per environment and manages production too.
- Plans: Starter is free for up to 5 users and 500 environments per month (one-year license); Scale and Enterprise are per seat (Enterprise adds air-gapped installs, multi-cluster, floating licenses). "Okteto is priced per seat, never per environment, agent, or minute."
- The Okteto CLI is open source; it is "one component of the platform, not the platform itself" (`okteto up` dev container, `okteto deploy`, `okteto test`).

### Preview Environments (docs)
- CI/CD (GitHub Actions or GitLab CI/CD guides; Bitbucket and Azure DevOps listed as coming soon) creates a preview when a PR/MR opens or updates, using the manifest's `deploy` section (the same one used for development environments).
- The pipeline runs `okteto test` against the preview and reports on the PR; every new commit redeploys and retests. The environment stays up after tests for manual review.
- Destroyed when the GitHub PR closes, or when the GitLab branch is deleted. A Previews list shows repo, branch, PR, owner and status (active or sleeping); admins manage previews centrally.

### Agentic Workflows (docs)
- Claude Code plugin from the `okteto/okteto-agent-skills` marketplace; other agents install the same skills with `npx skills add` (Agent Skills format) or use `AGENTS.md`. Four skills: `okteto`, `okteto-onboarding`, `okteto-debugging`, `okteto-preview`.
- Agents may run `okteto deploy`, `okteto build`, `okteto test`, `okteto validate`, and `okteto exec` inside a developer's session; `okteto up` must never be run by an agent because it is interactive and hangs.
- Two modes: **collaborative** (developer runs `okteto up`; agent works inside via `okteto exec` with file sync and hot reload) and **autonomous** (agent deploys, tests and fixes until tests pass, then opens a PR). `okteto-preview` deploys a preview with `okteto preview deploy` and posts the URL back.
- Credentials: the plugin needs the CLI configured for the Okteto instance; the page does not describe token scoping or rotation.

## Key quotes
1. "Idle environments go to sleep, and unused ones are deleted, including cloud resources like buckets and databases." (llms.txt, Platform capabilities)
2. "the agent sandbox is decoupled from the application environment" (llms.txt, Coding agents on Kubernetes)
3. "Okteto is priced per seat, never per environment, agent, or minute." (llms.txt, Plans)
4. "`okteto up` is interactive and hangs if an agent runs it, so agents never run it." (Agentic Workflows docs)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-233: Devin boots full stacks from environment blueprints inside the agent's own VM | Okteto takes the opposite split: the agent's sandbox stays small and the app runs elsewhere (a namespace on the cluster), reached by CLI | ⚠️ alternative pattern |
| F-007: agents should verify against the running app before review | Okteto's flow is exactly that: test against running services, then open a PR with a live preview URL | ✅ consistent |

## Relevance to our framework
- **(a) Factory deployment per client size.** Okteto shows the enterprise end: self-hosted on the client's own cluster, air-gapped, per-seat licensing. For Line B clients that already run Kubernetes, integrating with their environment platform may beat bringing our own.
- **(b) Agent sandboxes.** The key idea: **split the agent sandbox from the app environment.** The agent's sandbox can then be small, fast to start and cheap to idle (no Docker-in-Docker, no privileged runtime), while the multi-service app runs in a namespace (or on a VM) that sleeps when idle and is garbage-collected. This sidesteps the DinD problem in S-270/S-273 for clusters.
- **(c) Booting and testing client apps.** Adopt the preview lifecycle as a factory gate: on every agent PR, deploy the app from its own manifest (Compose, Helm or a platform manifest), run the app's tests against it, post the URL on the PR, sleep when idle, delete on close. Agents should use only non-interactive commands (Okteto's `okteto up` rule generalises: never let an agent start an interactive dev session). Divert-style "deploy only what changed over a shared baseline" is the scaling answer for large apps.
- **(d) Thin and vendor-neutral.** Okteto is commercial (free Starter tier; CLI Apache-2.0). We should not depend on it, but our app-environment step should be an interface (`deploy`, `test`, `url`, `destroy`) with adapters: Docker Compose on a VM for small clients, a Kubernetes namespace per PR for clusters, and Okteto (or similar) where the client already has it. Its agent integration via an Agent Skills pack is the same packaging we plan to use.
