# What are Forward Deployed Engineers, and why are they so in demand?

> **Source record**
> - **ID:** S-450
> - **Author / org:** Gergely Orosz, *The Pragmatic Engineer* newsletter (with input from Colin Jarvis, Head of Forward Deployed Engineering at OpenAI; Leo Mehr, Director of Engineering heading FDE at Ramp; Anjor Kanekar, ex-Palantir FDE)
> - **Type:** article (newsletter deep dive)
> - **Date:** 2025-08-12 (update notes on the page dated 2025-08-13 and 2025-08-14; made free to read later)
> - **URL:** https://newsletter.pragmaticengineer.com/p/forward-deployed-engineers
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (article body; reader comments only partly shown)
> - **Cited in:** —
> - **Agenda:** Q32
> - **Content policy:** notes only (copyrighted)

## Summary
The most detailed practitioner account of the forward deployed engineer (FDE) role: an engineer who embeds with one customer, writes code on the customer's infrastructure and turns field work back into product. It traces the role from Palantir ("Delta") to OpenAI and Ramp, with team sizes, structure and operating principles. Two points matter most for a small factory operator: FDE teams are deliberately kept small and selective (OpenAI went from 2 to 10+ FDEs and refused to make FDE a "mass market service"), and the best teams have an explicit rule to generalize field work into the core platform instead of growing a custom "tentacle" per customer.

## Detailed notes
**1. What an FDE is.** A software engineer who works directly with customers, often onsite, building on the customer's systems and data; distinct from a solutions engineer (pre-sales, demos) and a solutions architect (designs, often on anonymized or offline data). The author proposes three types: Palantir-style FDEs at traditional enterprises; AI "agent engineers" at AI vendors (OpenAI, Sierra); FDEs at B2B scaleups who also contribute to the core product (Ramp).

**2. Origins at Palantir.** Created in the early 2010s and named "Delta". Palantir's framing: a Delta's focus is "one customer, many capabilities"; a regular developer's is "one capability, many customers". Until about 2016 Palantir had more FDEs than regular software engineers; after Foundry launched in 2016, many FDEs moved back into core engineering, bringing field experience into the product. Palantir expects around 25% of FDE time onsite and hires FDEs with as little as one year post-college. Palantir's job ads compare FDE responsibility to a startup CTO's.

**3. OpenAI.** The FDE team started with 2 engineers in early 2025 and grew to 10+ across 8 cities on 3 continents, led by Colin Jarvis (joined 2022 as a solutions architect). Engagement shape: a couple of days onsite to scope; then agree evals and validation criteria; then delivery with a few days a week onsite and most building at OpenAI offices. Knowledge loops: biweekly sharing with Research, fortnightly readouts with Product, an internal "FDE field notes" Slack channel, quarterly bootcamps. A voice call-centre engagement fed changes into the Realtime API; the FDE and solutions-architecture teams contribute to the Agents SDK. OpenAI chose customers that push its research direction rather than offering FDEs broadly.

**4. Ramp.** FDE started in 2023 with a founding engineer; 2 engineers when Leo Mehr joined (March 2024); about 15 at writing, planned to grow to about 20. Organized in **pods**: an experienced lead (4–15 years) mentors more junior teammates; new grads pair with senior and staff FDEs. About 6 of the ~15 were former founders. Four operating principles: *Always Be Scoping*; *Generalize our work* (avoid one-off builds per customer, because a core platform with many "tentacles" becomes a maintenance burden); *Do more*; *We win when our customers win*. Example: a per-diem reimbursement abstraction built for one defence customer is now used by others. FDEs join some sales meetings.

**5. Why now.** FDE job listings reportedly up about 4x in 12 months (Lenny's Newsletter, cited); a16z called it the hottest job in tech. AI companies have models but must find the application layer inside each enterprise.

**6. FDE vs SE vs agent engineer.** Sierra's "agent engineer" is described as nearly identical to an AI-focused FDE. Commure estimates up to 50% onsite time.

**7. Careers.** Ramp uses the normal software-engineering ladder for FDEs and expects tenure of about 2–4 years. Ex-Palantir FDEs went on to lead product orgs, verticals and large accounts, or to found companies. Pay (Levels.fyi examples) roughly mirrors software-engineer bands.

## Key quotes
1. "a Delta's focus is "one customer, many capabilities"." (Origins)
2. "In the end, we decided not to treat FDEs like a 'mass market service'." (OpenAI section, Colin Jarvis)
3. "Generalize our work. Avoiding building one-off things for every single customer" (Ramp operating principles)
4. "The team is organized into "pods": an experienced lead works with and mentors more junior teammates." (Ramp, team structure)
5. "around 25% of FDEs' time to be spent onsite with customers" (Palantir expectations)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Cognition splits teams into 2–3 engineer pods (S-013) | Ramp independently uses pods (one experienced lead plus juniors) for customer-facing engineering | ✅ consistent pattern (different company) |
| Product engineers vs factory engineers (S-003, S-004) | Palantir's Dev ("one capability, many customers") vs Delta ("one customer, many capabilities") is the same split, applied to customer work | ✅ consistent pattern |
| Mastra runs a "Custom Factory" programme with forward-deployed engineers (S-042, search result only) | Not covered | — |

## Relevance to our framework
- **(a) Pattern:** two engineer roles with one feedback rule. A field role owns one client end to end (Delta / FDE); a core role owns one capability for all clients (Dev / Warp's factory engineer). The field role must generalize: Ramp's "avoid tentacles" principle, OpenAI's research/product readouts. Teams grow from 2 and stay selective about which clients get them.
- **(b) Lightest adoption:** in Line A, name one **client lead** per client (the Delta role: scope, `.factory/` tuning, review routing) and keep pack work as the **core** role, even when one person holds both at first. Add one rule to the Method: field changes to a client's local skills go upstream as a sanitized pack pull request or are marked client-specific, never forked silently (matches vision §4 "cross-client learning flows only through sanitized, generic pack improvements"). Ramp's pods suggest the first hire after the founder is an experienced lead who can later mentor, not a junior.
- **(c) Values:** serves *thin by default* and *borrow proven parts* (no client-only forks), and *the client owns it* (field work lands in the client's repo first). Strains *protect human attention*: 25–50% onsite time per FDE is expensive, so for us presence should be through the doors (chat, digest), not travel.
