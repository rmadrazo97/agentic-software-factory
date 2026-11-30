# Claude Code "Legal and compliance" (Authentication and credential use; offering Claude Code in products) + Claude Agent SDK overview ("License and terms")

> **Source record**
> - **ID:** S-478
> - **Author / org:** Anthropic
> - **Type:** platform/repository (official product docs)
> - **Date:** unknown (living docs; read 2026-11-30)
> - **URL:** https://code.claude.com/docs/en/legal-and-compliance (read as `legal-and-compliance.md`) ; https://code.claude.com/docs/en/agent-sdk/overview (sections "Get started" note, "Branding guidelines", "License and terms")
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (Legal and compliance page in full; the Agent SDK overview's licensing, login and branding sections)
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted docs)

## Summary
This is Anthropic's own statement of which credentials may drive Claude Code and the Agent SDK. Subscription OAuth (Free, Pro, Max, Ultra, Team, Enterprise) is for "ordinary use" of Claude Code and Anthropic's own apps. Developers building products or services, including anything built on the Agent SDK, must use API keys (Console) or a cloud provider. Third parties may not offer Claude.ai login, may not route requests through Free/Pro/Max/Ultra credentials on behalf of their users, and may not collect or intermediate Claude.ai credentials or session tokens. A company may host the **unmodified** Claude Code binary for its users if each user signs in with their own API key, subscription or cloud credential and the company does not pay for, resell or intermediate that usage. Advertised Pro/Max/Ultra limits "assume ordinary, individual usage". This record supersedes the one-line SDK licensing note in S-095 with the full current text.

## Detailed notes

### Which terms apply
- Commercial Terms of Service apply to Team, Enterprise and Claude API users; Consumer Terms apply to Free, Pro, Max and Ultra users.
- An existing commercial agreement (direct API or via Bedrock / Google Cloud's Agent Platform) covers Claude Code usage unless agreed otherwise.

### "Can customers offer Claude Code in their products?"
- Preinstalling or running Claude Code in your products or services (the page names hosted sandboxes and other agent infrastructure) requires accepting the Commercial Terms and two conditions:
  1. **The binary must not be modified**: installed and run as published, and no built-in authentication method may be removed, disabled or restricted (including signing in with a Claude account or with the user's own API key).
  2. **No paying for, reselling or intermediating Claude usage on end users' behalf**: every end user authenticates with their own Anthropic API key, Claude subscription credentials, or cloud-provider credential (Bedrock, Agent Platform, Foundry), and that usage is billed to the end user under their own agreement.
- Naming: plain-text statements that a product has Claude Code preinstalled or runs it are allowed; Claude Code / Anthropic names and logos may not be used in your own product, feature, company name or logo, or imply endorsement.

### Usage policy: acceptable use
- Claude Code use is subject to the Anthropic Usage Policy. Advertised usage limits for Pro, Max and Ultra "assume ordinary, individual usage of Claude Code and the Agent SDK".

### Usage policy: authentication and credential use
- Claude Code authenticates with OAuth tokens or API keys, which "serve different purposes".
- **OAuth** is intended exclusively for purchasers of Free, Pro, Max, Ultra, Team and Enterprise plans and supports ordinary use of Claude Code and other native Anthropic applications.
- **Developers** building products or services that interact with Claude, including with the Agent SDK, should use API key authentication (Claude Console) or a supported cloud provider.
- Anthropic does not permit third-party developers to (a) offer Claude.ai login in their own applications, (b) route requests through Free, Pro, Max or Ultra plan credentials on behalf of their users, or (c) collect, store or intermediate Claude.ai credentials or session tokens; sign-in must complete through Anthropic's own flow.
- Explicitly **not** restricted: a customer provisioning and managing its own API keys or cloud credentials (for example in a dev environment, secrets manager or machine image) for its own authorised users, provided usage is billed to the key owner and not resold or intermediated; and an end user signing in to the unmodified Claude Code binary with their own subscription, including where a platform hosts Claude Code.
- Anthropic reserves the right to enforce these restrictions without prior notice; questions about permitted methods go to sales.

### Agent SDK overview (license, login, branding)
- Note under "Get started": unless previously approved, Anthropic does not allow third-party developers to offer claude.ai login or rate limits for their products, including agents built on the Agent SDK; use API key authentication instead.
- Use of the Agent SDK is governed by the Commercial Terms, including when powering products and services offered to your own customers and end users (except components under a different licence).
- Branding: use of Claude branding is optional; the product must keep its own branding and must not appear to be Claude Code or any Anthropic product.

## Key quotes
1. "Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK." (Usage policy, Acceptable use)
2. "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users." (Authentication and credential use)
3. "developers may not collect, store, or intermediate Claude.ai credentials or session tokens" (Authentication and credential use)
4. "Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf." (Can customers offer Claude Code in their products?)
5. "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK." (Agent SDK overview)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-095: "third-party products may not offer claude.ai login or subscription rate limits unless approved; they must use API-key authentication" | Same rule, now with more detail: also no routing through Free/Pro/Max/Ultra credentials and no holding Claude.ai session tokens; a hosted unmodified binary with each user's own login is allowed | ✅ confirmed, extended |
| ADR-0003 §4: autonomous lanes run on headless runners such as the Claude Agent SDK | The SDK is fine, but a factory that is a product or service should drive it with API keys or cloud credentials, not subscription OAuth | ⚠️ holds only with API-key or cloud auth |
| S-356 relevance note: run every agent under commercial terms (API key or Team/Enterprise, never a consumer login) | Consistent: consumer plans are on Consumer Terms; OAuth is for "ordinary use"; products must use API keys | ✅ consistent |

## Relevance to our framework
Our reading of the rules for the three uses in Q14 (verdicts are ours, from the text above):

| Pattern | Verdict |
|---|---|
| (a) A person uses their own Pro/Max/Team/Enterprise login in their own Claude Code, which calls our CLI or MCP door | **Allowed**: the factory never sees the credential; this is ordinary use of a native Anthropic app |
| (a') Our CLI/MCP server or runner holds a person's claude.ai OAuth token or `CLAUDE_CODE_OAUTH_TOKEN` and runs Claude for them | **Not allowed** for a product we ship to clients ("collect, store, or intermediate"); see S-479 for the narrower personal-CI case |
| (b) The client hosts the unmodified Claude Code binary in a sandbox and each employee signs in with their own seat | **Allowed with conditions**: unmodified binary, all built-in login methods left on, each user their own credential, nobody pays for or resells usage on their behalf |
| (c) Unattended 24/7 factory lanes on the Agent SDK or `claude -p` | **Allowed with an API key or cloud credential** owned by the client (or approved by Anthropic); **not allowed** on Pro/Max/Ultra credentials; on Team/Enterprise seat OAuth it is **unclear at best**, because OAuth is scoped to "ordinary use" |
| Advertising "use your Max plan in our factory" | **Not allowed** without Anthropic approval |

- **(a) Pattern:** keep subscriptions on the person's side of the door. The factory never asks for, stores or forwards a Claude login.
- **(b) Lightest adoption:** the `session` lane stays "the person's seat" (docs/cost: sessions uncounted); every autonomous lane in the runner config takes `ANTHROPIC_API_KEY`, an `apiKeyHelper`, or Bedrock/Vertex/Foundry credentials from the client's secret store, never `CLAUDE_CODE_OAUTH_TOKEN`. A start-up check can refuse a runner config that names an OAuth token (fail closed).
- **(c) Values:** serves *doors, not a harness* (people bring their own seat), *the client owns it* (the client owns the key and the bill) and *safe by structure* (no human login in the sandbox). It strains the owner's wish to run lanes on flat-rate seats: on Anthropic that path is closed for anything we ship as a product.
