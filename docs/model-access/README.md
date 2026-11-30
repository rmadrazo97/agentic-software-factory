# Model Access

> Final design, 2026-11-30, from drafts [v0](drafts/v0.md) and [v1](drafts/v1.md) and five reviews in `drafts/`. Closes "Model provider terms" (Q14) and four owner requests. Research: S-464 to S-495. Fits ADR-0002, ADR-0003, [identity](../identity/README.md), [cost](../cost/README.md), [security](../security/README.md) and [compliance](../compliance/README.md). "Ours" marks our rule, not a provider's.

## Summary
- **Lanes run on a metered, per-token credential the client owns**, held only at the run proxy (identity 2, 3). Two routes are built in: **Anthropic's API**, the default, and **OpenRouter**, selectable per factory at onboarding (for Claude through the client's own Anthropic key, or a second vendor). Cloud routes are built when a client asks.
- **People use their own subscription in their own agent.** `factory start <item> --agent claude` opens the person's logged-in agent on their own machine, with the factory's MCP door. Their seat pays. The factory never sees the login.
- **Personal mode is designed, off, and not built.** A solo founder's lanes on their own Claude Code subscription, on their own machine: our sources read this as **not allowed or unclear** [S-478, S-479, S-471], so it waits on two gates.

Spec delta: none. New surface: one invariant, one adapter rule, a second host on the adapter, one CLI verb, one reserved route value (`seat`), kit rows.

## Service vs skill
Service: injects the credential. CLI: launches a person's agent. Skills: nothing. People: choose the route (cost's "provider and plan") by pull request to the model map. Kit: sheet rows, launch table.

## Routes
| | Anthropic API (default) | OpenRouter (built in; chosen per factory at onboarding) | Cloud (on request) |
|---|---|---|---|
| Named use | Every lane | A second model vendor behind one endpoint. With Anthropic alone it adds nothing over the default [S-488] | The client's cloud contract |
| Account | Client-owned Console organisation, separate from the live product | Client-held organisation; the client is Admin [S-485] | Client's cloud account |
| Upstream | Anthropic | Per vendor: the client's own key by BYOK, set to "never use any other provider or key" [S-488], with its own sheet row | The cloud's |
| Pin | Concrete model ID | Concrete slug: the proxy refuses `~`, `@preset/` and `openrouter/*`. Workspace default guardrail: provider and model allowlists only [S-488] | Concrete ID |
| Credential | Workspace-scoped key [S-465] | Workspace-owned key with an expiry; federation on Business only [S-488] | Cloud identity |
| Hard cap | Workspace spend limit | The vendor account's own limit behind the BYOK key (the real invoice). Second: OpenRouter key limit and workspace budget | Per adapter |
| Fee | None | None up to a plan-dependent allowance ($25,000 of list-price inference a month on pay-as-you-go), then 5% from credits bought at 5.5%, or 8% on Business [S-488] | None |

OpenRouter rules:
- **One adapter.** OpenRouter serves Anthropic's message format [S-489]; for other vendors' models *(spike)*.
- **Two switches are off by default:** "Include BYOK spend" on the workspace budget and `include_byok_in_limit` on the key [S-488]. Off, OpenRouter's cap counts nothing. Onboarding checks both.
- **Beyond the guardrail.** Training and logging are account settings: checklist lines. Fallbacks and response caching are request-side [S-486, S-487]: the proxy strips `X-OpenRouter-Cache` and any `provider` object.
- **Drift.** The pin lives in a console, not in git; any Admin can loosen it. So the proxy binds `openrouter.ai` to the messages path and fails closed when the response's provider or model differs from the model map *(spike)*.
- **Errors.** 403 (a limit) queues as `budget`; so does a zero credit balance *(unverified)*. 404 (the exclusive key's upstream is down, or the model is gone) queues. No retry elsewhere (security 6).
- **No subscription passthrough** [S-489, S-478]. The proxy strips inbound auth and injects its own key (identity, step 5).
- **Cost:** a second contract that can end without notice, a $100 liability floor, a US processor, the client's vendor keys stored there [S-485, S-488].

## Structural refusal
The proxy builds the model credential itself, in two forms only: the route's API-key header, or a federated token. No adapter sends a subscription bearer or reads a login file. We hold no person's plan token, even where a provider allows it [S-482, S-483] (ours).

## Whose account, and limits
- **The client owns every account on the route** (value 9). An account cannot be assigned later [S-464]. We do not resell, link billing or mark up; our fees are never indexed to token spend (ours).
- **Separate from the live product.** Suspension, tier and cap are per organisation [S-464, S-465]. Onboarding asks: "Does anything live call this organisation?" If yes, the factory gets its own.
- **Tier.** A new organisation may start below the $500 Start tier [S-465]. Onboarding sets `monthlyBudgetUsd` at or below the recorded tier.
- **One number.** Hard caps across routes sum to `monthlyBudgetUsd`.
- **Plan API credits** may top up the lane organisation *(unverified)* [S-480].

## People's seats
One seat per named person [S-478, S-480]; the sheet lists each plan. Lanes stay on commercial terms. A person's `setup-token` automation in their own CI [S-479] is one sheet row: "permitted by the provider for the person; not supported by us". The token never goes in app-repo or organisation secrets; the leaver checklist revokes it.

## Launch with your own agent
**`factory start <item> --agent claude|codex|gemini|copilot|opencode|goose`** is a local launcher, not a service action or manifest field. It starts the person's unmodified, logged-in CLI, interactively, in the item's worktree. The work lands as a `session` pull request.

Rules (ours):
- **The brief is data.** The launcher passes the factory's MCP server URL (the agent runs its own OAuth) and a system-prompt file of **fixed kit text**. The brief carries customer text, so it arrives only as an MCP tool result: never in the system prompt, the first prompt or a URL.
- **No widened rights:** no permission-skipping flag, `-p`, `exec` or hosted sandbox [S-471].
- **Worktree config is untrusted:** `claude` runs with `--strict-mcp-config` [S-492]; a one-time `mcp add` is user scope only [S-493].
- **No token touched, no silent billing move.** The launcher reads no login file and sets no key. It clears from the child's environment `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, the Claude cloud-provider flags, `OPENAI_API_KEY`, `CODEX_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` [S-479, S-489, S-494]. It prints them and points to `/status`, since an `apiKeyHelper` setting also outranks the login. `--keep-key` leaves them: a person may use their own key on purpose [S-494].
- **Deep links** (`claude-cli://`, `codex://` [S-495]) are inert and render only on the factory's own doors.

| `--agent` | Allowed | Not allowed |
|---|---|---|
| `claude` | The person's own plan login in Claude Code [S-478] | Agent SDK or ACP adapter on a subscription; anyone else holding the login |
| `codex` | ChatGPT login in the Codex CLI [S-481] | One person's token for shared work |
| `gemini` (flagged) | Code Assist licence or a paid key [S-484] | Third-party software on Gemini CLI's OAuth; `agy` is not launched [S-484, S-493] |
| `copilot` | The person's Copilot seat [S-483] | Shared logins |
| `opencode` | ChatGPT, Copilot, own keys [S-474] | Claude plan login: removed [S-474] |
| `goose` | ChatGPT, Copilot, own keys; **Claude by API key only** | Claude plan login: its CLI provider is deprecated and the replacement is the SDK adapter [S-476, S-490] |

Flags are in the dated kit launch table. That a local launch is "ordinary use" is our reading; Zed, Conductor and Linear use the same pattern [S-491, S-494, S-495]. ACP comes on a named need, never for a Claude subscription.

## Personal mode (off, not built)
**What the sources say.** Unattended `claude -p` lanes are "not allowed on Pro/Max/Ultra credentials" and "unclear at best" on Team or Enterprise [S-478(c)]. Lanes on subscription tokens inside a product we deliver are "not allowed" [S-479]; plans are never for lanes [S-471]. `claude -p` runs through the SDK [S-492], so "the CLI, not the SDK" is no defence. A person's own scripts on their own login are allowed [S-479]; a factory we deliver is not clearly that. The stake is the founder's whole Claude account.

**Two gates.** The service refuses route `seat` until both are on the sheet:
1. **Anthropic confirms in writing** (counsel question 4a in the [decision log](../decisions/README.md)).
2. **A spike proves**, for `claude -p` and the SDK path: sandboxed agent commands cannot read the stored login, and hooks or settings from the run's worktree cannot run. Today `-p` runs a project's hooks in a never-trusted folder, and `--bare`, which skips them, cannot use a subscription [S-492].

**What it loses.** Model traffic skips the proxy. So cost invariants 1 to 3 do not hold (no proxy cost cap, no spend on the run row), the model host has no endpoint binding, and a login sits where agent commands run.

**Bounds if ever enabled** (opt-in, solo only):
- One person holds a level and is the item's requester. The service listens on loopback with no inbound door.
- Stored login only, never a `setup-token`. Settings from user scope and the protected branch only. No start if a variable on the clear list is set.
- One concurrent run and a daily run cap, counted by the service. Extra usage off, stated on the sheet.
- **A dormant key route from day one**: onboarding creates the Console organisation anyway. A pull request adding a second level-holder fails unless it changes the route.
- A Values-exceptions row (value 5; cost 1 to 3) with an end condition. None exists now: nothing is built.

## Ours and unclear
Provider prohibitions are sheet kit. Beyond them:

| Rule | Whose | Source |
|---|---|---|
| Lanes on Team or Enterprise OAuth; a seat for a bot | Unclear at best; we refuse | S-478, S-480 |
| One person's Codex or Copilot token for shared lanes | Provider discourages; we refuse | S-481, S-483 |
| Subscription passthrough at a gateway | Anthropic's and ours | S-478, S-489 |
| Account pools that rotate on a limit | OpenAI's and ours | S-466 |

**When terms change.** Each row pins terms version and date. No lane depends on a flagged row. When a route loses its basis, a person removes it and runs queue (security 6).

## Invariants
Pointers: identity 2, 3; security 6; cost 1 to 3 (dedicated key, `session` uncounted).

**New (1):** For model calls the service injects only an API-key or federated credential and holds no subscription login. No lane runs on a subscription; route `seat` is refused.

## Defaults per size
| | Solo | Startup | SMB |
|---|---|---|---|
| Route | Anthropic API | The same | The same; cloud on request |
| OpenRouter | Available; chosen at onboarding, with its own BYOK key per vendor | The same | The same |
| Lane organisation | New, factory-only | Separate if the product is live | Separate |
| Credential | Scoped key | Key, or federation | Federation |
| Seats | Team (2), or Max listed as consumer | Team | Enterprise or Copilot; managed settings force the login organisation |
| Personal mode | Not built; then opt-in | Refused | Refused |

`factory start` is on at every size.

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted | Pass: counted in the Summary. Named uses: Q14; the owner's requests; OpenRouter for a second vendor |
| 2 | Own tool, every door | Pass: `start` adds no service action; every door shows the same line |
| 3 | Vendor by configuration | Pass: route and agent are a map value and a table row. Two routes built by owner decision (seams vs thin) |
| 4 | Borrowed parts | Pass: provider workspaces, limits, vendor CLIs, git worktrees |
| 5 | Holds if fooled | Pass as built: the proxy injects two forms only, checks the answering provider, and the launcher passes the brief as data. **Personal mode: fail.** It is not built; enabling it needs the exception row |
| 6 | Finishes alone | Pass: lanes need no seat; at a limit they queue; routes change by human-merged edit |
| 7 | Non-engineer | Pass: `request` runs on the lane credential. `start` is not the non-engineer path |
| 8 | Evidence | Pass: seat work meets the same gates and `maxOpenPRs` |
| 9 | Client owns | Pass: every account, key, bill and sheet row is the client's |

## Decisions from review
Earlier rows (two modes, separate organisation, no linked billing, limits sum) stand; see [v1](drafts/v1.md).

| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| Per-token routes | Owner | Anthropic API default; OpenRouter built in; cloud on request | Same adapter, second host |
| Personal mode status | Owner, A, C | Kept as an option; off, not built, behind two gates | Sources say not allowed or unclear; the founder's account is the stake |
| Personal mode and value 5 | A, C | Marked fail; exception row required to enable | The login sits beside agent commands; spend skips the proxy |
| Bounds if enabled | C | Loopback, stored login only, one run, daily cap, dormant key route | "Own machine" was a statement; a teammate would strand the founder |
| Brief in the system prompt | C | Fixed kit text; brief only as an MCP result | Customer text, full local rights |
| Environment keys | A, C | Fuller clear list, printed; `--keep-key` | Billing moves silently; a person may use their own key |
| OpenRouter BYOK cap | A, C | Two switches are onboarding checks; the vendor's limit is the hard cap | Off by default |
| OpenRouter pin and errors | A, C | Proxy binds path, checks the answering provider, queues on 403 and 404 | The pin is in a console, not git |
| Guardrail claims | A | Allowlists only; the rest are account settings and proxy rules | Draft claimed more than S-486 to S-488 |
| OpenRouter's use; second vendor | A, C, owner | Built in and selectable at onboarding (owner's request, 2026-11-30); one exclusive BYOK key and sheet row per vendor; the model and host pin still holds per lane | The owner wants it supported; reviewers' one-provider concern is met by the per-lane pin |
| `goose`, ACP | A | Claude by API key only; ACP never for a Claude subscription | Deprecated path; SDK adapter |
| Passthrough | Owner | Refused | Anthropic's rule too |

## Open
- **Owner:** none new (decision log: owner question 1, counsel 4a).
- **Unverified:** whether a separate organisation contains a suspension; OpenRouter's DPA Schedule 3 [S-486].
- **Spikes:** gate 2; a subscription token sent as a key is rejected, per route; OpenRouter's response names the provider.
- **Elsewhere, one line each when OpenRouter is first used:** compliance (vendor list), cost (invoice check), identity (model host).
