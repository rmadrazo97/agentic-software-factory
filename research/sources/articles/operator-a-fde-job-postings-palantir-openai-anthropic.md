# Forward deployed engineering job postings: Palantir (Delta), OpenAI (FDE, Deployment Lead, FDE Manager) and Anthropic (FDE, FDE Manager)

> **Source record**
> - **ID:** S-451
> - **Author / org:** Palantir, OpenAI and Anthropic (official job postings)
> - **Type:** article (primary company documents: job postings read through each company's public job-board API)
> - **Date:** Palantir FDSE London posting (Lever, team "Delta"), live 2026-11-30; OpenAI "Forward Deployed Software Engineer - NYC" (published 2025-12-10), "Deployment Lead, FDE - NYC" (2026-09-23), "Manager, Forward Deployed Engineering - NYC" (2026-09-23); Anthropic "Forward Deployed Engineer" Munich (first published 2026-08-17) and "Manager, Forward Deployed Engineering" New York (first published 2026-02-05)
> - **URL:** https://jobs.lever.co/palantir/5168e8fd-fec1-4fea-b7a1-81bdaea65850 · https://jobs.ashbyhq.com/openai/533c0fc9-b773-476d-9f96-a0528efbab0e · https://jobs.ashbyhq.com/openai/7bdd4df4-b53d-4442-a116-69be7d9d4b1f · https://jobs.ashbyhq.com/openai/5bbc43df-558a-4e4b-a0cf-83f185c664d7 · https://job-boards.greenhouse.io/anthropic/jobs/5391016008 · https://job-boards.greenhouse.io/anthropic/jobs/5099753008 (read via api.lever.co, api.ashbyhq.com and boards-api.greenhouse.io)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (all six postings). Postings change often; these are snapshots
> - **Cited in:** —
> - **Agenda:** Q32
> - **Content policy:** notes only (copyrighted)

## Summary
Job postings are the most direct primary evidence of how frontier AI companies staff customer delivery. Read together, they show a consistent **three-role structure** around each strategic customer: a builder (FDE), a delivery owner (OpenAI "Deployment Lead", Anthropic "Engagement Manager") and a commercial owner (account director / account team), with an FDE Manager who staffs engagements across a portfolio and turns one-off wins into playbooks, starter repositories and templates. Every posting makes **codifying field work back into product** an explicit duty. On 2026-11-30, OpenAI's board listed 40 postings with "Forward Deployed" in the title.

## Detailed notes
**Palantir, Forward Deployed Software Engineer (team "Delta", London).**
- Ethos: FDE as "a radical commitment to the outcome"; Palantir says it pioneered embedding engineers with customers.
- Work in "small, high-trust teams" and own projects end to end, from the first customer conversation to shipping; build custom applications and LLM workflows for one customer's reality; own stakeholder relationships from users to executives.
- 25–50% travel. Bar: 6+ months of relevant post-college experience; secure-development practice (access controls, permissions, privacy) is a stated requirement.

**OpenAI, Forward Deployed Software Engineer (NYC).**
- Team mission: turn research breakthroughs into production systems, "at the intersection of customer delivery and core platform development".
- Works with customers *and* OpenAI FDEs; designs abstractions that then scale speed and quality across all FDE engagements.
- Works alongside Sales, Solutions Engineering, Solutions Architects and Customer Success on the same account. Prepares scopes of work and plans for both proof-of-concept and production; codes side by side on the customer's infrastructure; contributes to an internal knowledge base. 7+ years full-stack; ex-founders a plus; up to 50% travel.

**OpenAI, Deployment Lead, FDE (NYC/SF).**
- Leads strategic engagements "from the first executive conversation through production and adoption", alongside the account director.
- Turns discovery into a **phased proposal** with each side's commitments, what phase one must prove, and when to expand.
- Owns value cases: impact hypotheses, baselines, KPIs, pre/post measurement reported to executive sponsors.
- Owns the technical delivery plan across several workstreams (milestones, dependencies, acceptance criteria) and change management.
- Measured on impact first, then delivery reliability (milestones hit), **operating leverage (patterns reused across deployments)**, judgement and product impact. 7+ years customer-facing delivery leadership; sector expertise expected.

**OpenAI, Manager, Forward Deployed Engineering (NYC).**
- Leads a team of FDEs and owns technical and business outcomes end to end; codifies what works into tools, playbooks and roadmap inputs.
- Must "define how we staff and support field teams that can scale without added complexity". Measured by how consistently the team ships, the signal delivered to Research and Product, and how durable the team and delivery model prove. 10+ years, 2+ managing FDE or customer-facing engineers.

**Anthropic, Forward Deployed Engineer (Applied AI, Munich).**
- Embeds with strategic customers to ship production applications on Claude; described as one of the "founding FDEs" shaping the forward-deployed motion.
- Named deliverables: **MCP servers, sub-agents and agent skills** used in production workflows; white-glove deployment support for Anthropic products.
- Must identify and codify repeatable deployment patterns and feed them to Product and Engineering. 8+ years in a technical customer-facing role (former technical founders encouraged); 25–50% travel.

**Anthropic, Manager, Forward Deployed Engineering (New York).**
- First FDE manager; a "player-coach role with a strong bias toward leadership".
- Works "hand-in-hand with **Engagement Managers** who own delivery logistics and stakeholder management", while the manager owns code quality and the team's technical growth.
- Staffs and oversees engagements "across your team's portfolio", making allocation decisions that balance customer needs, team development and business priorities.
- Joins pre-sales to qualify engagements, scope work and inform statements of work; reviews architectures and code the FDEs produce.
- Builds "repeatable playbooks, starter repositories, integration templates, and an internal knowledge base"; sets OKRs tied to customer outcomes; runs standups, retros and engagement reviews. 10+ years, 2+ years people management in a services/FDE organization; 25–50% travel; USD 320k–405k.

## Key quotes
1. "Forward Deployed Engineering is a radical commitment to the outcome." (Palantir FDSE posting)
2. "Define how we staff and support field teams that can scale without added complexity" (OpenAI, Manager FDE)
3. "Turn those choices into a phased proposal defining each side's commitments, what phase one must prove, and when to expand." (OpenAI, Deployment Lead)
4. "Deliver technical artifacts for customers like MCP servers, sub-agents, and agent skills that will be used in production workflows." (Anthropic FDE)
5. "Build repeatable playbooks, starter repositories, integration templates, and an internal knowledge base that captures what your team learns in the field." (Anthropic, Manager FDE)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| OpenAI's FDE team grew from 2 to 10+ (S-450, Aug 2025) | 40 FDE-titled postings open on OpenAI's board on 2026-11-30, including managers in NYC, London, Munich and Tokyo | ✅ consistent; the function has kept growing since S-450 |
| Every work item has an accountable human and an executing agent (F-003) | At engagement level, the same split: Engagement Manager / Deployment Lead owns delivery and stakeholders; FDE builds | ✅ consistent pattern |

## Relevance to our framework
- **(a) Pattern:** per client, split **delivery ownership** (Deployment Lead / Engagement Manager: scope, phased proposal, value case, stakeholders) from **building** (FDE), with a manager who staffs a *portfolio* of engagements and owns the playbooks, starter repos and templates. The FDE's deliverables at Anthropic (MCP servers, sub-agents, skills) are exactly what our packs contain.
- **(b) Lightest adoption:** define two hats in the Method, not two hires: **engagement lead** (owns the client's "Needs you" queue, review windows, the weekly heartbeat from F-005 and the value case) and **factory engineer** (tunes the client's `.factory/`, writes local skills, promotes generic ones to packs). A solo operator wears both; the first hire takes the one the founder is weaker at. Borrow OpenAI's phased proposal ("what phase one must prove, and when to expand") for the Readiness Assessment's output. Measure the role on operating leverage (how many pack items a client reused) as OpenAI does.
- **(c) Values:** serves *borrow proven parts* (packs are the playbooks/starter repos) and *the client owns it* (deliverables land as skills and MCP servers in the client's repo). Serves *protect human attention* only if the engagement lead, not the builder, is the single human channel to the client. Strains *thin by default* if we copy the three-role structure before we have clients; one person can hold all three at first.
