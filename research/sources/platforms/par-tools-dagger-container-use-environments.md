# container-use (dagger/container-use): containerized environments for coding agents — one container plus one git branch per agent, exposed as an MCP server

> **Source record**
> - **ID:** S-583
> - **Author / org:** Dagger (dagger.io)
> - **Type:** platform/repository (open-source CLI and MCP server; README, docs, agent rules)
> - **Date:** living repo; last commit in the clone 2026-08-12
> - **URL:** https://github.com/dagger/container-use (README, LICENSE, docs/environment-workflow.mdx, docs/cli-reference.mdx headings, docs/secrets.mdx headings, rules/agent.md); docs site https://container-use.com
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for README, environment-workflow and rules/agent.md; 🟡 CLI reference and secrets pages read only by section headings.
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (Apache-2.0 code; docs paraphrased)

## Summary
container-use is an Apache-2.0 MCP server and CLI from Dagger that gives each coding-agent session a fresh **environment**: an isolated container plus a dedicated git branch, with every command and file change recorded. It works with any MCP-capable agent (Claude Code, Cursor, Goose, VS Code) by adding `container-use stdio` as an MCP server. The human reviews with `container-use list / log / diff`, drops into a live container with `terminal`, pulls work locally with `checkout`, and accepts it with `merge` (keep agent commits) or `apply` (stage and write your own commit), or discards it with `delete`. The README badge says **experimental**; the last commit we saw is from August 2026. Isolation depends on the agent actually using the MCP tools: the project ships agent rules that tell the agent to use only environments "NO EXCEPTIONS".

## Detailed notes

### What an environment is
- Git branch (dedicated, tracks all changes) + container (isolated runtime with code and dependencies) + complete history (every command, file change and container state).
- Every agent session starts a brand-new environment from the current branch state; failures are discarded instantly.
- Claimed features: isolated environments, real-time visibility (command history and logs "of what agents actually did, not just what they claim"), direct intervention (drop into an agent's terminal), standard git workflow (`git checkout <branch>` to review), works with any agent/model/infra.

### The workflow
1. Agent creates a fresh environment. 2. Agent works in isolation. 3. Human observes. 4. Human decides.
- Quick assessment: `container-use list` (ID, title, created, updated), `log <env>`, `diff <env>`.
- Deep exploration: `terminal <env>` (live container), `checkout <env>` (bring changes into local IDE).
- Accept: `merge <env>` (preserves agent commit history) or `apply <env>` (stages changes for your own commit); then `delete`.
- Iterate: continue the chat, or start a new chat and say "work in the fancy-mallard environment" — the agent reuses the container state, prior work and dependencies.
- Start fresh: `delete` and re-prompt; you are back at your last known good branch.
- Other commands (headings only): `watch`, `config`, `version`, `stdio`, `completion`; environment IDs are generated adjective-animal names.

### Secrets
- Secrets used by the agent are resolved inside the container "without the AI model ever seeing the actual values" (environment-workflow note); a secrets page describes secret types and config commands (headings only read).

### Agent rules (rules/agent.md)
- Appended to CLAUDE.md or equivalent: always use only environments for all file, code and shell operations; do not install or use the git CLI through `environment_run_cmd` (the environment tools handle git; touching `.git` "will compromise the integrity of your environment"); always tell the user how to view the work with `container-use log <env_id>` and `container-use checkout <env_id>`.

### Setup
- `brew install dagger/tap/container-use` or install script; `claude mcp add container-use -- container-use stdio`; alias `cu`.

## Key quotes
1. "Each agent gets a fresh container in its own git branch - run multiple agents without conflicts, experiment safely, discard failures instantly." (README)
2. "See complete command history and logs of what agents actually did, not just what they claim." (README)
3. "ALWAYS use ONLY Environments for ANY and ALL file, code, or shell operations—NO EXCEPTIONS" (rules/agent.md)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief: "container-use (Dagger)" as a per-session isolation option | Apache-2.0 MCP server; container + branch per environment; marked experimental | ✅ confirmed; maturity is low (experimental badge, last commit Aug 2026) |

## Relevance to our framework
- **(a) Pattern:** *environment = branch + container + full command log*, reviewed with `list/log/diff` and accepted with `merge` or `apply`. The log of "what the agent actually did" is evidence, not a claim.
- **(b) Lightest adoption:** nothing to build. For lane C, a person can add container-use to their own agent if they want container isolation on their laptop; the factory's `session` PR only needs the branch. The factory's own runs already use a sandbox per run with the run log as evidence, which is the same idea server-side.
- **(c) Values:** fits *borrow proven parts* and *doors, not a harness* (it is an MCP server any agent can use). It **strains *safe by structure***: isolation holds only if the agent follows a prompt rule to use the MCP tools; a native shell tool bypasses it. So it is a convenience, never the factory's boundary.
