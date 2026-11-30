# Model Access v1 — Review C (real world and safety)

## Blockers

**1. Personal mode: the login sits where the fooled agent runs.** Value 5 fails.
Evidence: the only wall is a *(spike)*. `claude -p` without `--bare` runs the project's `.claude/settings.json` hooks in a never-trusted folder (S-492). A `setup-token` is an environment variable every subprocess inherits, valid one year (S-479).
Scenario: an injected run commits a hook or `env.ANTHROPIC_BASE_URL`; the next run sends the founder's bearer to an attacker.
Fix: stored login only, no `setup-token`. Settings load from user scope and the protected branch, never the run's worktree. `seat` stays unbuilt until the credential-store spike passes: a build gate, not an Open line.

**2. Personal mode contradicts its own source, and the founder's whole Claude account is the stake.**
Evidence: S-479's table: "24/7 factory lanes on subscription tokens inside a product we deliver: **Not allowed** (S-478)". Night-long lanes are not "ordinary, individual usage"; enforcement comes without notice, on the account the founder also works in.
Fix: build only after the written answer (4a). If built: one concurrent run and a runs-per-day cap counted by the service; the sheet states extra usage is off (overage at a plan limit is uncapped money).

**3. `factory start` puts untrusted text in the system prompt of an agent holding the person's full local rights.**
Evidence: the table injects by `--append-system-prompt-file`; the deep-link bullet says the brief comes through MCP. Briefs carry customer text; the session runs outside the sandbox, beside SSH keys and cloud logins.
Fix: the system-prompt file is fixed kit text; the brief arrives only as an MCP tool result. The launcher never passes a permission-skipping flag.

## Major

4. **"Own machine" is a statement.** A VPS "laptop install" is the refused server. Fix: `seat` runs only when the service listens on loopback with no inbound door.
5. **Adding a teammate strands the founder.** Check 1 fails at runtime, every lane stops, and a new Console organisation starts below Start tier. Fix: onboarding creates the organisation and a dormant key route on day one; the pull request adding a second level fails unless it changes the route.
6. **Env denylist too short.** Billing also moves through `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, cloud flags, `apiKeyHelper`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` (S-479, S-489). Fix: a per-agent clear list in the launch table; print the active account at start.
7. **Worktree config** (`.claude/`, `.mcp.json`, `.codex/`, `opencode.json`) may be agent-written. Fix: `--strict-mcp-config` on the `claude` row; one-time `mcp add` at user scope only.
8. **The OpenRouter pin lives in a console, not git.** Any Admin loosens it silently; "include BYOK spend" is off by default at two layers (S-488). Fix: the proxy binds `openrouter.ai` to the messages path and fails closed when the response's provider or model differs from the map.
9. **BYOK failures.** The exclusive key returns 404 on upstream trouble and the key limit 403: both queue, no retry. A zero credit balance queues as `budget` *(verify)*. Hard cap = the Anthropic workspace limit behind the BYOK key (the real invoice); OpenRouter's second.
10. **Contradiction.** Startup default is "OpenRouter for a second model vendor", yet the guardrail allows one provider and BYOK is Anthropic-only. A second vendor needs its own BYOK key and sheet row.

## Minor

11. Deep links render only from the factory's own door; lookalikes in issue comments are phishing.

## Defaults per size

| | Solo | Startup | SMB |
|---|---|---|---|
| Personal mode | Unbuilt until 4a and the spike; then opt-in, loopback, dormant key | Refused | Refused |
| OpenRouter | Off | Only with a named second vendor and its BYOK key | Same |
| `factory start` | On; fixed system prompt, brief as data | Same | Same, plus managed settings forcing the login organisation |
