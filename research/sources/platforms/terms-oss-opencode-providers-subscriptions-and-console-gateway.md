# OpenCode: "Providers" docs (V1 and V2), "Console providers" and "Harnesses" (the Console gateway for Claude Code, Codex and others), OpenCode Go (+ GitHub changelogs "GitHub Copilot now supports OpenCode" and "Usage metrics API adds usage from tools like opencode")

> **Source record**
> - **ID:** S-474
> - **Author / org:** Anomaly / OpenCode (`anomalyco/opencode` repository docs); GitHub (changelog)
> - **Type:** platform/repository
> - **Date:** OpenCode docs as of the commit of 2026-11-29; GitHub changelogs 2026-01-16 and 2026-10-23
> - **URL:** https://github.com/anomalyco/opencode (files read: `services/site/src/docs/v1/content/providers.mdx`, `services/site/src/docs/content/providers.mdx`, `content/cli/providers.mdx`, `content/console/providers.mdx`, `content/console/harnesses/{index,claude-code,codex}.mdx`, `content/console/go.mdx`; published at https://opencode.ai/docs/) (+ https://github.blog/changelog/2026-01-16-github-copilot-now-supports-opencode/, https://github.blog/changelog/2026-10-23-usage-metrics-api-adds-usage-from-tools-like-opencode)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the V1 Anthropic, Copilot, OpenAI and GitLab Duo sections, the V2 Go, ChatGPT and Copilot sections, the CLI providers page, the Console providers page and the harness pages; 🟡 the long per-provider directory (75+ providers) was scanned by heading, `go.mdx` was read for pricing, limits and privacy only, and both GitHub changelogs were read through a summarising fetcher
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes plus short quotes (license: MIT, which would permit more)

## Summary
OpenCode is the reference case for subscription logins in an open-source harness. It supports 75+ providers through the AI SDK and models.dev catalog, plus local models. It **removed** its bundled Claude Pro/Max plugins in 1.3.0, and its docs now say Anthropic "explicitly prohibits this". It keeps provider-sanctioned subscription logins: ChatGPT Plus/Pro (OpenAI lists OpenCode as an open-source integration, S-473), GitHub Copilot (a formal partnership announced by GitHub on 2026-01-16), and GitLab Duo. Its commercial layer, the OpenCode Console, acts as a **model gateway**: workspaces connect their own provider keys, members never see them, and the same gateway serves other harnesses (Claude Code, Codex, Pi, OpenClaw) with the workspace's policies, MCP servers and skills. The current docs are the V2 tree (`content/`), with the older V1 tree kept alongside.

## Detailed notes
**Provider model**
- *V1 "Providers":* the AI SDK and models.dev catalog give 75+ providers.
  - Keys are added with `/connect`. `baseURL` can be overridden per provider for proxies, and `whitelist`/`blacklist` filter models.
  - The directory covers Bedrock (AWS credential chain, profiles, bearer token), Azure (including Entra ID through `az login`), Vertex, Cloudflare AI Gateway (Unified Billing), Eden AI (EU endpoint), OpenRouter, local Ollama, LM Studio and vLLM, and custom OpenAI-compatible gateways.
- *V2 "Providers":* the same catalog. ChatGPT sign-in is shown with "no cost" because usage counts against the plan.
  - A built-in plugin caps context below each model's real limit "so your plan usage is consumed at a similar rate as it would be in other OpenAI products". Users can turn it off.
- *CLI:* `opencode auth login <provider> --method key|...` supports API keys, OAuth (browser URL, device code, pasted code) and provider commands.
  - Several saved accounts per provider can be switched with `opencode auth switch anthropic work`.
  - Keys and OAuth tokens are stored in the server's SQLite database. `opencode service set env ANTHROPIC_API_KEY ...` sets server environment.

**Anthropic**
- API key from the Anthropic Console only.
- Info box: plugins exist that let you use Claude Pro/Max in OpenCode; Anthropic explicitly prohibits this; OpenCode stopped bundling them as of 1.3.0.
- The box says "Other companies support freedom of choice with developer tooling" and lists ChatGPT Plus, GitHub Copilot and GitLab Duo as zero-setup subscriptions.

**OpenAI:** the docs recommend ChatGPT Plus/Pro. `/connect` › OpenAI offers "ChatGPT Plus/Pro" (browser OAuth) or a manual API key. For ChatGPT OAuth, OpenCode forwards the compute-residency requirement advertised by the workspace credential.

**GitHub Copilot**
- Device OAuth, not a key. Some models need Pro+.
- GitHub Enterprise deployments are supported through a URL. The account needs Copilot Chat access, and an organisation must assign a seat.
- GitHub's changelog (2026-01-16) calls this a formal partnership. It covers Copilot Pro, Pro+, Business and Enterprise with "no additional AI license needed". The changelog says nothing on premium-request billing or admin controls.
- GitHub's 2026-10-23 changelog adds `totals_by_client` to Copilot usage metrics, because Copilot "is increasingly used as the model provider behind tools outside the IDE".
  - Named clients include opencode, claude_code, codex, zed and copilot_cli.
  - Clients are identified by the integration ID each request sends, a "best-effort grouping, not a verified identity".

**GitLab Duo (experimental):** works through the GitLab Duo Agent Platform and needs GitLab Premium or Ultimate.

**OpenCode's own model offers**
- *OpenCode Models / Zen:* a curated, pay-as-you-go list billed by OpenCode.
- *OpenCode Go:* a subscription for open coding models.
  - Prices: $10 a month; Go Plus $40; Go Teams $20 per member per month (two-member minimum).
  - Limits: a 5-hour window of 20% and a weekly window of 50% of the monthly allowance, plus optional Extra Usage from credits.
  - "Service accounts are not covered by Go Teams."
  - By default, workspace privacy settings block paid endpoints that train on request data, and allowed regions are Europe and the United States.

**Console as a model gateway**
- *Console providers:*
  - Owners connect provider accounts they already pay for. The Console stores the credential and serves each provider through its gateway, so members "use the models without ever seeing the provider key".
  - Admins choose which models are enabled, optionally including future models.
  - Per-model **Cost Tiers** can be overridden with negotiated prices so usage reports and budgets match the contract.
- *Harnesses:*
  - The Console gateway serves Claude Code (Anthropic Messages API, `ANTHROPIC_BASE_URL` plus `ANTHROPIC_AUTH_TOKEN`), Codex (Responses API, `model_providers.opencode`), Hermes, OpenClaw, Pi and Raycast.
  - It translates requests for models that don't speak that wire format. Usage is billed to the workspace.
  - `npx @opencode/console setup <harness>` also pushes the workspace's policies (checked before every tool call), MCP servers, skills and instructions.
  - `--keep-provider` keeps the harness's own sign-in, "such as a Claude or ChatGPT subscription", while still applying workspace policies.
  - Free-tier models return 403 outside OpenCode.

## Key quotes
- "There are plugins that allow you to use your Claude Pro/Max models with OpenCode. Anthropic explicitly prohibits this." (V1 Providers, Anthropic)
- "Usage counts against your plan, so these models show no cost." (V2 Providers, ChatGPT)
- "Console stores the credential and serves each provider through its gateway, so members use the models without ever seeing the provider key." (Console providers)
- "GitHub is officially supporting using your Copilot Pro, Pro+, Business, or Enterprise subscription with OpenCode." (GitHub changelog, 2026-01-16)
- "Treat `client` as a best-effort grouping, not a verified identity." (GitHub changelog, 2026-10-23)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-097: OpenCode has "GitHub Copilot and ChatGPT Plus/Pro sign-in" | Confirmed; Claude Pro/Max sign-in was removed in 1.3.0 and Anthropic is API key only | ✅ confirmed, with the Anthropic caveat added |
| Day-one runner: OpenCode on `tier/coding-mid` (agents) | OpenCode accepts any OpenAI- or Anthropic-compatible base URL and key, so a factory proxy can inject the key | ✅ compatible |
| Cost: per-model prices in the model map (`prices`) | OpenCode Console does the same with Cost Tiers overridden by contract price | ✅ same pattern in a shipping product |

## Relevance to our framework
- **Pattern 1, provider-sanctioned subscription channels:** ChatGPT, Copilot and GitLab Duo are allowed as subscription sign-ins in an open-source harness; Claude Pro/Max is not. The harness follows each provider's rule rather than one rule for all.
- **Pattern 2, gateway that hides keys:** the Console holds provider keys, enforces model allow-lists and contract prices, and serves several harnesses with the same policies. This is close to our egress-proxy design.
- **Lightest adoption:**
  - Keep our proxy as the gateway. OpenCode already reads `baseURL` and a token, so the `default` runner needs no OpenCode Console.
  - Add the provider-by-provider subscription rule as a table in the compliance sheet (Anthropic: API or cloud only; OpenAI: API key, or Enterprise access token; GitHub: Copilot org billing allowed).
- **Values:**
  - *Borrow proven parts* is served: the AI SDK and models.dev catalog, no own provider layer.
  - *Seams, not vendors* is served: `baseURL` override.
  - Strains *the client owns it* if the hosted Console were used, because its gateway sits outside the client. Our self-hosted proxy avoids that.
