# F-005: Everyone builds — anyone in the client company can ship through the factory, at their permission level

> **Finding** · **ID:** F-005 · **Status:** stable (your decision, 2026-11-29) · **Date:** 2026-11-29
> **Question:** Q9 (human hours), Q10 (doors) · **Sources:** [S-057](../sources/social/ashesh-jain-coram-everyone-ships-code.md), with S-067, S-066, S-069, S-122 · **Ideas:** I-012 (adopted, refined) · **Feeds:** Phase 2, Phase 3, Phase 6

## Conclusion
The factory is for **everyone in the client company**, not only engineers. Anyone with context can build through a door (F-004), and their **role decides how far their work goes on its own**: **Ship**, **Build** or **Propose**. Engineers' main job shifts to building the rails (agents, safeguards, tests) everyone ships on. Coram, from your chosen article, shows this works when it's paired with zero-trust access, shared company knowledge and a weekly heartbeat instead of status reports [S-057].

## Key concepts from the article and where they go

| Concept (S-057) | In our factory |
|---|---|
| **Everyone ships:** designers, PMs, marketing, finance push changes themselves | Permission levels by role (below); doors need no dev setup (ADR-0003) |
| **Remove handoffs:** every hop from "customer said" to "code shipped" adds delay and a story | Requests go straight to the factory; no ticket queue waiting on an engineer |
| **Two truths:** customer input (call recordings) and code (git SHA); the rest is interpretation | Trace every change from the original request to the commit; let customer signals enter as requests |
| **Engineers build the rails:** agents, safeguards, tests | Engineers own the factory's skills, gates and self-built QA (Q23) |
| **Managers build too** | Everyone has a level; managers aren't only approvers |
| **Zero trust:** minimal access, almost nobody touches customer data, security agents scan 24/7 | Least-privilege by default; security agents as requesters filing fixes |
| **Company knowledge bot:** anyone gets answers in Slack in seconds | Shared knowledge exposed through the doors, so nobody waits on a person |
| **Speed in days:** "are we faster than last time?" | Track lead time from request to production |
| **Weekly heartbeat:** 7–8 numbers instead of status reports | A weekly client heartbeat as the reporting format |

## Permission levels (your design)

| Level | What the person can do | Typical roles |
|---|---|---|
| **Ship** | Build and ship. Their changes merge through the factory's risk tiers (F-003); high-risk paths still get a second review | Engineers and trusted builders |
| **Build** | Build freely; changes stop at a pull request for someone with Ship to approve | Designers, PMs, juniors, new joiners |
| **Propose** | Request or sketch a change; the factory builds it and it goes to review | Anyone else: support, sales, finance, ops |

Levels are set per client and per area (for example, marketing site = Ship for marketing, billing = Build for everyone but its owners). They map onto the repository host's own permissions, and our layer only narrows them (F-004). epilot's rule (non-engineers open PRs, engineers merge) is the Build level [S-067]; Intercom's AI-approved small PRs fit inside the Ship level's risk tiers [S-069].

## Implications
- The scope map gets items for the permission levels, company knowledge, zero trust, customer signals as input, and the weekly heartbeat.
- Engineers' role in a client changes, which is part of what we sell (Phase 2, Phase 7).

## Changelog
- 2026-11-29: created from S-057 at your request, with your three-level permission design.
