# Model Access v1 — Review A (correctness, terms, thinness)

Checked against S-471 to S-495. "Looser" means the draft allows more than the record.

## Blockers
1. **Personal mode's status is looser than three records.** Row 2 says "Allowed with conditions" [S-478, S-471]. S-478(c) on unattended `claude -p` lanes: "not allowed on Pro/Max/Ultra credentials", Team/Enterprise "unclear at best". S-479: lanes on subscription tokens "inside a product we deliver: Not allowed". S-471: plans "never `subscription`" for lanes. Row 3's "Unclear" softens "does not allow… rate limits for their products" (S-478). "Never the Agent SDK" does not hold either: `claude -p` "runs via the SDK" (S-492) and Anthropic groups the two (S-471). **Fix:** label rows 2 and 3 "our reading, against S-478(c) and S-479"; the service refuses `seat` until the sheet row records Anthropic's written answer (4a).
2. **Personal mode fails value 5 and cost invariants 1 to 3, but is marked Pass.** The machine condition is a statement; the login sits beside agent commands (spike open); `-p` runs the repo's `.claude/settings.json` hooks in an untrusted folder, and `--strict-mcp-config` covers MCP only (S-492); spend never reaches the proxy log. **Fix:** mark Fail; add a Values-exceptions row with an end condition; add the cost line to "one line elsewhere"; add hooks to the spike.

## Major
3. **Key clearing is looser and incomplete.** S-494 says clear "unless the person set them on purpose"; S-478 forbids restricting "the user's own API key"; the table allows "own keys". Missing: cloud flags, `ANTHROPIC_AUTH_TOKEN` and `apiKeyHelper` also outrank the login (S-479), and `ANTHROPIC_BASE_URL` alone sends the claude.ai login through a gateway (S-489). **Fix:** launch warns and prints the `/status` account (S-494); personal mode refuses to start if any is set.
4. **"Key limit… counting BYOK spend" is a switch, off by default** (S-488: `include_byok_in_limit`, "Include BYOK spend"). Off, the provider cap is zero. **Fix:** name both as onboarding checks.
5. **The guardrail does less than claimed.** "Turns training, logging and response caching off [S-486]": guardrails hold budget, allowlists, ZDR, regions (S-488). Response caching turns on by request header or preset (S-487). Logging is an account setting. "Fallbacks off" is a request field. `@preset/` is missing from the pin. **Fix:** guardrail: one provider, mapped models, `data_collection` deny. Proxy strips `X-OpenRouter-Cache`. Slugs: no `~`, `@preset/`, `openrouter/*`. Logging: checklist line.
6. **OpenRouter contradicts its named use.** The table pins one provider on one Anthropic key; the text sells "one endpoint across model vendors". As specified it adds nothing over the default (S-488). **Fix:** "one exclusive BYOK key, provider and sheet row per vendor".
7. **`goose` Claude path is deprecated** (S-476); its replacement `claude-agent-acp` is the SDK adapter the draft forbids (S-490, S-491). Same for "ACP later". **Fix:** goose: Claude by API key only; ACP excludes Claude subscriptions.

## Minor
- Fee: $25,000 is the pay-as-you-go allowance ("plan-dependent"); the 5% comes from credits bought at 5.5%, 8% on Business, which federation needs (S-488).
- "Shared by Zed, Conductor and Linear": S-495 "neither page addresses accounts". Say "same pattern as".
- "Codex Enterprise service account": pay-as-you-go workspaces only (S-481).
- `gemini`: Google names Zed and JetBrains over ACP only (S-493); `agy` launch is "unclear" (S-484): say "not launched".
- `opencode mcp add` writes project config; add `--global` (S-493).
- "Passthrough at a gateway: Ours" is also Anthropic's (S-478).
- "Route" is cost's "provider and plan".
- OpenRouter costs omit termination "without notice" and the $100 liability floor (S-485).

## Values
| # | Result |
|---|---|
| 1 | Fail until issue 6 names OpenRouter's use |
| 2, 4, 7, 8, 9 | Pass |
| 3 | Pass (owner decision recorded) |
| 5 | **Fail** for personal mode (issue 2) |
| 6 | Pass; `seat` is a human-merged edit |

## Cuts (prose 1,803 → about 1,250)
- Summary: drop "What does not work" and "New surface" (repeated below): −80.
- Service vs skill: one line: −30.
- Routes bullets into table cells: −90.
- Structural refusal, Limits, People's seats: drop repeats; spikes to Open: −125.
- Launch: steps 1 to 3 repeat the Summary; injection is the table: −110.
- Personal mode: Codex paragraph to one Open line; "What it loses" into Values row 5: −85.
- Open: −30.
- Tables: cut "The two modes"; drop the 12 v0 rows from Decisions; keep only "ours/unclear" prohibit rows (the rest is sheet kit); move the injection column to kit; drop Defaults rows equal across sizes.
