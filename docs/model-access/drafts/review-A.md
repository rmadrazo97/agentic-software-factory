# Model Access v0 — Review A (correctness, provider terms)

## Issues

1. **Major. "OpenAI and GitHub do permit an app to hold a user's plan token" is too permissive.** S-482: plan usage is for Plus and Pro, in open-source, locally run or "selected private apps"; paid or remotely hosted apps must apply; Business/Enterprise is unclear. **Fix:** "GitHub permits it; OpenAI only by approval for a hosted app (preview)".

2. **Major. Linked billing contradicts its own exception.** The exception is "a client cannot hold an account", but linking needs the client's own directly billed Console organisation and an Admin or Billing approval (S-472, S-480). Unstated: linked customers share our rate limits and tier; beta terms apply. **Fix:** restate the case as "client has a Console organisation but we run the service".

3. **Major. "What providers prohibit" mixes provider rules with ours.**
   - "A Claude seat for a bot identity": S-480 says "not allowed / at best unclear", none documented. Lanes on Team/Enterprise OAuth are "unclear at best" (S-478); the routing ban names Free/Pro/Max/Ultra only.
   - "Copied `auth.json`": OpenAI documents it for a person's own private CI, with conditions (S-481).
   - "Key-hopping past limits [S-466, S-477]": OpenAI only (§3.3 h, i). S-477 is an open-source project.
   - Sheet "Never" for OpenAI ("personal token for lanes") and GitHub ("one person's token"): the sources say risk-flagged and "allowed but discouraged" (S-481, S-483).
   **Fix:** add a column: provider rule / unclear / ours.

4. **Major. Consumer plans against compliance.** Compliance says "Commercial terms only, never a consumer seat". Mode 2 and the Solo column allow the founder's Max plan (Consumer Terms, S-478). **Fix:** state that the rule covers lanes only, or require Team seats for client code.

5. **Major. Mode 3 "fits" names a connector that `setup-token` cannot use.** S-479: a setup-token "cannot fetch claude.ai connectors; locally configured MCP servers work". **Fix:** connector for scheduled tasks; local MCP config for CI.

6. **Minor. The summary presents mode 3 as settled** ("legitimate maximum") while S-479 says its mechanisms "do not override" S-478's product rules, and Owner 2 is open. **Fix:** mark the summary line "ours, pending Anthropic".

7. **Minor. Overstated numbers and scope.**
   - "$500 ceiling at both providers": Anthropic may start in an Evaluation tier below Start (S-465); OpenAI is Free $100 until a $5 purchase (S-467).
   - "Enterprise… every token billed at API rates": usage-based Enterprise only; seat-based Enterprise has included limits (S-480).
   - Model allow-list: OpenAI projects only; S-465 shows none for workspaces.
   - Region: Anthropic workspace geo is `us` only; inference geo is `global` or `us` (S-465).
   - "Restricted third-party service [S-469]": that is OpenAI-on-Bedrock §2.3 only.
   - Copilot and Codex "same one-person rule": GitHub permits machine accounts that several people direct (S-483).
   - Google "consumer login from any other tool": the Gemini CLI clause covers licensed Code Assist too (S-484).

8. **Minor. Partial-read list omits S-468, S-470 and S-467;**

## Values

| # | Test | Result |
|---|---|---|
| 1 | Surface counted | Pass |
| 2 | Own tool, every door | Pass |
| 3 | Vendor by configuration | Pass |
| 4 | Borrowed parts | Pass |
| 5 | Holds if fooled | Pass; prefixes unverified |
| 6 | Finishes alone | Pass |
| 7 | Non-engineer | Pass |
| 8 | Evidence from a run | Pass |
| 9 | Client owns | Fail under linked billing until issue 2 is fixed |
