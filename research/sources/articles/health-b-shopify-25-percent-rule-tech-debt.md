# The 25 Percent Rule for Tackling Technical Debt

> **Source record**
> - **ID:** S-406
> - **Author / org:** John DeWyze, Staff Developer, Shopify (Shopify Engineering blog; byline shown as "J D")
> - **Type:** article (company engineering blog post)
> - **Date:** 2023-02-16
> - **URL:** https://shopify.engineering/technical-debt-25-percent-rule
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read
> - **Cited in:** —
> - **Agenda:** Q30
> - **Content policy:** notes only (copyrighted)

## Summary
A Shopify staff engineer proposes budgeting **25% of engineering time** for technical debt, split by the debt's time horizon rather than as one lump number: 10% for "daily debt" (tidying the code you are already working in), 10% for "weekly debt" (team-level cards for side discoveries kept out of the current PR), and 5% for "monthly and yearly debt" (planning time to decide whether big refactors or rewrites are worth doing at all). The argument is that a single 5% or 10% figure mixes kinds of debt that need different amounts of time and different handling. It is a personal practitioner proposal on a company blog, not a measured company policy, and it reports no outcome data. It matters here as the clearest public statement of a split debt budget with a rule for what goes in the current PR versus a separate one.

## Detailed notes

### Four kinds of debt, by horizon
- **Yearly debt (rewrites):** conversations ending in "only a rewrite will do". Sometimes true, sometimes a Ship-of-Theseus replacement is better. Often not debt at all but the result of growth or a changed market; calling it debt wrongly implies a past mistake. Some systems do not need to be "Google scale".
- **Monthly debt (new projects):** problems that need a small team for months (e.g. stabilising a surprisingly successful prototype). Needs a case to senior leaders: weigh cost and benefit, assign people with clear goals, or consciously accept the trade-off.
- **Weekly debt (new cards):** side effects of current work, such as a cleaner way to do something that could also refactor adjacent code. **Including it in the current PR "would make review very distracting"**, so it becomes a card for the sprint (or backlog), worked on by anyone, not necessarily the discoverer. Leaving it creates two code paths to maintain.
- **Daily debt (tidying):** the chances to improve the code you are reading, e.g. extracting a few well-named methods after struggling to understand it. Done within the current PR when small.

### Why debt is not fixed
- Fear of wasting time under shipping pressure; lumped percentages ("5%? 10%?") do not fit the different kinds.
- Refactoring is boring and under-recognised compared with launches; less confident engineers doubt it is worth their time.

### The 25 percent rule
- **10% daily** (about four hours a week): engineers are explicitly allowed and encouraged to improve code they are already working in, not to hunt for bad code elsewhere. Framed as enshrining refactoring in the team ethos, not extra time.
- **10% weekly:** a team-level budget; e.g. four people's four hours (16 hours) may become one person spending two days on a card or two, which protects the others' momentum.
- **5% monthly and yearly:** about two hour-long meetings a week for the intellectual work of understanding and prioritising large debt, including deciding that something does not need to be done at all. Not time to do the work itself.
- Closing argument: fixing debt is mostly culture (examples, celebrating refactors, judging when good enough is enough), not carving out time for big fixes.

## Key quotes
1. "including those changes in our current PR would make review very distracting and isn't necessary to ship our changes." (Weekly Debt)
2. "We should spend ten percent of our time (four hours a week) making the code we're working in better." (Ten Percent for Daily Debt)
3. "it's not going searching for random bad code to fix." (Ten Percent for Daily Debt)
4. "It may sound like a lot, but anything less does not allow for the various types of debt to all be addressed." (The 25 Percent Rule)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| The task brief's "20% rule" for tech-debt budgets | This source proposes 25% (10/10/5), not 20%; it also argues against a single lump percentage | ⚠️ differs: cite 25% split by horizon, and do not attribute a "20% rule" to Shopify |
| F-003 / I-010: review budget as the WIP limit | The post budgets engineer time, not review time; it does not address review capacity | ❌ not in source |
| Agent requests: findings on an open PR stay on it; other findings are raised, not acted on [S-279] | Side discoveries become separate cards rather than growing the current PR; small tidying of code being touched stays in the PR | ✅ consistent (human-practice analogue) |

## Relevance to our framework
- **(a) Pattern:** a **debt budget split by horizon**, plus a scope rule: tidy what you touch inside the current change; anything bigger becomes a separate small item; large debt gets only decision time until someone makes the case.
- **(b) Lightest adoption:** two defaults, no new kind. (1) In the `implementer`'s skills: tidying is allowed only in files the change already touches and must stay a small share of the diff; anything else is a `raise` (keeps feature PRs reviewable). (2) A per-client policy number, cleanup share of the review budget (e.g. cleanup PRs may use at most a stated fraction of `maxOpenPRs`), so maintenance and cleanup lanes cannot crowd out feature review or be starved by it. The client chooses the number; we ship a default and cite this source as one practitioner's 25%, not a benchmark.
- **(c) Values:** serves *protect human attention* (side changes kept out of the PR under review) and *the client owns it* (the budget is the client's policy, in their repo). Strains *thin by default* only if the share becomes a new ceiling; it could instead be a documented default for `maxOpenPRs` per trigger, if such a per-trigger limit already exists or is needed for S-405's WIP-of-1 rule.
