# We Gave Claude Code to Everyone at Intercom. Not Just Engineers. Everyone. It Took Us a Few Weeks.

> **Source record**
> - **ID:** S-068
> - **Author / org:** Andrii Yakovenko (Intercom; works on the data behind Fin and Intercom's AI transformation). Guest post on Intercom's "Ideas" Substack
> - **Type:** article (company blog post)
> - **Date:** 2026-03-23
> - **URL:** https://ideas.fin.ai/p/we-gave-claude-code-to-everyone-at
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
After Intercom's engineering org went "agent-first" with Claude Code, a team of fewer than five people gave the same tool to roughly a thousand non-engineers (marketing, sales, finance, legal, PM, customer success, research). They did not build a simplified product; they packaged Claude Code with one-click install, connectors (Snowflake, Google Drive, Slack…), company-specific "guidance skills", and a **publishing platform** that turns a session's output into a shared, versioned internal web app. A month after launch: 1,000+ people with access, 300+ weekly actives, 330 pages published in a week, 60% of Director+ active. The post is enthusiastic and anecdotal, and says little about governance, but it shows a clear design for the "any employee, agent-first" mode: **non-engineers ship internal apps and skills to a separate catalog, not PRs to the product codebase.**

## Detailed notes
**Context ("The Bet").** Less than a year earlier Intercom went all-in on Anthropic and Claude Code. Engineering principles: all technical work becomes agent-first; agents write, test and review code; give agents problems, not tasks; work is not done until the agent completes it end to end. Hundreds of engineers adopted quickly. Around a thousand non-engineers had no comparable access.

**What was built (on Claude Code's extension points: plugins, skills, MCP).**
1. *One conversation, everything connected.* One-click install bundles Claude Code with Snowflake, Google Drive, Slack and domain skills. In one session a user can pull data, enrich it, build an interactive visualisation, publish it, post it to Slack and schedule a weekly refresh.
2. *From conversation to published page.* Work used to "live and die" inside individual sessions. A "share this" step publishes an interactive web app (charts, tables, filters) to a shared catalog with its own URL, versioning, multiple contributors, view tracking and an inline comment sidebar. The catalog itself was built entirely with Claude Code by the small team, shipping several features a day.
3. *Teaching Claude your company: "guidance skills".* Domain knowledge packs that load automatically: a finance skill mapping metrics to the right tables and business logic; a go-to-market skill for the S1–S6 funnel; a customer-success skill. First skills built centrally; domain experts then wrote their own. Claude discovers and invokes skills even when the user does not know they exist.

**Results (one month after launch).** 1,000+ with access; 300+ weekly active; 330 pages published in a week; 2,500+ views in a week; 60% of Director-level and above active. Peer-to-peer onboarding without the central team. Example: the VP of Demand Generation, first time using Claude Code, published a marketing calendar app the next day, pulling 270+ events from Coda across five regions.

**Flywheel.** Users fix wrong data sources and contribute patterns back, so the shared skill layer improves weekly through hundreds of contributors rather than the central team.

**Thesis.** Non-technical people should get the *same* tool engineers use, adapted with company context and connectors, not a simplified chatbot or no-code tool. The engineering org's "2x" goal turned into something qualitatively different when extended beyond engineering.

**Gaps (noted, not in the post).** No description of access control, data governance, review of published pages or skills, or testing of skills; a reader comment asks about this and is not answered in the post. Numbers are self-reported.

## Key quotes
1. "Agents write, test, and review code. Give agents problems, not tasks." (The Bet)
2. "Claude handles the plumbing. The human handles the thinking." (One Conversation, Everything Connected)
3. "You get a company where anyone can build software." (Teaching Claude Your Company)
4. "When someone notices Claude pulling from the wrong source, they fix it." (The Flywheel)
5. "It's not just engineers who can work this way. It's everyone." (What This Means)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| New topic: non-engineers using full coding agents | Not covered in our docs before | New topic |
| F-001: skills as reusable, versioned context (Control plane) | Company "guidance skills" written by domain experts, auto-loaded, improved by users | ✅ consistent (adds: non-engineers author skills) |

## Relevance to our framework
- **Human hours, any employee:** a second lane beside the product codebase: an **internal-apps catalog** where non-engineers publish what their agents build (versioned, commentable, view-tracked). This keeps non-engineer output out of the main merge path while still letting everyone "ship".
- **Skills as shared organisational memory:** domain experts (finance, GTM, CS) author skills that both human sessions and autonomous agents load. Our Packs concept could include client-authored "guidance skills" with an owner per domain.
- **Enablement pattern:** one-click bundled install + connectors + skills; peer onboarding beat central training.
- **Risk to address ourselves:** the post gives no answer on data access, review of published apps, or skill quality. Combine with S-067 (epilot guardrails) and S-066 (IT decides what goes to production).
