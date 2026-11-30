# Model Access

> Final design, 2026-11-30, from drafts [v0](drafts/v0.md) and [v1](drafts/v1.md) and five reviews in `drafts/`. Closes "Model provider terms" (Q14) and four owner requests. Research: S-464 to S-495. Fits ADR-0002, ADR-0003, [identity](../identity/README.md), [cost](../cost/README.md), [security](../security/README.md) and [compliance](../compliance/README.md). "Ours" marks our rule, not a provider's. **Revised 2026-11-30 by decision 47:** personal mode is enabled for the owner's PoC only.

## Summary
- **Lanes run on a metered, per-token credential the client owns**, held only at the run proxy (identity 2, 3). Two routes are built in: **Anthropic's API**, the default, and **OpenRouter**, selectable per factory at onboarding (for Claude through the client's own Anthropic key, or a second vendor). Cloud routes are built when a client asks.
- **People use their own subscription in their own agent.** `factory start <item> --agent claude` opens the person's logged-in agent on their own machine, with the factory's MCP door. Their seat pays. The factory never sees the login.
- **Personal mode is enabled for the owner's PoC only (decision 47).** The owner's unattended lanes run on the owner's own Claude Code subscription, on the owner's own machine, for the owner's own repos. Our sources read this as **not allowed or unclear** [S-478, S-479, S-471]; the owner accepts that risk to their own account. It fails value 5 and is recorded as a values exception. For every client it stays off, behind two gates.

Spec delta: none. New surface: one invariant, one adapter rule, a second host on the adapter, one CLI verb, one route value (`seat`, used only by the owner's PoC), one PoC-only runner launch, kit rows.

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
The proxy builds the model credential itself, in two forms only: the route's API-key header, or a federated token. No adapter sends a subscription bearer or reads a login file. We hold no person's plan token, even where a provider allows it [S-482, S-483] (ours). This holds in the owner's PoC too: there the proxy injects nothing for the model, and the owner's own `claude` CLI uses its own stored login ([personal mode](#personal-mode-enabled-for-the-owners-poc-only-decision-47)).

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

## Personal mode (enabled for the owner's PoC only, decision 47)
**The decision.** The owner, 2026-11-30: "For unattended lanes, make it use the Claude Code subscription for the PoC." It is the owner's decision for the owner's own account. It revises decision 41 for the PoC only. Nothing here is offered to a client.

**Scope.** Route `seat` starts a run only inside all of these:
- **The owner's own machine.** Never a server, a rented host, a client's machine or Line A. The service listens on loopback with no inbound door, and polls the forge (runtime, The run).
- **The owner's own repos and work items.** Never client work, and never a team.
- **The owner is the only person with a level and the only requester.** An item from anyone else starts no run on this route, triage included. A pull request adding a second level-holder fails unless it changes the route.
- **It ends** when the PoC ends or the first client signs, whichever is first. Before any client work the route changes to a key route.
- **It is not a feature.** We do not show, sell or advertise "use your plan in the factory" [S-478].

Lanes that need the always-on host (`alert`) do not run in the PoC: the machine is a laptop (runtime, security).

**How it runs.**
- The factory's runner adapter gets one PoC-only launch. It starts the owner's **unmodified, logged-in `claude` CLI**, headless, in the run's worktree: `claude -p`, with `--mcp-config <factory.json>` and `--strict-mcp-config`, `--append-system-prompt-file <fixed kit text>`, `--max-turns` from `limits.maxTurns`, and `--allowedTools` with a narrow list [S-492].
- **Permission mode.** S-492 lists the modes, not what each allows headless. The mode that lets a narrow tool list run with no prompt is *(spike)*. Never `bypassPermissions`.
- **Not `--bare`:** bare mode cannot use a subscription [S-492].
- **Never the Agent SDK** as a library in the factory, and no ACP adapter. Stated plainly: `claude -p` itself runs through the SDK inside the CLI [S-492], so this is a design rule, not a terms defence.
- **Never a `setup-token`.** No token is minted, copied into the factory, or set as `CLAUDE_CODE_OAUTH_TOKEN` [S-479]. The adapter does not start if that variable, or any variable on the launcher's clear list, is set: billing or identity would move silently.
- **The factory never reads, stores or forwards the login.** The owner signs in once, by hand, through Anthropic's own flow. The CLI reads its own stored login (the keychain or `~/.claude/.credentials.json` [S-476]); no factory code opens either.
- **The brief is data,** as for `factory start`: it arrives only as an MCP tool result. The owner runs the MCP server's OAuth once (`claude mcp login`, user scope) [S-492].
- **The rest of the run is unchanged.** The service takes the commits out, holds the forge access (decision 6), opens the pull request and applies the same gates and `maxOpenPRs`.
- One concurrent run and a daily run cap, counted by the service. Extra usage off, stated on the sheet.

**Containment for the PoC.** The former gate 2 is now a PoC task, not a blocker. Status is one of: *by construction* (our own check, no CLI behaviour assumed), *sourced* (the vendor's documentation says so; we have not tested it), or *(spike)*.

| Risk | PoC control | Status |
|---|---|---|
| The worktree's `.mcp.json` servers connect in `-p` with no trust prompt [S-492] | `--strict-mcp-config`: only the factory's server loads | Sourced [S-492] |
| MCP servers or approvals from other scopes | A dedicated OS user or VM for the PoC, whose user scope holds only the factory's server | By construction |
| Hooks and settings from the worktree run in `-p`, even in a never-trusted folder; `--bare`, which skips them, cannot use a subscription [S-492] | The adapter starts or resumes only if `.claude/**` and `.mcp.json` in the worktree match the protected branch byte for byte. The repos are the owner's own, so what loads is what the owner merged. A run that changes those paths gets no next step and goes to full review | By construction, at start and resume only |
| The agent writes a hook or setting mid-run | No sourced switch. To test: is a changed settings file re-read in a running session; can a user-scope setting or `--settings` file turn project hooks off; does starting outside the worktree with `--add-dir` skip project settings; can a tool rule deny writes to `.claude/**` | *(spike)* |
| **Agent-run commands can read the stored login** | **Not contained on day one.** The CLI and the commands it runs are one OS user. What bounds the loss: a dedicated VM on the owner's machine (runtime `vm`), or at least a separate OS user, that holds only this login and the worktrees. No forge token (decision 6), SSH key, browser profile or other secret is there | Bounded by construction; unreadable only after the spike |
| Making the login unreadable | Two candidates. A: no built-in shell or file tools; commands run only through a factory MCP tool into a runtime sandbox that has no host mount (runtime 3). B: commands run as a second OS user. Pass: a hostile worktree cannot print the login | *(spike)* |
| A stolen login leaves the machine | The VM's only way out is the run proxy (runtime 2), with the model and login hosts allowlisted as pass-through. Which hosts, and whether the CLI works behind the proxy, are untested. This narrows where a login can go; it does not hide it | *(spike)* |
| Customer text steers the run | The owner is the only requester; no non-member item starts a run | By construction |

Until the two login spikes pass, the PoC runs with a readable login inside a VM that holds nothing else. That is the accepted exception, not a pass.

**What it loses, and the substitutes.**

| Lost | Why | Substitute for the PoC |
|---|---|---|
| The proxy cost cap (cost invariants 1 to 3): no dollars on the run row, no `maxBudgetUsd`, no monthly cap | Model traffic carries the owner's login, so the proxy cannot count or refuse it | The plan's own limits [S-471]; extra usage off; `limits.timeoutMinutes`, enforced by the service; `--max-turns` (print mode [S-492], a harness stop, so a courtesy); one run at a time and the daily run cap. They bound use, not money. `--max-budget-usd` is a client-side estimate [S-492] and is not relied on |
| Endpoint binding for the model host; the check that the answering provider matches the model map | The proxy injects nothing and reads nothing on that route | A narrow `--allowedTools` list; the sandbox and the egress allowlist still apply where the spikes allow |
| "The sandbox holds no credentials" (identity) | The login must be where the CLI runs | The containment table |
| A priced run | No price row exists for a seat | The run row says `seat, uncounted`, as `session` work does (cost) |

**Still recorded.** The run log keeps a row per run: lane, item, requester, turns, duration, result, and `route: seat`. Telemetry records the run as designed; any usage figure is harness-reported, as evidence only.

**Terms, honestly.**
- Our sources read unattended `claude -p` lanes as "not allowed on Pro/Max/Ultra credentials" and "unclear at best" on Team or Enterprise [S-478(c)]. Plans are never for lanes [S-471]. Advertised plan limits "assume ordinary, individual usage" [S-478].
- The nearest allowed pattern is a developer running `claude -p` on their own repos on their own login [S-479]. The PoC is shaped like that: one person, own machine, own repos. But it is a factory running lanes without a person present, which S-478 reads as not allowed on a consumer plan. We do not claim the PoC is allowed.
- Anthropic may enforce "without prior notice" [S-478]. **The stake is the owner's whole Claude account.** The owner accepts that risk, for their own account, for the PoC.
- The sheet records the owner's plan, this reading and its date.
- **Recommended, the owner's choice (K4a):** send Anthropic the written question: "May a solo person run their own factory lanes on their own machine through their logged-in `claude` CLI, on their own seat?" A "no" ends the PoC route at once. Until an answer comes, this section stands as written.

**Ending it.** One pull request changes the route to the Anthropic API; onboarding creates the Console organisation then, or earlier if the owner wants the switch ready. The owner signs out in the PoC user or VM and deletes it. The exception row is marked ended.

**For any client: still off, two gates.** The service refuses route `seat` outside the scope above until both are on the sheet:
1. **Anthropic confirms in writing** (K4a in the [decision log](../decisions/README.md)).
2. **The containment spikes pass**, for `claude -p`: sandboxed agent commands cannot read the stored login, and hooks or settings from the run's worktree cannot run.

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

**New (1):** For model calls the service injects only an API-key or federated credential and holds no subscription login. No lane runs on a subscription and route `seat` is refused, with one recorded exception: the owner's PoC (decision 47), inside the scope above. The first sentence has no exception.

## Defaults per size
| | Solo | Startup | SMB |
|---|---|---|---|
| Route | Anthropic API | The same | The same; cloud on request |
| OpenRouter | Available; chosen at onboarding, with its own BYOK key per vendor | The same | The same |
| Lane organisation | New, factory-only | Separate if the product is live | Separate |
| Credential | Scoped key | Key, or federation | Federation |
| Seats | Team (2), or Max listed as consumer | Team | Enterprise or Copilot; managed settings force the login organisation |
| Personal mode | **The owner's PoC only** (decision 47). For a client: off, behind the two gates | Refused | Refused |

`factory start` is on at every size.

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted | Pass: counted in the Summary. Named uses: Q14; the owner's requests; OpenRouter for a second vendor; the owner's PoC for route `seat` (decision 47) |
| 2 | Own tool, every door | Pass: `start` adds no service action; every door shows the same line |
| 3 | Vendor by configuration | Pass: route and agent are a map value and a table row. Two routes built by owner decision (seams vs thin) |
| 4 | Borrowed parts | Pass: provider workspaces, limits, vendor CLIs, git worktrees |
| 5 | Holds if fooled | Pass for client routes: the proxy injects two forms only, checks the answering provider, and the launcher passes the brief as data. **Personal mode: fail.** A login sits where agent commands run, and model traffic has no cap or endpoint binding at the proxy. The owner enabled it for the PoC only; the exception row is in the [decision log](../decisions/README.md#values-exceptions) (decision 47), with its mitigations and end condition |
| 6 | Finishes alone | Pass: client lanes need no seat; at a limit they queue; routes change by human-merged edit. PoC: runs queue at the plan limit; there is no dollar cap (cost 1 to 3 do not hold), so turns and time bound a run |
| 7 | Non-engineer | Pass: `request` runs on the lane credential. `start` is not the non-engineer path |
| 8 | Evidence | Pass: seat work meets the same gates and `maxOpenPRs` |
| 9 | Client owns | Pass: every account, key, bill and sheet row is the client's. The PoC has no client: the seat, machine and repos are the owner's |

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
| Personal mode for the PoC | Owner, 2026-11-30 (decision 47) | Enabled for the owner's PoC only: own machine, own repos, own seat. Gate 2 becomes a PoC task. Both gates stay for any client | "For unattended lanes, make it use the Claude Code subscription for the PoC." The owner accepts the risk to their own account; revises the two rows above on personal mode for the PoC only |

## Open
- **Owner:** the written question to Anthropic (K4a) is recommended and is the owner's choice; it no longer blocks the PoC.
- **Unverified:** whether a separate organisation contains a suspension; OpenRouter's DPA Schedule 3 [S-486].
- **Spikes:** the PoC containment items marked *(spike)* above (the former gate 2), run as PoC tasks; a subscription token sent as a key is rejected, per route; OpenRouter's response names the provider.
- **Elsewhere, one line each when OpenRouter is first used:** compliance (vendor list), cost (invoice check), identity (model host).
