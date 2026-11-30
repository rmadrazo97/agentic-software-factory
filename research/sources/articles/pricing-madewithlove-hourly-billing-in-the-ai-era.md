# Pricing strategies in the era of AI: why hourly billing no longer works

> **Source record**
> - **ID:** S-527
> - **Author / org:** Mike Veerman, madewithlove (software engineering and technical consultancy; Belgian phone prefix, audit services named for Belgium and the Netherlands)
> - **Type:** article (consultancy blog)
> - **Date:** 2025-06-10
> - **URL:** https://madewithlove.com/blog/pricing-strategies-in-the-era-of-ai-why-hourly-billing-no-longer-works
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (through a fetch-tool summary of the whole post)
> - **Cited in:** —
> - **Agenda:** Q12, Q4
> - **Content policy:** notes only (copyrighted)

## Summary
A practitioner at a small European software consultancy works through what agents do to a time-and-materials business. If an AI-assisted developer finishes a 10-hour feature in 5, the agency earns half the revenue for the same value, **while paying the AI tool and token costs itself** (about $4 of tokens per agent hour, in the author's figure). He rejects higher hourly rates (buyers will not pay a premium for routine work), doubts a return to fixed-price projects (clients now expect agile, cheap change), and rejects simply selling more (capacity and overhead). He sees three plausible moves: **the client supplies and pays for the AI tools**, **T&M plus tokens itemised like a bill of materials** (with a margin, as an electrician marks up parts), and **value-based pricing**, extending the firm's existing **fixed monthly fee for fractional CTO work** to engineers, per feature or as a concierge service. It is one firm's reasoning, not data, but it is the clearest first-hand statement of the T&M squeeze on a small shop.

## Detailed notes
**The squeeze.** T&M assumes hours track value; agents break that. Halved hours mean sales must double to hold revenue. AI subscriptions (Cursor, OpenAI, CodeRabbit are named) and per-call tokens are real costs that today cannot be billed, so "AI tools make you pay for less revenue".

**Options weighed.**
1. *Raise hourly rates:* rejected; customers will not pay premium rates for routine work, and outsourcing waves showed a race to the bottom. A hypothetical $5,000 per productive hour is dismissed as unacceptable to clients.
2. *Fixed-price projects:* would capture the efficiency gain and cut risk, but clients have learned to expect agile flexibility, so a return is judged unlikely.
3. *Sell more:* doubling contracts brings capacity problems, more sales and account-management overhead, and harder feast-and-famine swings.
4. *Customer-provided AI tools:* likely; helps security, privacy and cost, but the agency loses its choice of tools and some ability to innovate.
5. *T&M plus tokens:* itemise token use on the invoice like a bill of materials, possibly with a margin.
6. *Value-based pricing:* favoured. The firm already sells CTO services for a fixed monthly fee; the author suggests the same for engineers, feature-based or as a concierge-style service. A Picasso anecdote: price the accumulated experience, not the minutes.

**Risks named.** Race to the bottom; shrinking billable hours; tool costs eating margin; demand swings; rising sales overhead; loss of tool choice when clients control the stack; security and privacy (which client-provided tools may ease); clients resisting fixed price.

## Key quotes
- "As an agency, AI tools make you pay for less revenue!"
- "Why would they continue working in a way that incentivises agencies to do more hours?"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Vision §2: traditional consulting scales linearly with hours; the consultant's attention is the bottleneck | Agrees that hours stop tracking value once agents do the work, and that selling more hits capacity limits | ✅ consistent |
| Model access: the client owns every model account; we do not resell or mark up | Names "customer-provided AI tools" as a likely industry move, with security, privacy and cost benefits and a loss of agency tool choice | ✅ consistent (one practitioner's view) |

## Relevance to our framework
Informs vision §2 and §5 (offer shapes), model access and Q12.
- **(a) Pattern:** small consultancies are leaving T&M for a **fixed monthly fee for senior judgement** (fractional CTO style), with **AI tools supplied by the client** or tokens itemised at cost. The firm's own fixed-fee CTO service is the precedent.
- **(b) Lightest adoption:** our two lines already match the two moves he sees: the client holds the model account (model access), and our fee is flat per period. Make the fee read as **"senior review and factory care per month"**, the judgement the author says clients pay for, and state on the proposal that tokens are on the client's account, never on our invoice. No new surface.
- **(c) Values:** serves *the client owns it* and *seams, not vendors* (the client's tools and accounts, our configuration). The author's named cost of client-held tools, losing tool choice, is the strain on us; our seam design (tiers mapped by configuration) is the answer, since we can propose a model change by pull request.
