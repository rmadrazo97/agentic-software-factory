# AI Coding Agents: Adoption Trends (+ Which AI Coding Tools Do Developers Actually Use at Work?)

> **Source record**
> - **ID:** S-124
> - **Author / org:** Mikhail Bogdanov, JetBrains Research (Strategic Research and Market Intelligence team)
> - **Type:** article (two survey-report blog posts)
> - **Date:** 2026-08-18 (main); 2026-04-02 (supplement)
> - **URL:** https://blog.jetbrains.com/research/2026/08/ai-coding-agent-adoption-2026/
>   - Supplement: https://blog.jetbrains.com/research/2026/04/which-ai-coding-tools-do-developers-actually-use-at-work/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (both posts' text; charts were not inspected, so any numbers shown only in charts are missing)
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (copyrighted)

## Summary
Two reports from JetBrains' large, region-weighted developer surveys. By May–July 2026 (Developer Ecosystem Survey 2026, 15,000+ professional developers) 90% of professional developers used AI coding agents at work at least weekly and 68% daily. Terminal-first agents lead: Claude Code is used at work by about 39% (up from 18% in January 2026) and is the *most used* tool for 31%; Codex grew from 3% to 16%; GitHub Copilot fell to 21%; Cursor to 12%; the open-source OpenCode reached 7% use and 42% awareness. In January 2026, chatbot interfaces were still used for coding work (ChatGPT 28%). The posts do **not** give a clean CLI vs IDE vs chat split, nor any data on non-developers; they are tool-level, not interface-level. Note the publisher sells IDEs and agent products.

## Detailed notes

### April 2026 post (AI Pulse survey, January 2026)
- Sample: 10,000+ professional developers, eight languages, promoted via ads without mentioning AI or (mostly) JetBrains; ~16% from JetBrains' research panel; raking-weighted by region, coding experience and JetBrains familiarity. Draws also on the September 2025 AI Pulse and the 2024/2025 Developer Ecosystem waves.
- 90% regularly used at least one AI tool for work in January 2026; 74% had adopted specialised AI developer tools (assistants, editors, agents), not only chatbots.
- GitHub Copilot: 76% awareness, 29% use at work, growth stalled, but 40% use in companies with over 5,000 employees (the only company-size figure given).
- Cursor and Claude Code each used at work by 18%. Claude Code: 57% awareness, ~6x growth in use since April–June 2025, 24% in US/Canada, CSAT 91% and NPS 54 (highest).
- Codex: 27% awareness, 3% use (before its desktop app launch). Google Antigravity: 6%.
- Chatbots for coding at work: ChatGPT 28%, Gemini 8%, Claude chatbot 7%.
- JetBrains AI Assistant and/or Junie: 11%.
- The post closes with JetBrains product positioning (agents inside its IDEs via the Agent Client Protocol, a multi-agent environment "Air", a control plane "Central", an LLM-agnostic Junie CLI).

### August 2026 post (Developer Ecosystem Survey 2026, May–July 2026)
- 15,000+ professional developers; reweighted by region, employment status, language and JetBrains familiarity; ~90% of respondents are developers/programmers/SWEs.
- 90% use AI coding agents at work weekly ("local agents or remote cloud agents"), 68% daily.
- Claude Code ~39% at work (47% in the US), most-used tool for 31% (about 80% of its users make it their main tool).
- Codex 16% (from 3%), awareness 27% → 65%.
- GitHub Copilot 21% (from 29% a year earlier), awareness 79%; 39% of Copilot users use it (among other surfaces) in JetBrains IDEs.
- Cursor 12% (from 18%), awareness 75%; largest drop in China.
- OpenCode 7% use, 42% awareness. Google Antigravity 6% use, 47% awareness. JetBrains AI 9%.

## Key quotes
1. Aug 2026: "90% of professional developers were using AI coding agents at work at least weekly in one form or another (local agents or remote cloud agents), with 68% using them daily."
2. Aug 2026: "Claude Code is the most used AI coding tool for 31% of developers"
3. Aug 2026: "OpenCode – the open-source coding agent – has reached 7% adoption."
4. Apr 2026: "28% of developers using the ChatGPT chatbot for coding and development tasks at work"
5. Apr 2026: "it is still popular in companies with over 5,000 employees, where it is adopted by 40% of developers."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none: our docs make no adoption or interface-usage claims) | New topic for Q10 | — |

## Relevance to our framework
- **Company size.** Developer-population data, not company-size data (apart from Copilot in 5,000+ companies, outside our segments). It tells us what the *engineers* at all three client sizes will already have installed: most likely a terminal agent (Claude Code, Codex) and possibly an IDE assistant.
- **Build vs reuse.** Supports the CLI-first MVP built on an existing harness: the leading tools are terminal agents, and an open-source one (OpenCode) has real traction, which matters for a fork-or-embed choice under ADR-0002. It also suggests clients will arrive with a preferred harness, so our layer should sit beside it (skills, MCP, hooks) rather than replace it.
- **License and neutrality.** Notes only. The data shows rapid share swings within months (Claude Code 18% → 39%, Codex 3% → 16%, Copilot and Cursor down), which is strong evidence for vendor-neutral seams: whichever harness a client uses today may not be the one they use in a year.
- **Integration pattern.** Gap to note: no reliable 2026 data on which interfaces **non-developers** use; for that we rely on first-hand rollout accounts (S-122 at startup size; other agents' records at SMB size).
