# How local agent launchers use a person's own login: Conductor docs (FAQ "How does Conductor authenticate…", "Harnesses" reference, Cloud FAQ), Nimbalyst "AI Provider Setup" and "Claude Code and Codex subscriptions" (+ Crystal's deprecation notice), and Claude Squad README

> **Source record**
> - **ID:** S-494
> - **Author / org:** Conductor (conductor.build); Nimbalyst (formerly Crystal, stravu); Claude Squad (smtg-ai)
> - **Type:** platform/repository (product docs + open-source READMEs)
> - **Date:** living docs, undated; Crystal deprecated February 2026 (per its README); read 2026-11-30
> - **URL:** https://www.conductor.build/llms-full.txt (FAQ, /docs/reference/harnesses, /docs/reference/harnesses/claude-code, /docs/reference/harnesses/codex, Cloud FAQ) ; https://nimbalyst.com/docs/setup-nimbalyst/ai-provider-setup-and-notifications.md , https://nimbalyst.com/claude-code-codex-subscriptions/ ; https://github.com/stravu/crystal (README) ; https://github.com/smtg-ai/claude-squad (README, LICENSE.md)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the Conductor sections named above, the Nimbalyst provider-setup page, the Crystal README and the Claude Squad README; 🟡 the Nimbalyst subscriptions page was read only through a summarising fetcher
> - **Cited in:** —
> - **Agenda:** Q14, Q10
> - **Content policy:** notes only (copyrighted docs; Claude Squad is AGPL-3.0, only paraphrase used)

## Summary
Three generations of "launch the person's own agent" tools show the same rule: **run the vendor's CLI on the user's machine with the login already there, and don't bill or resell usage.** Conductor (Mac app) bundles Claude Code and Codex binaries and uses the login already saved on the machine (Pro/Max or API key), says it does not bill or resell model usage, and warns that a stray `ANTHROPIC_API_KEY` silently switches Claude Code from subscription to API billing. It also injects its own system prompts. Conductor Cloud goes further than the others: subscriptions can be used in **cloud** workspaces too. Nimbalyst (Crystal's successor) works with the agents a user already pays for, says it neither resells nor meters tokens, and does not import API keys from the environment; Copilot runs through its ACP server on the user's Copilot CLI login, Cursor via `cursor-agent login`, but **Gemini runs through the language server bundled with Google's Antigravity desktop app**, a route Google's terms appear to forbid (S-484). Claude Squad, the lightest, is a tmux + git-worktree TUI that simply runs a configured shell command (`claude` by default, `codex`, `gemini`, `aider`) per task.

## Detailed notes

**Conductor**
- *Authentication FAQ:* by default Conductor uses the auth tokens already saved on the machine: the API key if Claude Code is logged in with one, the Claude Pro or Max login if that is what is saved. Users can switch to API-key mode in Settings > Agents and set the key in Settings > Environment. Cursor sessions use a Cursor API key; OpenCode uses its provider credentials.
- *Harnesses reference:* the harness is the agent runtime that writes code and Conductor the workspace layer around it. Conductor is free; harness usage is billed through the provider account or API key; it does not bill or resell model usage.
  - Claude Code: subscription, CLI auth, or `ANTHROPIC_API_KEY`; environment variables can route it to compatible providers. Warning: if `ANTHROPIC_API_KEY` is set in Conductor or the launching shell, Claude Code may use it instead of subscription usage and incur API charges; `/status` shows the active account.
  - Codex: Codex sign-in, subscription or `CODEX_API_KEY`; Vercel AI Gateway via `AI_GATEWAY_API_KEY`.
- *Bundled binaries:* Conductor ships its own Claude Code and Codex installs (or uses a configured system binary) and tells users not to update or modify them.
- *Permissions:* agents run with the user's account permissions, without sandboxing; Conductor suggests a separate machine or VM for extra safety.
- *System prompts:* Conductor injects prompts explaining the workspace and responds to UI actions (e.g. "Create PR") with prompts that are visible and customisable per repository.
- *Cloud:* as locally, users may bring their own subscriptions, API keys or both to cloud workspaces; onboarding requires a subscription or API key for at least one supported agent. Cloud workspaces are Linux sandboxes (see S-091).
- *Revenue:* currently none; plans to charge for collaboration features.

**Nimbalyst (formerly Crystal)**
- Crystal README: "Crystal Is Now Nimbalyst", deprecated February 2026; still usable but no active updates.
- Supported agents: Claude Agent, OpenAI Codex, Claude Code CLI (opt-in), and alpha OpenCode, GitHub Copilot, Grok Build, Cursor Agent, "Gemini through Antigravity".
- Codex uses the signed-in Codex or ChatGPT subscription by default, with an API-key override.
- Claude Agent (Nimbalyst's integrated Claude agent): the user signs in with a Claude subscription or adds an Anthropic API key explicitly; keys are not imported from environment variables; Claude Enterprise SSO supported. The raw Claude Code CLI provider is opt-in, for users who want the native CLI terminal experience.
- OpenCode: install its CLI and authenticate providers in OpenCode's own settings.
- GitHub Copilot: via Copilot's ACP server mode, using the existing Copilot CLI login; log in with `copilot` then `/login`.
- Cursor Agent: runs headlessly after `cursor-agent login`.
- Gemini: uses the language server bundled with Google's Antigravity desktop app; install Antigravity and sign in once; Antigravity need not stay open.
- Subscriptions page (summarised): Nimbalyst is a workspace layer; Anthropic and OpenAI authenticate, meter and enforce limits; it does not resell or meter Claude Code or Codex tokens; provider eligibility and sign-in rules may change and users should check provider docs. The page does not say how credentials are handled internally.

**Claude Squad**
- Terminal app managing multiple Claude Code, Codex, Gemini, Aider and other local agents, each in its own **tmux** session and **git worktree**; review diffs, commit and push from the TUI. Prerequisites: tmux and `gh`.
- `-p/--program` sets the command to run (e.g. `codex`, `gemini`, `aider --model ...`); profiles in `~/.claude-squad/config.json` map names to launch commands; default program `claude`.
- `N` creates a session with a prompt; `-y/--autoyes` (experimental) auto-accepts prompts for Claude Code and Aider.
- For Codex, the README says to set `OPENAI_API_KEY`. Licence AGPL-3.0.

## Key quotes
- "By default, Conductor uses the auth tokens already saved on your machine." (Conductor FAQ)
- "Conductor does not bill or resell model usage." (Conductor, Harnesses)
- "If `ANTHROPIC_API_KEY` is set in Conductor or in the shell environment that launches Conductor, Claude Code may use that API key instead of Claude subscription usage." (Conductor, Claude Code harness)
- "Gemini uses the language server bundled with Google's Antigravity desktop app." (Nimbalyst, AI Provider Setup)
- "Nimbalyst does not resell or meter Claude Code or Codex tokens." (Nimbalyst subscriptions page, via summarising fetcher)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-091: Conductor runs Claude Code, Codex, Cursor, OpenCode in isolated workspaces | Confirmed; adds that it bundles Claude Code and Codex binaries, uses saved logins, injects system prompts, and does not bill usage | ✅ confirmed, extended |
| S-471/S-478: an end user may sign in to the unmodified Claude Code binary with their own subscription, including on a hosting platform, if the platform does not pay for, resell or intermediate usage | Conductor runs an unmodified bundled binary on the saved login and does not bill; Conductor Cloud uses subscriptions in hosted sandboxes, which matches the "hosting platform" allowance only if the user's own login completes there | ✅ consistent locally; hosted case depends on how the login reaches the sandbox (not documented) |
| S-484: Google bars third-party software from accessing Antigravity/Gemini services with the user's OAuth | Nimbalyst's Gemini route uses Antigravity's bundled language server rather than launching a Google CLI | ⚠️ appears to conflict with Google's terms; not confirmed by Google |
| S-086: vibe-kanban switches between 10+ agents | Same launcher pattern; not re-read | — |

## Relevance to our framework
- **(a) Pattern:** the accepted shape of a launcher is **local, unmodified binary, the person's saved login, no billing**. Each tool adds a workspace (worktree), a prompt and its own system prompt or MCP tools. The failure modes are also visible: an environment API key silently changing who pays (Conductor), routes that go behind a vendor's CLI (Nimbalyst's Gemini), and moving subscriptions into hosted sandboxes (Conductor Cloud), which is where Anthropic's rules get conditional.
- **(b) Lightest adoption:** we do not build a launcher app. The `factory start <item>` verb is Claude Squad-sized: create or reuse the item's worktree, then exec the person's configured command from a profile table (the same idea as Claude Squad's `profiles`). Kit rules from these sources: launch only vendor CLIs or their own ACP modes, never a vendor's internal language server; clear `ANTHROPIC_API_KEY`/`OPENAI_API_KEY`/`CODEX_API_KEY` from the child environment unless the person set them on purpose; print which account the agent reports (`/status`) in the session's first line of evidence. People who already use Conductor, Nimbalyst, Zed or vibe-kanban keep them and just add the factory MCP server.
- **(c) Values:** serves *doors, not a harness* (any launcher works) and *borrow proven parts* (worktrees, tmux, vendor CLIs). *The client owns it* and model-access's rule are kept: the seat pays for `session` work; lanes never run on these logins. *Safe by structure* is strained by every launcher here (no sandbox, user's full permissions), which is acceptable only because a `session` is a person's own interactive work and still meets the server-side gates at PR and merge.
