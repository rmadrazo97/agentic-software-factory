# Shipping and scaling AI agents (+ "Meet the AI agent engineer" and "The agent development life cycle")

> **Source record**
> - **ID:** S-452
> - **Author / org:** Sierra: Zack Reneau-Wedeen ("Shipping and scaling AI agents"); Natalie Meurer ("Meet the AI agent engineer"); Clay Bavor and Bret Taylor ("The agent development life cycle")
> - **Type:** article (company blog, three posts)
> - **Date:** 2024-07-25; 2024-07-11; 2024-06-03 (pages modified 2026-10-26)
> - **URL:** https://sierra.ai/blog/shipping-and-scaling-ai-agents (+ https://sierra.ai/blog/meet-the-ai-agent-engineer, https://sierra.ai/blog/agent-development-life-cycle)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (all three posts)
> - **Cited in:** —
> - **Agenda:** Q32
> - **Content policy:** notes only (copyrighted)

## Summary
Sierra sells customer-service AI agents and runs each customer's agent as a staffed product: it puts a **dedicated agent engineer and a dedicated product manager on every deployment**, meets the customer weekly, and relies on the customer's own CX and technical teams for daily conversation review. The agent engineer is Sierra's name for an AI-focused forward deployed engineer (S-450). The development life cycle behind it uses immutable releases, customer annotations that become regression tests, and a platform-wide regression run across all live customers before each platform upgrade. It is a clear example of a small paired team per client running an AI system that the client's people review daily.

## Detailed notes
**Shipping and scaling AI agents (Reneau-Wedeen).**
- *Principle:* every agent is a full product tailored to the company, not a thin layer on a shared abstraction.
- *Staffing:* a dedicated agent engineer and a dedicated product manager per deployment. They turn journey designs into agent code, connect the agent to customer systems, and work with the customer's operations team on conversation review.
- *Customer roles:* CX teams review conversations and often spot product issues first; technical teams provision APIs and debug integrations; stakeholders meet Sierra **weekly** to review performance, ship updates and prioritize new journeys. The most agile customers have CX and technology teams fully aligned and watching insights daily.
- *Phases:* **design** (a 90-minute workshop mapping the "journeys" to handle, preferring hard multi-step problems over simple Q&A) → **build and test** (journey specs as the agent's instruction manual; customer QA in Experience Manager; AI review before launch) → **launch** (live traffic exposes unexpected requests) → **scale** (about 100 → 1,000 → 10,000 → 100,000+ conversations a week, improving at each step). Agents often resolve most inquiries within weeks of post-launch iteration, above 90% on some complex journeys.

**Meet the AI agent engineer (Meurer).**
- Agent engineers work with customers to design, build and ship agents on Sierra's Agent OS: scoping with customer technical teams, learning each customer's regional and plan-specific policies, connecting the correct back-end systems, building supervisor models for regulated industries, and composing reusable components ("lego bricks instead of pouring concrete").
- Backgrounds: founders, staff engineers, ex-Palantir (the author); success is defined by engineering expertise, customer obsession and business curiosity.
- No figures on customers or agents per engineer.

**The agent development life cycle (Bavor and Taylor).**
- Agents are written in a declarative SDK with deterministic guardrails, abstracted from the underlying model.
- Each **release** is an immutable snapshot of code, prompts, model versions and knowledge; rollback is instant; A/B testing is supported.
- Customer CX teams evaluate samples of conversations daily and annotate them; annotated conversations become **regression tests** run against mock APIs before each release.
- When Sierra upgrades its platform, it runs the regression suite of **every live customer** to catch behaviour changes.

## Key quotes
1. "we staff a dedicated agent engineer and product manager on each of our deployments" (Shipping and scaling)
2. "every agent must be crafted as a full-fledged product" (Shipping and scaling)
3. "The most agile companies have fully-aligned customer experience and technology teams" (Shipping and scaling)
4. "individuals who work with our customers to design, build, and ship agents" (Meet the AI agent engineer)
5. "Every annotated conversation in the Experience Manager can become a conversation test" (Agent development life cycle)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Sierra introduced the "Agent Engineer" role, nearly identical to an AI-focused FDE (S-450) | Sierra describes agent engineers as people who design, build and ship agents with customers | ✅ confirmed |
| A runner or model upgrade is scored on the client's own past work before promotion (agents design, `replay`) | Sierra runs every live customer's regression suite before a platform upgrade | ✅ consistent pattern at another vendor |

## Relevance to our framework
- **(a) Pattern:** a **pair per client** (one builder, one product/delivery owner) plus a **fixed weekly meeting** with the client, while the client's own people do the daily review. Upgrades to the shared platform are checked against every client's own regression set.
- **(b) Lightest adoption:** in Line A, staff each client with a named pair of hats (factory engineer + engagement lead, see S-451), but let one person hold the pair for several small clients; the weekly client meeting becomes the weekly heartbeat (F-005) and replaces status reports. Keep daily review on the client side through the "Needs you" queue (F-003). Reuse `replay` across all Line A clients before we propose a pack or runner upgrade, as Sierra does for platform upgrades (agents design: "we try each upgrade on our own factory first").
- **(c) Values:** serves *protect human attention* (one weekly touchpoint plus a review queue) and *the client owns it* (client teams review and annotate). Strains *thin by default* and our capacity if we copy "dedicated per deployment" literally: Sierra's pair per customer suits large accounts; a small operator must share a pair across clients and size the number of clients to review capacity.
