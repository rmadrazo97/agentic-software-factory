# Outcome-based pricing for AI agents (+ "Outcomemaxxing")

> **Source record**
> - **ID:** S-504
> - **Author / org:** Elliot Greenwald, Sierra
> - **Type:** article (two company blog posts)
> - **Date:** 2024-12-10 (first post); 2026-06-03 ("Outcomemaxxing")
> - **URL:** https://sierra.ai/blog/outcome-based-pricing-for-ai-agents · https://sierra.ai/blog/outcomemaxxing
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (both pages downloaded as text; quotes checked). Neither post gives prices, contract mechanics or how an outcome is verified; Sierra's contracts are not public.
> - **Cited in:** —
> - **Agenda:** Q15
> - **Content policy:** notes only (copyrighted)

## Summary
Sierra, the best-known outcome-priced agent company, argues that agents that complete work should be paid per result, not per seat or per token. Its 2024 post defines the model (paid only when a task is completed; unresolved and, in most cases, escalated conversations are free; criteria agreed upfront) and admits a blended fallback where outcomes are not clean (routing or greeter conversations billed per conversation). The 2026 follow-up is more candid: outcome pricing is harder **operationally, contractually and in accounting** than seats or usage, and it **only works when the software is highly autonomous and the result is cleanly attributable**; otherwise "you'll get into an endless debate". It places pricing models on a 2×2 of agency × attribution (crediting Madhavan Ramanujam's *Charging for Intelligence*). For an agent factory this is the clearest primary statement of **when** a per-outcome fee is honest and when it is not.

## Detailed notes

### "Outcome-based pricing for AI agents" (2024-12-10)
- **Lineage:** seat-based SaaS → consumption pricing → outcome pricing. Outcome pricing varies with usage like consumption, but is tied to business impact.
- **Example outcomes:** a resolved support conversation, a saved cancellation, an upsell or cross-sell; by analogy, online marketing's pay-per-conversion.
- **Not charged:** unresolved conversations "in most cases"; escalated cases "in most cases".
- **Predictability claim:** Sierra provides "clear, agreed-upon criteria for each outcome upfront".
- **Complex vs simple outcomes** are treated differently (a quick answer vs a case that would need a 20-minute L2 call); no prices are given.
- **Blended pricing** where outcomes do not fit: routing or greeter-style interactions are billed per conversation regardless of outcome.
- **Incentive argument:** seat-priced CX vendors have a conflict, because effective AI reduces seats; Sierra has no seat pricing. A table rates potential for wasted spend: high for fixed/seat, medium for consumption, low for outcome.
- Sierra keeps optimising agents after deployment, which it says the pricing rewards.

### "Outcomemaxxing" (2026-06-03)
- **Market context (author's figures):** since December 2024 the S&P 500 is up about 30% while WCLD (a cloud/SaaS ETF) is down about 15%; the author calls this the "Saaspocalypse".
- **Lesson 1:** outcome pricing "rewires your company": sales, product, support and marketing all answer to delivering the result; failure shows up directly in attrition and margin.
- **Lesson 2:** it is more complex than seat or consumption pricing; "People telling you it's simple are selling something."
- **Condition:** high autonomy and high attribution. If the work is not autonomous, you sell a tool, priced by usage or seat. If the outcome cannot be attributed cleanly, endless debate.
- **2×2 (agency × attribution):** seat SaaS (low agency, fuzzy attribution); API/infrastructure usage pricing (high agency, low attribution); hybrid seats + metered consumption (Cursor as example); outcome pricing (high agency, high attribution), where Sierra sits but "not dogmatic", using consumption-style pricing where it fits.
- **Incentives:** seats and consumption tie a vendor to a product surface; outcomes leave the method free (model, architecture, whether a person is in the loop).
- **Margin argument:** raw intelligence cost will fall and compute-priced software will compress with it; outcomes keep their value, so the vendor is "beholden to their future success" rather than the customer being beholden to the vendor's margin.
- **Candour:** "We don't claim to have this all figured out"; new issues or edge cases every quarter.
- Not covered: contract clauses, dispute handling, verification method, minimums or caps.

## Key quotes
1. "With outcome-based pricing, Sierra gets paid only when we complete a task for you." (2024 post)
2. "We provide clear, agreed-upon criteria for each outcome upfront, ensuring transparency and predictability in your billing." (2024 post)
3. "It only works where the software is highly autonomous and highly attributable." (Outcomemaxxing, lessons)
4. "If the outcome can't be cleanly attributed to the software, you'll get into an endless debate." (Outcomemaxxing, lessons)
5. "We don't claim to have this all figured out." (Outcomemaxxing, closing)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Vision §5: A2 Evolve "throughput subscription (features/fixes per month)"; A4 Operate "monthly retainer with SLOs" | Outcome fees fit only autonomous, attributable work; where people share the work (our client merges and reviews every change), attribution is shared | ⚠️ A per-outcome fee for A2 would fail Sierra's own test; a throughput subscription with a counting rule fits better |
| Delivery: the client leads changes and runs the "Needs you" queue from month one | Sierra says that once a person is in the loop, the vendor is selling a tool, priced by usage or seat | ✅ consistent: our work is shared, so attribution claims must be modest |

## Relevance to our framework
- **(a) Pattern:** **price on outcomes only where the work is autonomous and attributable; otherwise blend** (usage or a fixed fee for the rest) and agree each outcome's criteria in writing before the month starts.
- **(b) Lightest adoption:** keep offers as fixed monthly fees plus pass-through model spend at cost (the client's own key, per model-access). If an outcome element is ever added, limit it to a lane where the factory runs unattended and the result is checkable without debate (e.g. A4 dependency updates merged and not reverted), and write its counting rule into the engagement's `HANDOVER.md`-style file before the month starts. Never price "features shipped" per unit: client people co-author them.
- **(c) Values:** serves **9 The client owns it** (criteria in writing, in their repo) and **8 Protect human attention** (no monthly argument about attribution). A pure outcome fee would strain **7 Everyone builds**, because client contributors' work would blur what we are paid for.
