# When agent pricing units move: Cursor "Clarifying our pricing" (July 2025), Replit "Effort-Based Pricing Recap" (July 2025) and The Register on Replit Agent 3 bills (September 2025), with ICONIQ "2026 State of AI: The Builder's Economy" on pricing-model mix

> **Source record**
> - **ID:** S-526
> - **Author / org:** Michael Truell (Anysphere/Cursor); the Replit Team; Iain Thomson (The Register); ICONIQ Growth (venture investor, survey report)
> - **Type:** article (two vendor blog posts, one news report, one investor survey report page)
> - **Date:** Cursor 2025-07-04; Replit 2025-07-12 (updated 2025-07-14); The Register 2025-09-18; ICONIQ report published July 2026 (survey Q2 2026, compared with Q4 2025)
> - **URL:** https://cursor.com/blog/june-2025-pricing (+ https://replit.com/blog/effort-based-pricing-recap, https://www.theregister.com/2025/09/18/replit_agent3_pricing/, https://iconiq.com/growth/reports/state-of-ai-2026)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: the four pages were read through a fetch-tool summary. ICONIQ's full report PDF was not read; only the report page, which gives no exact subscription or hybrid share. Replit's original June 2025 announcement and Cursor's 2025-06-16 post (as originally worded) were not read
> - **Cited in:** —
> - **Agenda:** Q4, Q12
> - **Content policy:** notes only (copyrighted)

## Summary
Two well-known agent products changed their billing unit in mid-2025 from a **flat per-request or per-checkpoint price to a price that tracks model effort**, and both had to apologise and refund. Cursor moved Pro from 500 requests a month to **$20 of frontier-model usage at API rates**, called the limit "rate limits", left "unlimited" ambiguous, and refunded surprise bills from 16 June to 4 July 2025. Replit moved from **$0.25 per checkpoint** to effort-based checkpoints (some $0.06, some over $1), admitted it "can end up being more expensive over the lifetime of a project", gave a $10 credit, and two months later users reported weekly bills near **$1,000** against $180–200 a month before. Both say the change was needed because **hard tasks cost about ten times easy ones**. ICONIQ's 2026 survey shows the market moving that way anyway: consumption-based pricing used by **42%** (35% six months earlier), outcome-based **23%** (18%), with companies blending 1.7 models on average.

## Detailed notes

### Cursor, "Clarifying our pricing" (2025-07-04)
- Timeline: 2025-06-16 new Pro plan and Ultra tier (Teams unchanged); 2025-06-30 post and pricing page edited for clarity; 2025-07-04 apology.
- **Old unit:** 500 requests a month for external models, Sonnet counted as two. **New unit:** unlimited Tab and "Auto" model; **$20 a month of frontier-model usage at API rates**, then buy more **at cost** or set a spend limit.
- Reason given: newer models use far more tokens on long tasks; the hardest requests can cost roughly ten times as much as simple ones (paraphrased). By median token use, $20 covers about 225 Sonnet 4, 550 Gemini or 650 GPT-4.1 requests; most Pro users do not exhaust it.
- **What went wrong (Cursor's own list):** did not make clear that "unlimited" applied only to Auto; called the usage limit "rate limits", which was not intuitive; rollout surprised users.
- Remedies: **full refund of unexpected usage between 16 June and 4 July**; dashboard now shows nearness to limits; promise of advance notice and clearer docs for future changes.

### Replit, "Effort-Based Pricing Recap" (2025-07-12)
- Rollout: new users 2025-06-18, everyone 2025-07-02. **Old:** flat $0.25 per checkpoint, big tasks split into several. **New:** at most one checkpoint per request, priced by compute and model use; simple ones as low as $0.06, some over $1.
- Replit says the **median** price rose only slightly, but outliers matter: large projects and long chats send the whole context, so small edits there cost more; chat costs are added to the next checkpoint; the agent sometimes edited code when the user only wanted an explanation; a $0.75 charge is harder to read than $0.25 even when it covers more work.
- A billing bug on 2025-07-11 overcharged about 6% of paying users (refunded). A $10 credit went to active users; a double-digit efficiency gain was passed on.
- Planned fixes: cheaper chat modes, separating chat from changes, clearer checkpoint explanations.

### The Register, "Replit's latest update is infuriating customers with surprise cost overruns" (2025-09-18)
- After Agent 3 launched (2025-09-10): one user reports about $1,000 in a week vs $180–200 a month before for similar work; another lost $70 in one night, $20 for a single redesign prompt, and projected a 20× monthly rise. **Edits to existing projects** were the worst (about $2–4 each), while long new-app tasks were $4–6. Users also reported unrequested changes (authentication altered, interfaces redesigned). Replit had not replied by publication.

### ICONIQ, "2026 State of AI: The Builder's Economy" (July 2026)
- About 300 software-company executives, Q2 2026 vs Q4 2025; 87% North America.
- Subscription still the most common model; **consumption-based 35% → 42%**, **outcome-based 18% → 23%** in six months; 1.7 models blended on average.
- AI product gross margin about 45% (2025), projected 53% (2026) and 59% (2027); inference's share of cost rises from beta to general availability.
- Anecdote: an agentic workflow budgeted at **$0.10 per run exceeded $1.50** as agents retried. Token counts are called a poor success metric because they distort behaviour.

## Key quotes
- "Our recent pricing changes for individual plans were not communicated clearly, and we take full responsibility." (Cursor)
- "Effort-Based pricing can end up being more expensive over the lifetime of a project." (Replit recap)
- "With Effort-Based Pricing, the cost to the user and the cost to Replit are aligned and proportional." (Replit recap)
- "On average, companies are blending 1.7 pricing models." (ICONIQ)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Cost design: every run has a hard dollar cap; "Failed and discarded runs are still cost" | Replit's and Cursor's bills shocked users precisely where effort varied (long contexts, retries, edits to old projects); ICONIQ's retry anecdote shows 15× overrun on a run budget | ✅ consistent (supports caps and counting failed runs) |
| Value owner question 2: "Any per-unit price at all? If so, the unit is cost's accepted change" | Both vendors' units (request, checkpoint) were effort units, not accepted outcomes; users objected most when they paid for work they did not ask for or keep | ✅ consistent (supports an accepted-change unit over an effort unit) |
| S-411: agent products moved to metered usage at roughly API rates | Cursor's July 2025 change is an early instance of this move | ✅ confirmed |

## Relevance to our framework
Informs the cost design, value owner question 2, model access and Q12.
- **(a) Pattern:** pricing on an **effort unit** (request, checkpoint, token) passes model variance straight to the buyer, and the bills that hurt are the ones on **brownfield edits and long contexts**, exactly our launch work. Both vendors had to refund. Outcome units are growing (23%) but still a minority.
- **(b) Lightest adoption:** never put an effort unit on our invoice. Our fee is flat (or per accepted change, if the owner chooses a unit); model spend sits on the **client's own account** (model access) under the **monthly cap the client merges** (cost design). Any pricing change ships as a dated notice with one cycle's warning, the lesson both vendors learned. No new surface.
- **(c) Values:** serves *the client owns it* (the model bill is visible in the client's own console) and *safe by structure* (caps fail closed rather than surprise). The strain is commercial: if the client pays models directly, a costly run is still the client's money, so the cost design's per-run cap and the value note's "spend against reference" line are what keep trust.
