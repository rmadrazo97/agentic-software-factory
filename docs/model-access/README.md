# Model Access

> Draft v0, 2026-11-30 ([drafts/v0.md](drafts/v0.md)); not yet reviewed. Closes the scope item "Model provider terms" (Q14). Research: S-464 to S-484, S-356 to S-358, S-388. Partial reads: S-471, S-472, S-476, S-477, S-479 to S-484. Builds on [ADR-0003](../adr/0003-doors-not-a-harness.md), [F-004](../../research/findings/F-004-one-server-thin-clients.md), [identity](../identity/README.md), [cost](../cost/README.md), [agents](../agents/README.md), [compliance](../compliance/README.md), [operator-model](../operator-model/README.md), the [factory-as-code spec](../factory-as-code/README.md) and the [decision log](../decisions/README.md). "Ours" marks a reading or default with no source; *(unverified)* marks a claim no source record supports.

## Summary
The factory reaches models in four ways, and each lane has exactly one.

- **Unattended lanes run on a metered or organisation-billed credential that the client owns.** It sits only at the run proxy. This is the default and it works with every provider.
- **People bring their own seat.** A person's Claude Code, Codex or Copilot does the model work and reaches the factory through the CLI or MCP door. The factory never sees their login.
- **A person may automate their own work on their own seat**, with the provider's documented tools. That is their automation, not a factory lane.
- **No provider lets a team's factory lanes run on Claude seats.** Seats are one named person each. Sharing a login, rotating seats, pooling accounts for bots, or a third party holding or routing a subscription token are prohibited [S-478, S-480]. We do not design around this, and the service refuses such a token.

The legitimate maximum for a seat-based client is listed under mode 3: plan API credits pay for lane runs up to $500 a month, and each person's own scheduled runs. Spec delta: **none**. New surface: one fixed check, one attested value, one sheet table.

## Service vs skill
**The service** refuses credential classes and never holds a person's model login. **Skills** decide nothing here. **People** choose provider, plan and account holder, by pull request to the model map and the sheet.

## Access modes
| # | Mode | Lanes | Credential, and where it lives | Who pays |
|---|---|---|---|---|
| 1 | Per-token API or the client's cloud route | Every service-started run: `backlog`, `schedule`, `request`, `alert`, `ci-failure`, both update triggers, `replay`, `ask`, `core:verify` | Scoped key or short-lived federated token, at the run proxy only (identity 2) | The client's provider or cloud account |
| 2 | Own subscription through the doors | `session` | The person's login, in their own tool. Never in the factory | The person's seat |
| 3 | Person-owned automation | None. It reaches the factory as that person's `session` | The person's own token, in their own CI or the provider's cloud | The person's seat |
| 4 | Organisation-billed non-human identity | Same as mode 1, where a provider offers one | One-hour installation or service-account token at the proxy | The client's organisation plan |

A run uses the one provider and plan in the model map; when it is unavailable or rate-limited the run queues (security 6). A limit is never a reason to switch credential [S-466, S-477].

### 1. Per-token API (default)
- **The client holds the provider organisation.** Liability, suspension and indemnity follow the account; an account cannot be assigned later; keys may not be transferred [S-464, S-466]. In the client's account the factory is the client's internal software development. In ours it may be a restricted third-party service [S-469].
- **One workspace or project per factory** [S-465, S-467], with:
  - a workspace-scoped service-account key, used by nothing but the run proxy;
  - a provider spend limit equal to `monthlyBudgetUsd` (cost: the hard stop in count mode). On OpenAI "Enforce a hard limit" is on, and is not instant [S-467];
  - region set at creation (`allowed_inference_geos`; project residency), written on the sheet;
  - the model allow-list equal to the model map's IDs [S-467, S-388].
- **Tier first.** New organisations start with a $500 monthly ceiling at both providers, and Anthropic throttles sharp ramps. Onboarding asks for the tier increase or prepayment before the first heavy week [S-465, S-467].
- **No static key where federation exists:** GitHub OIDC or a cloud identity exchanged for a provider token at the proxy [S-465, S-475].
- **The client's cloud route is an equal option:** Bedrock, Claude Platform on AWS, Google's Agent Platform, Azure Foundry. Billing, IAM and quota stay in the client's cloud; the model company's terms still apply; the processor differs per route and goes on the sheet [S-468, S-469, S-470]. Each auth adapter is built for the first named client (seams vs thin).
- **Google direct:** billing-linked projects only. Free-quota keys allow training and human review [S-468].
- **Resale and intermediaries.** We do not resell, re-bill or proxy model access. Anthropic forbids resale without approval and does not define it; OpenAI requires approval for a model-access intermediary [S-464, S-466]. **Exception, recorded:** if a client cannot hold an account, we hold one organisation per client, the factory is our application, no key or raw endpoint reaches the client, and counsel confirms in writing before any re-billing.
- **Linked billing** (Anthropic, beta) is used only under that exception: the client pays Anthropic directly and we hold a connection ID, not a key. Requests run in our organisation, so the client's retention settings do not apply; the sheet says so [S-472].

### 2. Own subscription through the doors
Each person signs in to their own tool with their own plan, and the tool calls the CLI or the MCP door (ADR-0003). This is ordinary use of the vendor's own app [S-478, S-481, S-483, S-484]. The factory hands the seat everything except tokens:

| The factory gives | Through |
|---|---|
| The work item and its accepted brief | Any door |
| Certified context and checked quotes | `ask` (runs on the factory's key, mode 1) |
| Skills and `AGENTS.md` for the person's tool | Skill packs (ADR-0003) |
| The same gates, checks and run evidence | Server-side, on the pull request |

- Company plans: one seat per named person. Claude Team from 2 seats; Claude Enterprise from 20, with every token billed at API rates, so it is not a flat rate [S-480]. Copilot and Codex business seats follow the same one-person rule [S-481, S-483].
- The client sets `forceLoginMethod` and `forceLoginOrgUUID` so staff use company seats; `setup-token` escapes the second [S-479].
- `session` work is uncounted and uncapped by the factory (cost).

### 3. Person-owned automation: the maximum within terms
| Allowed, per person | Condition | Source |
|---|---|---|
| `claude setup-token` in their own CI job or GitHub Action | Tied to that person's subscription; runs only their work | S-479 |
| Their own cloud scheduled tasks | Research preview; 100 runs an hour; draws their limits; acts as them | S-479 |
| Agent SDK or `claude -p` signed in with their plan | Draws subscription limits; "ordinary, individual usage" | S-471, S-478 |
| Codex access token for their own scheduled jobs | Business or Enterprise; owner enables; expiry set; acts as the member | S-481 |
| Copilot CLI with their own token | Billed to their seat; discouraged at scale | S-483 |
| **Plan API credits pay for lane runs** | Max $100, Ultra $200, Team $20 or $100 a seat pooled to $500 a month. The plan links the Console organisation that holds the factory workspace; credits cover the API and Agent SDK by key. This is mode 1 funding, not a seat | S-471, S-480 |

- **Fits:** a person hands their own work items to their own scheduled runs. The run reads the brief and context through the MCP door as that person's connector *(spike)*, opens the pull request under their name, and meets the same gates. Where the line of "their own work" sits is ours; Anthropic sends such questions to sales [S-478].
- **Does not fit:** a queue that serves other people; one person's token as an organisation-wide secret; any token given to the factory. The service never fires, schedules or stores a person's automation.

### 4. Organisation-billed non-human identities
| Provider | Identity | Source |
|---|---|---|
| GitHub Copilot | The factory's GitHub App with the "Copilot Requests" permission, or `copilot-requests: write` in Actions. The owner enables organisation billing; AI credits are pooled | S-475, S-483 |
| OpenAI Codex | Service account in an Enterprise pay-as-you-go workspace | S-481 |
| Anthropic | None on seats. Console service account with workload identity federation (mode 1) | S-465, S-479 |
| Google | Service identity in the client's project | S-468, S-484 |

Caps count these at list price (cost).

## What providers prohibit
| Never | Source |
|---|---|
| Shared logins; one seat rotated among people; work routed through a colleague's seat | S-480, S-481, S-483 |
| A Claude seat for a bot identity | S-480 (none documented) |
| Account pools that rotate on a rate limit; key-hopping past limits | S-466, S-477 |
| A third party storing, routing or offering a Claude or Google subscription login | S-478, S-484 |
| Factory lanes on `CLAUDE_CODE_OAUTH_TOKEN` or a copied `auth.json` | S-476, S-478, S-479 |
| A client identity that is not the real client | S-464, S-471 |

## Fixed check: the credential registry
At registration a human already attests `test` or `production` (identity). The model credential gains one attested value, **metered or organisation-billed**, and one fixed check: a credential that is a person's subscription login is refused, by name and by prefix where the prefix is known *(unverified: prefixes)*, as gh-aw refuses `gho_` tokens [S-475]. No registered credential, no start. The sandbox holds no vendor login store (identity 2), so the rule holds if the agent is fooled.

OpenAI and GitHub do permit an app to hold a user's plan token [S-473, S-482, S-483]. We still hold none: one rule for every provider, and nothing to steal. Reopen on a named client need.

## Compliance sheet: per-provider rules
| Provider | Lanes | People's seats (doors) | Never |
|---|---|---|---|
| Anthropic | API key, federation, or cloud route | Own Claude Code login | Subscription token in the factory |
| OpenAI | API key; Enterprise service account | Own Codex login | Shared `auth.json`; personal token for lanes |
| GitHub Copilot | App or Actions, organisation-billed | Own Copilot seat | One person's token for the factory |
| Google | Billing-linked project or cloud identity | Own official tool | Consumer login from any other tool; free-quota keys |

Each row carries terms version and date read; the quarterly re-read covers it (compliance).

## Who holds the accounts
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Lane account | Client's organisation, starting tier | Client's; tier raised at onboarding | Client's, or its cloud agreement |
| Credential | Scoped key | Scoped key, or federation on GitHub | Federation or cloud identity |
| People | Founder's own plan | Team seats, one per person | Enterprise or Copilot seats |
| Plan credits | Max: $100 a month | Team: up to $500 a month | Not on Enterprise |

This proposes "the client" as the answer to owner question 1 for the model account.

## What vendor-neutral means here
The core names one capability: an isolated sub-account with a scoped credential, a cap and a region, used at the proxy. Workspace, project, IAM role and App permission are adapter details in the model map. Neutral does not mean every plan works in every mode: providers differ, and the sheet table records how. We map each provider's sanctioned route; we do not level the differences.

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted, named uses | Pass: one fixed check, one attested value, one sheet table. Named use: Q14, owner question 1 |
| 2 | Own tool, every door | Pass: mode 2 is the doors; no new action |
| 3 | Vendor by configuration | Pass: provider, plan and route are model-map values |
| 4 | Borrowed parts | Pass: provider workspaces, spend limits, federation, the GitHub App |
| 5 | Holds if the agent is fooled | Pass: refusal at registration; no login in the sandbox |
| 6 | Finishes alone; widening human-merged | Pass: lanes need no person's seat; at a provider limit the run queues |
| 7 | Non-engineer | Pass: `request` runs on the factory's credential; the MCP door needs no setup |
| 8 | Evidence from a run | Pass: seat work meets the same gates and evidence |
| 9 | Client owns | Pass: account, key, bill and sheet are the client's. The our-account exception is recorded |

## Follow-ups and owner questions
- One line each, in other designs: compliance (the table above); identity (the check; Copilot permission on the App); cost (Enterprise seats bill per token; plan credits); onboarding (commercial terms accepted, Development Partner mode off, supported region, tier).
- **Owner 1:** confirm the client holds the model account, with the exception as written.
- **Owner 2:** ask Anthropic sales to confirm the mode 3 line in writing before we describe it to clients.
- **Counsel:** is re-billing "resale" [S-464]?
