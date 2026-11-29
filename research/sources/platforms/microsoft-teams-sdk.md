# Microsoft Teams SDK (formerly Teams AI library) and Teams agent registration

> **Source record**
> - **ID:** S-113
> - **Author / org:** Microsoft
> - **Type:** platform/repository (SDK, docs and repos)
> - **Date:** registration page ms.date 2026-11-09; other pages undated
> - **URL:** https://github.com/microsoft/teams-ai (README via raw.githubusercontent.com); also read: https://microsoft.github.io/teams-sdk/teams/choosing-an-sdk, https://learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/registering-agent-teams-platform (served when requesting the sdk-comparison URL), https://microsoft.github.io/teams-sdk/llms_docs/llms.txt, https://github.com/microsoft/teams.ts (repo page), npm metadata for `@microsoft/teams.apps`
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: choosing-an-sdk and teams.ts pages read through a summarizing fetch tool; README, registration page and llms.txt read in full; tutorials not read.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (copyrighted docs; SDK code is MIT)

## Summary
"Teams AI" has been renamed **Teams SDK** (v2), a Teams-first framework in TypeScript, C# and Python that stays compatible with Bot Framework-based agents. Microsoft now positions two first-class SDKs: the Teams SDK for Teams-native collaboration (mentions, threaded replies, reactions, ephemeral messages, Adaptive Cards, message extensions, SSO, streaming, AI labels, feedback) and the Microsoft 365 Agents SDK (S-112) for cross-channel reach. A Teams agent needs three registrations (Entra ID app, Agent Communication Service, Teams app manifest), which the `teams` developer CLI creates in one command, including a Teams-managed registration. The Teams SDK v2 is also what Vercel's Chat SDK Teams adapter (S-115) builds on.

## Detailed notes

### Teams SDK (teams-ai README, teams.ts)
- Rename: "Teams AI" is now "Teams SDK"; per-language repos `microsoft/teams.ts`, `teams.net`, `teams.py`. Quick start via `npm install -g @microsoft/teams.cli`.
- teams.ts: about 107 stars, MIT. Core packages: `@microsoft/teams.apps`, `.api`, `.botbuilder` (compatibility), `.cards`, `.client`, `.common`, `.config`, `.dev`, `.devtools`, `.graph`. The former AI, OpenAI, MCP, MCP-client and A2A packages are marked **deprecated**, with advice to use the underlying SDKs (OpenAI SDK, MCP SDK, A2A SDK) directly.
- npm `@microsoft/teams.apps`: latest 2.2.1 (2026-11-10); releases 2.0.16 (Sep), 2.1.0 (Sep), 2.1.1 (Oct), 2.2.0 and 2.2.1 (Nov 2026). PyPI `microsoft-teams-apps` 2.2.1.
- The docs ship an agent "skill" (llms.txt) covering scaffolding (`teams project new`), integrating into an existing Express/FastAPI server, bot infrastructure, SSO, troubleshooting, and a **Slack Bolt to Teams SDK migration guide** (Block Kit to Adaptive Cards).

### Choosing between Teams SDK and M365 Agents SDK (choosing-an-sdk)
- Both ship for C#, TypeScript, Python; both speak the Activity protocol, work with Entra, reach M365 Copilot.
- Agents SDK covers cross-channel essentials (text, typing, streaming, conversation update, OAuth, proactive, basic Adaptive Cards). Teams SDK adds Teams-native features (mentions, reactions, ephemeral messages, quoted/threaded replies, channel and meeting events, citations, AI labels, feedback loops, SSO, slash commands, task modules, message extensions).
- Backends differ: Teams Bot Service for Teams SDK vs Azure Bot Service for Agents SDK. Copilot Studio, WebChat and DirectLine are recommended via the Agents SDK. Agent365 agentic identity ships in the Agents SDK first.
- Bot Framework code can be hosted in the Teams SDK with a compatibility package (minimal effort) or migrated to the Agents SDK (medium effort).

### Registering a Teams agent (Microsoft Learn, 2026-11-09)
- Three services: Entra ID app registration (identity, Graph access, SSO/OBO, consent), **Agent Communication Service (ACS)** registration (Teams chat connectivity and the runtime endpoint URL), Teams app manifest in Developer Portal (distribution, RSC permissions).
- ACS registrations can be Teams-managed or Azure-managed. `teams app create` creates the Entra app with a client secret, a Teams-managed ACS registration, a starter manifest and a local `.env`.

## Key quotes
1. "Teams SDK represents a fundamental reimagining of how Teams apps and AI agents are built, while maintaining compatibility with existing botframework-based agents." (teams-ai README)
2. "Both ship for C#, TypeScript, and Python." (choosing-an-sdk)
3. "Creating and hosting an agent runtime is not enough to make a Teams agent available to users." (registration page)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| New topic (Q10); ADR-0002 lists Teams as an intake channel | Teams-native bots should use Teams SDK v2; cross-channel ones the Agents SDK | ✅ new; informs which Teams stack an adapter should target |

## Relevance to our framework
- **Company size:** SMBs on Microsoft 365 (Teams is the main chat tool there).
- **Build vs reuse:** reuse indirectly: prefer a cross-platform layer whose Teams adapter wraps the Teams SDK (S-115) rather than coding against it directly. Unavoidable per-client work: Entra app, ACS registration, manifest and tenant admin consent; the `teams` CLI automates most of it.
- **License / neutrality:** MIT, model-agnostic (Microsoft even deprecated its own AI wrappers); tied to Microsoft identity, which is inherent to Teams.
- **Integration pattern:** Teams adapter = Teams SDK app behind our gateway endpoint; use Adaptive Cards for approvals, native streaming in DMs, threaded replies in channels; budget per-client admin consent as an onboarding step.
