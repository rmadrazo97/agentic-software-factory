# r2 review: senior independent software consultant

Read as someone who sells engagements to small companies. Checked against vision, business, delivery, value, operator-model, cost.

## 1. Verdict

I would keep reading: the offer is honest and countable. I could not yet write a proposal from it, because handover, exit and what we owe when we fail are thinner here than in the designs.

## 2. Top 5 changes

1. **Handover is missing.** §6 names "exit checks" and never defines them. Add to §3 "The client owns it": "Handover is not a phase. From month one your people lead changes. Four checks confirm it: a client-led change, a teach-back, a period with you as primary, two named owners. They are a contract term; each side pays its own time." Pay for it by cutting the vendor table in §2 to its closing paragraph.
2. **§8 "Response".** A buyer asks "and if you miss it?" Replace with: "We acknowledge a factory fault within two working days, outside at most four closure weeks a year, announced 14 days ahead. Late: 5% credit per day, capped at 25%. No resolution time, no 24/7, no production on-call."
3. **§6 "exit is free"** says nothing under a month-to-month contract. Replace the cell with "The last month is credited". In §8 write: "Month to month. A price change gets one cycle's notice. Exit notice and what a pause costs are not yet set."
4. **§8 Evolve row.** "Review slot" and "unlimited queue behind" read as jargon plus hype. Replace: "Changes to your codebase. One slot is one factory pull request waiting on your reviewers at a time; the rest wait in the queue."
5. **§8 "Outside the fee, not yet priced".** An open list of unpriced extras is the first objection. Replace: "Quoted separately before work starts: cleanup campaigns, migrations, new features under Operate, fixed operating work. Legal work is not ours to give." Move "liability cap deferred" from §10 to here; buyers look for it beside the price.

## 3. Wrong or unsupported claims

- "within two working days" omits the closures condition (operator-model line 77).
- "legal work ... not yet priced": vision says "not ours to give".
- "pausable when the queue is empty": no design says what a pause costs or how it starts.
- "$10–200 a seat [30]": not in business §2; cite the source record or cut.
- Operate lists "fixes", while §6 keeps fixes in full review. Say fixes still wait on the client's reviewers.
- Rescue omits `AGENTS.md` (vision §8) and does not say whether its $5,000 is credited. The designs do not say either.
- The $2,000 guided scaffold session is priced in the designs and absent here.

## 4. Keep exactly as is

"**What the fee buys:** a person who writes your merge policy with you, runs and updates the factory, and answers for it. It does not replace your reviewers. We do not know yet what one slot yields per week."
