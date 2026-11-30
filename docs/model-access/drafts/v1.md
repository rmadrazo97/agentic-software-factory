# Model Access

> Final design, revised 2026-11-30 for three owner requests: OpenRouter as a built-in route, launch with your own agent, and personal mode. Drafts and reviews are in `drafts/` ([v1](drafts/v1.md) is this text). Closes "Model provider terms" (Q14). Research: S-464 to S-495. Fits ADR-0002, ADR-0003, [identity](../identity/README.md), [cost](../cost/README.md), [security](../security/README.md) and [compliance](../compliance/README.md). "Ours" marks a rule that is ours, not a provider's.

## Summary
The factory reaches models in two ways.

- **Lanes run on a metered, per-token credential the client owns.** Two routes are built in: **Anthropic's API** (the default) and **OpenRouter**. Cloud routes (Bedrock, Google, Azure) are built when a client asks. The credential sits only at the run proxy.
- **People use their own subscription in their own agent.** `factory start <item> --agent claude` opens the person's logged-in Claude Code, Codex, Gemini CLI, Copilot CLI, OpenCode or goose on their own machine, with the item's brief and the factory's MCP door. Their seat does the model work. The factory never sees their login.
- **Personal mode (opt-in, solo only).** When the whole factory runs on one person's own machine and serves only that person's items, lanes may run on that person's own Claude Code subscription. Status: our reading, flagged, to confirm with Anthropic.

**What does not work, and we do not design around it:** a team's lanes cannot run on subscriptions. A seat is one named person, and a third party may not hold or route a subscription login [S-478, S-480].

Spec delta: none. New surface: **two invariants**, one adapter rule, a second route on the same adapter, one model-map route value (`seat`), **one CLI verb**, kit rows.

## Service vs skill
**The service** injects only API-key or federated credentials for model calls. **The CLI** launches a person's agent locally and touches no token. **Skills** decide nothing here. **People** choose route and account by pull request to the model map and the sheet. Sheet rows and the launch table are **kit**.

## The two modes
| | Lane credential | Person's seat |
|---|---|---|
| Lanes | Every run the service starts | `session` |
| Credential | Scoped key or federated token for a route below; or a provider's organisation-billed non-human identity (GitHub App with Copilot Requests; Codex Enterprise service account [S-483, S-481]) | The person's login, in their own agent |
| Where | At the proxy only (identity 2, 3) | On the person's machine; never in the factory |
| Pays | The client's provider account | The seat |
| Bounded by | Cost's caps; the route's spend limit | The provider's seat limits; the same gates and `maxOpenPRs` |

At a limit the run queues (security 6).

## Routes
The route is a model-map value (cost), changed by a human-merged edit.

| | Anthropic API (default) | OpenRouter (built in) | Cloud (on request) |
|---|---|---|---|
| Account | Client-owned Console organisation, separate from the live product | Client-held OpenRouter organisation; the client is its Admin [S-485] | Client's cloud account |
| Scope | One workspace per factory [S-465] | One workspace per factory [S-488] | Per adapter |
| Upstream | Anthropic | The client's own Anthropic key by BYOK, created for OpenRouter only and set to "never use any other provider or key" [S-488] | Bedrock, Google, Foundry |
| Pinning | Concrete model ID | Concrete slug (no alias, list or router); the workspace default guardrail allows one provider and the mapped models, fallbacks off [S-487] | Concrete ID |
| Credential at the proxy | Workspace-scoped key | Workspace-owned key with an expiry; federation on Business [S-488] | Cloud identity |
| Provider cap | Workspace spend limit = `monthlyBudgetUsd` | Key limit, monthly, counting BYOK spend; workspace budget likewise [S-488] | Per adapter |
| Sheet rows | Anthropic | Two: OpenRouter (terms, DPA) and Anthropic as pinned upstream, with its retention [S-485, S-486] | The cloud's |
| Fee | None | None up to $25,000 of list-price inference a month, then 5% [S-488] | None |

- **One adapter.** OpenRouter serves Anthropic's message format [S-489]: the second route is a host, a header form and model IDs.
- **Why BYOK.** Calls run in the client's own Anthropic organisation: its contract, retention and tier (value 9).
- **Why the guardrail.** OpenRouter switches upstream host by default, which changes terms and retention [S-487]. A request cannot loosen a workspace guardrail. It also turns training, logging and response caching off [S-486]. At an upstream outage runs queue.
- **No "bring your own subscription".** OpenRouter can forward a person's Claude or ChatGPT login [S-489]. The proxy strips every inbound auth header and injects its own key (identity, step 5), so no login passes through a lane.
- **What OpenRouter costs:** a second contract and suspension authority, a US processor, and the client's Anthropic key stored there [S-485, S-488]. What it buys: one endpoint across model vendors.

## Structural refusal
An attestation fails value 5, so the rule sits in the adapter. For a model host the proxy builds the credential itself, in two forms only: the route's **API-key header**, or a **token it obtained by federation**. No adapter sends a subscription bearer or reads a vendor login file. A subscription token registered as a key is sent as a key, and the provider rejects it *(spike, per route; where header forms match, the binding to host and path (identity, step 5) is the wall)*.

We hold no person's plan token for any provider, even where one allows it [S-483, S-482] (ours). Personal mode (below) does not change the proxy: there, model traffic never reaches it.

## Whose account
- **The client owns every account on the route** (value 9): contract, key, bill, retention, tier. An account cannot be assigned later [S-464]. Our holding the OpenRouter organisation would look like the resale its terms forbid [S-485].
- **Separate from the live product.** Suspension, tier and spend cap are per organisation [S-464, S-465]. Onboarding asks: "Does anything live call this organisation?" If yes, the factory gets its own; a workspace beside the product is not enough.
- **No linked billing** [S-472] **and no re-billing.** We do not resell, proxy or mark up model access, and our fees are never indexed to token spend (ours) [S-464, S-466].

## Limits and caps
- **Tier at onboarding.** A new Anthropic organisation may start below the Start tier ($500 a month) [S-465]. Onboarding records the tier, sets `monthlyBudgetUsd` at or below it, and asks for the increase in week one. At a provider cap runs queue as `budget` (cost).
- **Mixed routes.** One credential per route. Provider limits **sum** to `monthlyBudgetUsd`, so cost's hard stop stays one number.
- **OpenRouter counts BYOK spend at its own list price** and keeps routing after a price change [S-488]. Cost's `prices` rows and month-end invoice check cover it.
- **Plan API credits** [S-480] may top up the lane organisation; they are not a seat running lanes.

## People's seats
- Each person signs in to the vendor's tool with their own plan, one seat per named person [S-478, S-480].
- Outside personal mode, lanes are always on commercial terms. The factory cannot check a seat it never sees, so the sheet lists each seat's plan.
- **Personal automation** (`setup-token` in a person's own CI) [S-479] is one sheet row: "permitted by the provider for the person; not supported by us". The token never goes in app-repo or organisation secrets.

## Launch with your own agent
One CLI verb: **`factory start <item> --agent claude|codex|gemini|copilot|opencode|goose`**. It is a local launcher, not a service action and not a manifest field.

1. It fetches the item's approved brief through the API, as the signed-in person.
2. It starts the person's **unmodified, logged-in CLI** in the item's git worktree, interactively, and injects two things for that session: the factory's remote MCP server (URL only; the agent runs its own OAuth, no token in a file) and the brief.
3. The work lands as a normal `session` pull request through the same gates.

Rules (ours):
- **Never touch a token.** The launcher reads no vendor login file and sets no model key. It **clears** `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and `CODEX_API_KEY` from the child environment: a stray key silently moves billing from the seat to the API [S-494].
- **The CLI, not an SDK.** Anthropic's allowance names the unmodified Claude Code binary; an Agent SDK wrapper on a subscription is a grey zone [S-478, S-491].
- **Local and interactive only.** No `-p` or `exec`, no hosted sandbox: a subscription in a container we run is contested [S-471]. A launched session is a person's work, never a lane.
- **Injection per session:** native CLI flags, or a one-time `mcp add`. ACP's `session/new` (working directory plus MCP servers; login stays with the agent [S-490]) is the designed generic path, built on a named need.
- **Deep links.** The work item shows the copy-paste `factory start` line and, where supported, `claude-cli://open?…` or `codex://new?…` [S-495]. A link is **inert**: the prompt is filled, not sent, and only points to the item; the brief comes through MCP, never in a URL.

| `--agent` | Session injection | Allowed | Not allowed |
|---|---|---|---|
| `claude` | `--mcp-config`, `--append-system-prompt-file`, first prompt [S-492] | The person's own Pro, Max, Team or Enterprise login in Claude Code [S-478] | Agent SDK on a subscription; anyone else holding or routing the login |
| `codex` | `-c mcp_servers.factory.url=…` *(spike: key path)*, prompt [S-492] | ChatGPT login in the Codex CLI [S-481] | One person's token for shared work |
| `gemini` | `gemini mcp add` once; `-i` [S-493] | Code Assist Standard or Enterprise licence, or a paid key; consumer plans use `agy` [S-484] | Third-party software using Gemini CLI's OAuth or the services behind it; Google's own guidance (ACP clients) is the only exception [S-484, S-493] |
| `copilot` | `--additional-mcp-config`, `-i` [S-493] | The person's Copilot seat [S-483] | Shared logins |
| `opencode` | `opencode mcp add` once [S-493] | ChatGPT Plus or Pro, Copilot, own keys [S-474] | Claude Pro or Max login: removed, Anthropic prohibits it [S-474] |
| `goose` | `--with-streamable-http-extension` [S-493] | ChatGPT, Copilot, own keys; Claude only through the local `claude` CLI [S-476] | Claude subscription OAuth direct |

Each row has a date and a terms note. That a local launch is "ordinary use" is our reading, shared by Zed, Conductor and Linear [S-491, S-494, S-495]. The `gemini` row is flagged.

## Personal mode: lanes on your own Claude subscription
Opt-in, off by default: the model-map route `seat`. No manifest field.

**Conditions.** The service checks the first two and refuses the run otherwise. The third is the person's statement on the sheet.
1. Exactly one person holds a level in the factory.
2. That person is the item's requester and accountable human. Items raised by anyone else wait for a key route.
3. The whole factory runs on that person's own machine (the laptop install). Never a team, a server or Line A.

**How it runs.** The runner is the person's unmodified, logged-in `claude` CLI, headless (`claude -p --strict-mcp-config` [S-492]), never the Agent SDK. The CLI uses its own stored login, or a `setup-token` the person set themselves. The factory never reads, stores or forwards either, and clears `ANTHROPIC_API_KEY`, which `-p` would otherwise use [S-479]. Limits are the plan's own; at a limit runs queue, with no switch to a key.

**What it loses.** Model traffic goes from the CLI straight to Anthropic, not through our proxy. So there is no proxy cost cap (`monthlyBudgetUsd` does not count these runs), no endpoint binding on the model host, and a login sits on the machine where agent-run commands execute. **Substitutes:** the plan's limits, the run's caps in turns and time, `maxOpenPRs`, and the sandbox, which still confines the agent's commands and other egress and must keep the CLI's credential store out of their reach *(spike)*. Gates are unchanged.

| Point | Status | Source |
|---|---|---|
| A person's own `claude -p` scripts on their own repos, on their login or own `setup-token` | **Allowed**: documented for "CI pipelines and scripts" | S-479 |
| The same, started by a factory on that person's machine that holds no token | **Allowed with conditions** (our reading): unmodified CLI, own work, nobody in between | S-478, S-471 |
| A product relying on it; sustained unattended volume | **Unclear**: products are told to use API keys; plan limits "assume ordinary, individual usage" | S-478 |
| Pro, Max, Ultra | Consumer terms; automation only where explicitly permitted. The sheet names the plan | S-480 |
| A team, other people's items, a server, a container holding the token, the Agent SDK | **Not allowed or contested**; refused | S-478, S-480, S-471 |

The row is **flagged**: confirm in writing with Anthropic (decision-log counsel question 4a) before anyone depends on it. If the basis goes, the person adds a key.

**Codex.** The same pattern may fit `codex exec` on a saved ChatGPT login [S-492]. OpenAI documents it for a person's own local scripts, yet calls API keys the right way for automation [S-481, S-482]. Not built; reopen on a named need.

## What providers prohibit, and what is ours
| Rule | Whose | Source |
|---|---|---|
| Sharing a login; rotating one seat among people; using a colleague's spare usage | Anthropic | S-480 |
| A third party offering Claude login, routing through Free/Pro/Max/Ultra credentials, or holding claude.ai tokens | Anthropic | S-478 |
| Bot access to a consumer plan, except by API key or where explicitly permitted | Anthropic | S-480 |
| Resale without approval; proxying through consumer subscriptions | Anthropic | S-464 |
| Reselling account access, transferring keys, circumventing rate limits | OpenAI | S-466 |
| Reselling API access; several accounts to dodge limits | OpenRouter | S-485 |
| Subscription login from third-party software | Google | S-484 |
| Factory lanes on Team or Enterprise OAuth; a seat for a bot | Unclear at best; we refuse | S-478, S-480 |
| One person's Codex or Copilot token for shared lanes | Provider discourages; we refuse | S-481, S-483 |
| Subscription passthrough at a gateway; account pools that rotate on a limit | Ours | S-489, S-466 |

## When terms change
Each sheet and launch row pins terms version and date. Rows that are beta, preview or enforceable without notice are flagged, and outside personal mode **no lane depends on a flagged row**. When a route loses its basis, a person removes it from the model map and runs queue: no automatic switch to other terms (security 6).

## Invariants
Pointers: identity 2, 3; security 6; cost (dedicated key, `session` uncounted).

**New (2):**
1. For model calls the service injects only an API-key or federated credential, and holds no subscription login.
2. A subscription serves a lane run only on route `seat`, only when one person holds a level and is the item's requester.

## Defaults per size
| | Solo | Startup | SMB |
|---|---|---|---|
| Route | Anthropic API | Anthropic API; OpenRouter for a second model vendor | The same; cloud on request |
| Lane organisation | New, factory-only, client-owned | Separate if the product is live | Separate |
| Credential | Scoped key | Key, or federation | Federation |
| Budget | At most the tier cap | Prepaid tier | Agreement |
| Seats | Team (2), or Max listed as consumer | Team | Enterprise or Copilot |
| `factory start` | On | On | On |
| Personal mode | Off; opt-in on a laptop install | Refused | Refused |
| Personal automation in a person's own CI | Unsupported | Unsupported | Unsupported |

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted | Pass: two invariants, one adapter rule, one more host on the adapter, one route value, one CLI verb; kit: sheet rows, launch table, onboarding lines. Named uses: Q14; three owner requests |
| 2 | Own tool, every door | Pass: `start` adds no service action; it calls existing ones and starts the person's own agent. MCP and chat show the same line and link |
| 3 | Vendor by configuration | Pass: route and agent are a model-map value and a table row. Two routes built, by owner decision (seams vs thin) |
| 4 | Borrowed parts | Pass: provider workspaces, guardrails, spend limits, vendor CLIs, git worktrees, ACP later |
| 5 | Holds if fooled | Pass: the proxy strips inbound auth and injects two forms only; the routing pin is in the provider account; the launcher holds no token and the gates are server-side. **Personal mode is weaker by choice:** no proxy cap or binding; two fixed checks, plan limits, sandbox; the machine condition is a statement |
| 6 | Finishes alone | Pass: lanes need no person's seat (personal mode: the owner's own); at a limit they queue |
| 7 | Non-engineer | Pass: `request` runs on the lane credential. `start` needs a local install and is not the non-engineer path |
| 8 | Evidence | Pass: seat work meets the same gates |
| 9 | Client owns | Pass: every account, key, bill and sheet row is the client's; BYOK keeps calls in the client's Anthropic organisation |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| Per-token routes | Owner | Anthropic API default; OpenRouter built in; cloud on request | Overrides "one adapter"; same adapter, second host |
| OpenRouter account and upstream | Owner | Client-held; BYOK, exclusive; guardrail pin; key limit counts BYOK | Client's contract; one set of terms; one cap |
| OpenRouter subscription passthrough | Owner | Refused; proxy strips inbound auth | Value 5; a login never reaches a lane |
| Launch from any provider | Owner | One CLI verb, local, unmodified CLI, per-session injection, inert deep links | Seat pays within each provider's terms; no manifest field |
| Lanes on a Claude subscription | Owner | Opt-in personal mode: one person, own machine, own items, unmodified `claude -p`, no token held; flagged | Allowed for a person's own scripts; unclear beyond; refused for teams and servers |
| SDK or ACP launcher | Owner | CLI flags now; ACP on a named need; never the Agent SDK | Grey zone for Claude subscriptions |
| Four modes | B | Two | Modes 3 and 4 added no lane |
| Check is an attestation | C | Adapter injects two credential forms only | Value 5; overrides B's "one registry line" |
| Shared fate with the live product | C | Separate organisation | A cap or suspension must not stop the product |
| Personal automation | A, B, C | One sheet row, unsupported | Uncapped; our reading; pending Anthropic |
| Setup-token storage | C | Kit rule and leaver line | One-year token |
| Plan credits | B, C | Lane funding, sized, terms unverified | Was oversold |
| Consumer seats | A, C | Lanes commercial; seats listed by plan | Provider allows; the promise is ours |
| Linked billing, our-account exception | A, B, C | Cut | Fails value 9; no named client |
| Tiers, mixed providers | A, C | Record tier; limits sum to the budget | Evaluation tier; doubled hard stop |
| Terms changes | C | Flag rows; pin, monitor, queue | Quarterly is too slow |
| Prohibit table; S-482; connectors; numbers | A | Corrected, with a "whose" column | Ours was shown as theirs |
| Three provider tables, restated designs | B | One table; pointers | Thin |

## Open
- **Owner:** who holds and pays the model account ([decision log](../decisions/README.md) owner question 1). Ask Anthropic in writing where "a person's own work" ends, whether a local launcher is ordinary use, and whether personal mode is permitted (counsel question 4a).
- **Unverified:** plan-credit terms on consumer plans; whether a separate organisation contains a suspension; OpenRouter's DPA Schedule 3 [S-486].
- **Spikes:** the sandbox keeps the CLI's credential store from agent-run commands in personal mode; a subscription token sent as a key is rejected, per route; setup-token revocation; Codex's per-run MCP key path.
- **One line each elsewhere:** compliance (OpenRouter and its pinned upstream in the client's vendor list); cost (OpenRouter in the invoice check); identity (`openrouter.ai` as a model host).
