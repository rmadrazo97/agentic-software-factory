# Microsoft 365 Agents SDK (successor to the Bot Framework SDK)

> **Source record**
> - **ID:** S-112
> - **Author / org:** Microsoft
> - **Type:** platform/repository (SDK, docs and repos)
> - **Date:** overview and migration pages ms.date 2026-04-28 (updated 2026-10-16); Azure Bot Service channels page updated 2026-09-01
> - **URL:** https://learn.microsoft.com/en-us/microsoft-365/agents-sdk/agents-sdk-overview; also read: https://learn.microsoft.com/en-us/microsoft-365/agents-sdk/bf-migration-guidance, https://learn.microsoft.com/en-us/azure/bot-service/bot-service-manage-channels, https://github.com/microsoft/Agents (README via raw.githubusercontent.com), https://github.com/microsoft/Agents-for-js (repo page), https://github.com/microsoft/botframework-sdk (README archive notice), npm registry metadata for `@microsoft/agents-hosting`
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the pages above read; language-specific migration guides, samples and the Slack extension package docs not read. GitHub API was blocked, so stars come from the rendered repo page.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (copyrighted docs; SDK code is MIT)

## Summary
The Microsoft 365 Agents SDK is Microsoft's current, GA framework for "custom engine" conversational agents in C#, JavaScript and Python. It is a channel-abstraction and state layer (Activity protocol, turn handling, storage) that is explicitly AI-agnostic: you plug in any model or orchestrator. Through Azure Bot Service it reaches Microsoft Teams, Microsoft 365 Copilot, Web Chat/Direct Line and third-party channels including **Slack** and **Telegram**. It replaces the Bot Framework SDK, whose repo carries an archive notice saying long-term support ended December 2025. For our purposes it is the "official" multi-channel option, but it is Azure-centric and heavier than Teams-only or JS-only alternatives.

## Detailed notes

### What it is (overview)
- "Plumbing layer" between a user message (Teams, website, Slack, etc.) and your logic. Three problems: multi-channel reach (channel abstraction, write logic once), no AI lock-in (Azure AI Foundry, OpenAI, Semantic Kernel or anything else), conversation state (turns, built-in state and storage).
- Flow: receive from channel, normalize to an `Activity`, route to a handler by activity type, translate the response back.
- Not an AI model, orchestration engine or no-code builder.
- Languages: C# (.NET 8), JavaScript (Node 18+), Python (3.9 to 3.11 per the overview).

### Bot Framework status (migration guidance + botframework-sdk README)
- Agents SDK is "the evolution of" the Bot Framework SDK. Not carried forward: Adaptive Dialogs, Composer artifacts, LG/LU tooling, `BotFrameworkAdapter` (replaced by `CloudAdapter`), the `bf` CLI, legacy generators, QueueStorage, legacy streaming connections, Application Insights telemetry approach. LUIS/QnA Maker services are already disabled.
- botframework-sdk README archive notice: SDK retired, final long-term support ended December 2025; existing bots keep working; no updates; support tickets not serviced after 2025-12-31; repo to be archived. Points to Agents SDK (GA) or Copilot Studio (SaaS).

### Channels (Azure Bot Service)
- Channels listed: Alexa, Azure Communication Services, Direct Line, Email, Facebook, GroupMe, LINE, Microsoft Teams, Omnichannel, Outlook (preview), Search (preview), **Slack**, **Telegram**, Twilio SMS, Web Chat; Kik and Skype no longer accept new bots; telephony preview closed. "Additional channels" via Botkit adapters and BotBuilder Community repos.
- The connector converts unsupported activity features (e.g. cards with buttons) to a degraded form per channel.

### Repos and maturity
- `microsoft/Agents` hub repo plus per-language repos (Agents-for-net, Agents-for-js, Agents-for-python). Agents-for-js: about 90 stars, MIT; packages include hosting, Express/Fastify hosting, Teams extensions (`agents-hosting-extensions-msteams`), a **Slack extension** (`agents-hosting-extensions-slack`), Blob/Cosmos storage, telemetry, a Copilot Studio client.
- npm `@microsoft/agents-hosting`: latest 1.10.2 (2026-11-19); roughly monthly minor releases in 2026 (1.7.2 Aug, 1.8.1 Aug, 1.9.1 Sep, 1.10.1 Nov). PyPI `microsoft-agents-hosting-core` 1.9.0.
- The hub README ships coding-assistant plugins (skills) installable in GitHub Copilot CLI or Claude Code (`/plugin marketplace add microsoft/Agents`).
- A Microsoft 365 Copilot subscription is not required unless targeting that channel.

## Key quotes
1. "The SDK is AI-agnostic by design." (overview)
2. "The Microsoft 365 Agents SDK is the evolution of the Azure Bot Framework SDK." (migration guidance)
3. "The Bot Framework SDK is being retired with final long term support ending December 2025." (botframework-sdk README)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0002: Intake/comms seam implemented by Slack, Teams adapters | One Microsoft SDK can serve Teams, Slack and Telegram via Azure Bot Service channels, with degraded rendering per channel | ✅ supports a single adapter covering several chat platforms |

## Relevance to our framework
- **Company size:** SMBs that are Microsoft 365 shops (Teams, Entra ID, Azure) and may want the agent in M365 Copilot too. Too heavy for solo founders and most Slack-first startups.
- **Build vs reuse:** reuse the SDK for channel plumbing and state; we would still write the bridge to our orchestrator (handlers, streaming, approval cards). Requires Azure Bot Service registration and Entra ID app for multi-channel.
- **License / neutrality:** MIT code, AI-agnostic, but hosting/channel routing is Azure-dependent (Azure Bot Service). Neutral on models, not on cloud.
- **Integration pattern:** our gateway implements one `AgentApplication`; Azure Bot Service fans it out to Teams + Slack + Telegram. Trade-off: lowest-common-denominator UX on non-Microsoft channels (Slack Block Kit, threads, native streaming are not first-class via the generic connector).
