# Model Access

> Final design, 2026-11-30, from [draft v0](drafts/v0.md) and reviews A, B, C in `drafts/`. Closes the scope item "Model provider terms" (Q14). Research: S-464 to S-484, with S-356 to S-358. Fits ADR-0002, ADR-0003, [identity](../identity/README.md), [cost](../cost/README.md), [security](../security/README.md), [compliance](../compliance/README.md) and [operator-model](../operator-model/README.md). "Ours" marks a rule that is ours, not a provider's.

## Summary
The factory reaches models in two ways.

- **Lanes run on a metered credential the client owns:** an API key, a federated token, or the client's cloud route. It sits only at the run proxy.
- **People use their own seat in their own tool** (Claude Code, Codex, Copilot) and reach the factory through the CLI or MCP door. The factory never sees their login.

**What does not work, and we do not design around it:** a team's factory lanes cannot run on Claude subscriptions. A seat is one named person; a third party may not hold or route a subscription login [S-478, S-480]. Several people with Claude Code seats each work through the doors; the lanes still need a key.

Spec delta: none. New surface: **one invariant**, one adapter rule, kit rows.

## Service vs skill
**The service** injects only API-key or federated credentials for model calls, and holds no person's model login. **Skills** decide nothing here. **People** choose provider, plan and account by pull request to the model map and the sheet. Sheet rows, onboarding lines and seat guidance are **kit**.

## The two modes
| | Lane credential | Person's seat |
|---|---|---|
| Lanes | Every run the service starts | `session` |
| Credential | Scoped key, federated token, cloud identity, or a provider's organisation-billed non-human identity (GitHub App with Copilot Requests; Codex Enterprise service account [S-483, S-481]) | The person's login, in their tool |
| Where | At the proxy only (identity 2, 3) | Never in the factory |
| Pays | The client's provider or cloud account | The seat |
| Bounded by | Cost's caps; provider spend limit | The provider's seat limits; the same gates and `maxOpenPRs` |

At a limit the run queues (security 6). The cloud route (Bedrock, Claude Platform on AWS, Google's Agent Platform, Foundry) is an equal option; each adapter is built for the first named client (seams vs thin).

## Structural refusal
An attestation fails value 5: a cost-minded client could register a `setup-token` under an innocent name. So the rule sits in the adapter. For a model host the proxy builds the credential itself, in two forms only: the provider's **API-key header**, or a **token it obtained by federation**. No adapter sends a subscription bearer, calls a subscription endpoint or reads a vendor login file. A subscription token registered as a key is sent as a key, and the provider rejects it *(spike, per provider; where both use one header form, the binding to the API host and path, identity 3, is the wall)*. The sandbox holds no login (identity 2).

GitHub lets an app hold a user's plan token [S-483]; OpenAI only for Plus and Pro in open-source, local or selected private apps, and a hosted app must apply [S-482]. We hold none for any provider (ours).

## Whose account
- **The client owns the provider organisation** (value 9): its contract, key, bill, retention settings and tier. An account cannot be assigned later [S-464]. Who signs and pays is [decision log](../decisions/README.md) owner question 1; we recommend the client.
- **Separate from the live product.** Suspension can cover the whole account when any user breaches, and tier, spend cap and ramp limit are per organisation [S-464, S-465]. Onboarding asks: "Does anything live call this provider organisation?" If yes, the factory gets its own client-owned organisation, or the cloud route. A workspace beside the product is not enough. Separation removes the shared cap for certain; whether it also contains a suspension is *(unverified)*.
- **Linked billing is not used.** It needs the client's own Console organisation anyway, yet requests run in ours: our agreement and tier, not the client's retention settings [S-472]. Beta; fails value 9. Reopen on a named client.
- **No re-billing.** We do not resell, proxy or mark up model access, and our fees are never indexed to token spend (ours). Anthropic bars undefined "resale" without approval; OpenAI requires approval for an access intermediary [S-464, S-466].

## Limits and caps
- **Tier at onboarding.** A new Anthropic organisation may start in an Evaluation tier below Start ($500 a month) [S-465]; OpenAI starts lower until a first purchase [S-467]. Onboarding records the tier, sets `monthlyBudgetUsd` at or below its cap, and asks for the increase or prepays in week one. At a provider cap (429, no retry time until the 1st [S-465]) runs queue as `budget` (cost).
- **Mixed providers.** One credential and one sheet row per provider. Provider spend limits **sum** to `monthlyBudgetUsd`, so cost's count-mode hard stop stays one number.
- **Plan API credits** fund the lane organisation; they are not a seat running lanes. Max $100, Ultra $200, Team $20 or $100 a seat pooled, capped at $500 a month; none on Enterprise; no rollover. They cover the API and the Agent SDK by key, not interactive Claude Code [S-480]. Honest size: a top-up. Max and Ultra are Consumer-terms plans [S-478]; whether their credits leave the linked organisation's calls under Commercial Terms, and what happens at exhaustion, are *(unverified)*. Until confirmed, the sheet promises commercial terms only for a Team-linked or directly paid organisation.

## People's seats
- **Works today:** each person signs in to the vendor's tool with their own plan and calls the doors: ordinary use [S-478]. Company plans are one seat per named person (Team from 2, Enterprise from 20) [S-480].
- **Consumer plans.** Anthropic allows a founder to work on Max. "Commercial terms only" is our promise on the compliance sheet, and the factory cannot check a seat it never sees. So lanes are always commercial; the sheet lists each seat's plan and names a consumer seat as one, with its training setting.
- **Personal automation** (`setup-token` in a person's own CI, cloud scheduled tasks) is documented for one person's own work [S-479], but does not override the product rules [S-478], and "own work" is our reading. It is **one sheet row: "permitted by the provider for the person; not supported by us"** and no skill or template, until Anthropic confirms in writing. Such runs open `session` pull requests under the same gates. A setup-token cannot use claude.ai connectors, only locally configured MCP servers [S-479].
- **Setup-token leak.** The token lives one year, and deleting a repo secret does not revoke it [S-479]. Kit rule: never in app-repo or organisation secrets, where CI runs agent-written code (identity). On a leak or a leaver it is revoked *(unverified: how; else the admin removes the seat)* and handled as a security incident (compliance).

## What providers prohibit, and what is ours
| Rule | Whose | Source |
|---|---|---|
| Sharing a login; rotating one seat among people; using a colleague's seat for its spare usage | Anthropic | S-480 |
| A third party offering Claude login, routing through Free/Pro/Max/Ultra credentials, or holding claude.ai tokens | Anthropic | S-478 |
| Bot access to a consumer plan, except by API key or where explicitly permitted | Anthropic | S-480 |
| Resale without approval; proxying through consumer subscriptions | Anthropic | S-464 |
| Reselling account access, transferring keys, circumventing rate limits | OpenAI | S-466 |
| Subscription login from third-party software | Google | S-484 |
| Factory lanes on Team or Enterprise OAuth; a seat for a bot | Unclear at best; we refuse | S-478, S-480 |
| One person's Codex or Copilot token for shared lanes | Provider discourages; we refuse | S-481, S-483 |
| Account pools that rotate on a limit | Ours (OpenAI bans circumvention) | S-466 |

## When terms change
Each sheet row pins terms version and date. Rows that are beta, preview or enforceable without notice are flagged, and **no lane depends on a flagged row**. Compliance's notice mailbox and quarterly re-read monitor them. When a route loses its basis, a person removes it from the model map and runs queue: no automatic switch to other terms (security 6). The sheet names the swap route, normally the same model on the client's cloud.

## Invariants
Pointers: identity 2, 3; security 6; cost (dedicated key, `session` uncounted).

**New (1):** for model calls the service injects only an API-key or federated credential. A subscription login never starts or serves a lane run.

## Defaults per size
| | Solo | Startup | SMB |
|---|---|---|---|
| Lane organisation | New, factory-only, client-owned | Separate if the product is live | Cloud route or separate |
| Credential | Scoped key | Key, or federation | Federation or cloud identity |
| Budget | At most the tier cap | Prepaid tier | Agreement |
| Seats | Team (2), or Max listed as consumer | Team | Enterprise or Copilot |
| Plan credits | Optional top-up | Up to $500 | None |
| Personal automation | Unsupported | Unsupported | Unsupported |

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted | Pass: one invariant, one adapter rule; kit: sheet rows, two onboarding lines. Named use: Q14 |
| 2 | Own tool, every door | Pass: seats work through the doors; no new action |
| 3 | Vendor by configuration | Pass: provider, plan and route are model-map values; second adapter on a named client |
| 4 | Borrowed parts | Pass: provider organisations, spend limits, federation |
| 5 | Holds if fooled | Pass: the adapter cannot send a subscription login; spike per provider |
| 6 | Finishes alone | Pass: lanes need no person's seat; at a limit they queue |
| 7 | Non-engineer | Pass: `request` runs on the lane credential |
| 8 | Evidence | Pass: seat work meets the same gates |
| 9 | Client owns | Pass: account, key, bill and sheet are the client's; linked billing and our-account re-billing cut |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| Four modes | B | Two | Modes 3 and 4 added no lane |
| Check is an attestation | C | Adapter injects two credential forms only | Value 5; overrides B's "one registry line" |
| Shared fate with the live product | C | Separate organisation or cloud route | A cap or suspension must not stop the product |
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
- **Owner:** who holds and pays the model account is already [decision log](../decisions/README.md) owner question 1. Ask Anthropic sales in writing where "a person's own work" ends.
- **Counsel:** is re-billing token usage "resale" [S-464]? Needed only if question 1 is answered "us".
- **Spikes:** per provider, a subscription token sent as a key is rejected; setup-token revocation.
