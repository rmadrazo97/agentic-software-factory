# The $4.6T Services-as-Software opportunity: Lessons from the first year (+ General Catalyst: "The Future of Services" and "Our Investment in Titan")

> **Source record**
> - **ID:** S-453
> - **Author / org:** Ashu Garg and Jaya Gupta (Foundation Capital); Marc Bhargava and Kate Bender (General Catalyst), two posts
> - **Type:** article (venture-firm essays, three posts)
> - **Date:** Foundation Capital 2025-07-03; General Catalyst "The Future of Services" 2025-08-28; "Our Investment in Titan" 2025-08-12
> - **URL:** https://foundationcapital.com/the-4-6t-service-as-software-opportunity-lessons-from-year-one/ (+ https://www.generalcatalyst.com/stories/the-future-of-services, https://www.generalcatalyst.com/stories/our-investment-in-titan)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (all three posts)
> - **Cited in:** —
> - **Agenda:** Q32
> - **Content policy:** notes only (copyrighted)

## Summary
Two investor views of "service-as-software": companies that sell finished work done by AI plus people, not tools. Foundation Capital, after a year of studying such companies, finds that differentiation comes from **implementation**, that pre-sales and post-sales have merged (evaluations need real engineering), and that pricing is moving toward outcomes; forward deployed engineers are now "one of the most strategic assets" and must turn each engagement's quirks into configuration and reusable kits. General Catalyst's "AI-enabled roll-up" thesis buys traditional service firms (including an MSP, Titan/RFA) and adds AI so the same people serve more clients, targeting 30–40% margins. These are investor essays with promotional intent and self-reported portfolio figures, but they name concrete roles, gates and numbers.

## Detailed notes
**Foundation Capital, "Lessons from the first year".**
1. *Product differentiation comes from implementation.* FDEs used to be implementation consultants; now they are strategic. Each engagement starts with a "shadow-the-user" **discovery sprint** mapping every step, tool, hand-off and exception, including tribal knowledge (example: a Sierra engineer embedded two weeks in a Fortune 500 support team found a hidden VIP queue-jump rule). FDEs encode such quirks as **runtime-editable settings** (thresholds, allow-lists, YAML policies), not hard-coded logic. Patterns that work once (adapters, dashboards, migration scripts) become modules the next customer enables with a flag; a packaged change-data-capture "ingestion kit" cut later deployment time by about 70%. Harvey embeds "legal engineers" in Am Law 100 firms for weeks.
2. *The line between pre-sales and post-sales no longer exists.* AI proofs of concept need data ingestion, orchestration, prompt tuning and live validation, so cost of sale rises and a bad-fit prospect costs headcount hours. One healthcare portfolio company classifies deals as **"Below the Line"** (standard workflows, templated integrations) or **"Above the Line"** (custom systems that trigger a gating process and manual technical scoping). Clay puts practitioners on the sales team. Work does not end at go-live: "deploy and maintain" becomes "deploy and continuously re-engineer", and failed pilots forfeit weeks of implementation plus high token costs, which erode margins.
3. *Pricing aligns with outcomes.* Workflow-based pricing needs instrumentation; pure outcome pricing breaks when outcomes vary too much between customers, because the outcome depends on the customer's product. Harvey: about USD 1,000 per lawyer per year, renewals argued on hours saved.

**General Catalyst, "The Future of Services".**
- US services are USD 6T+ a year against a USD 370B software market; customers buy outcomes, not products.
- **AI-enabled roll-up / creation strategy:** back a founding team, build vertical AI, then acquire and run service businesses in that vertical. Targets: grow from single digits to 10–20% a year and double profit margins to 30–40% (a "Rule of 60").
- Portfolio claims: Titan (MSP) cut new-user onboarding "from weeks to minutes" so technicians move to higher-complexity work; Crescendo automates 80%+ of customer interactions and is taking acquired call centre PartnerHero's 200 customers to 60–65%+ gross margins; Long Lake 25–30% productivity gains and 18 acquisitions; Eudia pairs its platform with a 300+ person legal delivery team; Dwelly doubled EBITDA margins where fully deployed.
- **Founding team:** three capabilities: applied-AI technologists in the vertical, industry experts who know the legacy service business, and operators with M&A and integration experience.

**General Catalyst, "Our Investment in Titan".**
- Titan: an AI holding company building an "Augmented AI platform" for IT services, first acquiring RFA (an MSP). Aim: make technicians faster and more strategic rather than replace them; claimed potential of a 3x increase in net margins. US MSP market over USD 80B, global USD 300B, with labour as the largest cost. No technician ratios are given.

## Key quotes
1. "Now, forward-deployed engineers have become one of the most strategic assets in enterprise AI companies." (Foundation Capital, §1)
2. "The cost of evaluating a bad-fit customer is measured in headcount hours, not product clicks." (Foundation Capital, §2)
3. "Customers care about outcomes, not products." (General Catalyst, The Future of Services)
4. "empower the humans behind the screen with AI" (General Catalyst, Titan)
5. "potential to drive a 3x increase in net margins" (General Catalyst, Titan; a projection)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Fixed rules in the service, judgement in skills; client facts in config, not code (values 1, ADR-0004) | FDEs encode customer quirks as runtime-editable settings and YAML policies, not hard-coded logic | ✅ consistent pattern |
| Twistag moved from T&M to fixed scope and some outcome pricing (S-187) | Outcome pricing works only where the outcome is attributable and comparable across customers | ✅ consistent; adds the limit |

## Relevance to our framework
- **(a) Pattern:** (1) a **deal gate** at intake: standard ("below the line") engagements use packs and templates; custom ones ("above the line") trigger a gate and manual scoping by a senior person. (2) Every engagement's quirks become configuration, and every reusable piece becomes a kit the next client enables. (3) The founding team of an AI-enabled service firm covers three capabilities: applied AI, the client domain, and operations.
- **(b) Lightest adoption:** make the Readiness Assessment (vision §5) the gate: its readiness level decides "below the line" (A2/A4 on a ready app, pack defaults) vs "above the line" (needs senior scoping before any price). Keep client quirks in the client's `.factory/` policy and app `AGENTS.md`, never in pack code, which is already our rule. For first hires, cover the missing capability among applied AI (factory engineer), domain/client delivery (engagement lead), and operations (on-call, billing, procurement: Q16, Q18).
- **(c) Values:** serves *thin by default* and *the client owns it* (quirks as config in the client's repo). The roll-up margin claims strain *protect human attention* if read as "more clients per person" without a review budget; Foundation's warning that failed pilots burn weeks of senior time argues for the gate.
