# Choose Boring Technology (Dan McKinley) + MonolithFirst (Martin Fowler)

> **Source record**
> - **ID:** S-374
> - **Author / org:** Dan McKinley (ex-Etsy, Mailchimp) · Martin Fowler (Thoughtworks)
> - **Type:** article (two classic essays, recorded together because they answer the same greenfield question: what to start with)
> - **Date:** McKinley essay 2015-03-30 (talk version at boringtechnology.club, undated on the page) · Fowler 2015-06-03
> - **URL:** https://mcfunley.com/choose-boring-technology (+ talk version https://boringtechnology.club/) · https://martinfowler.com/bliki/MonolithFirst.html
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (both essays and the talk page)
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (copyrighted)

## Summary
Two short, widely cited essays that together form the default "start simple" position for a new product. McKinley argues that every company has a small budget of "innovation tokens" (about three), that boring means *well understood with known failure modes*, and that each added technology carries a long-lived operating cost for the whole organisation. Fowler argues that a new application should start as a monolith, because nobody yet knows whether the product is useful or where the stable boundaries are, and splitting later is cheaper than refactoring across services. Neither is about AI agents; both predate them. They matter for the factory because they give a principled, pre-AI rationale for a small, fixed set of stack packs, and they predict the same thing the agent-era evidence says (S-375, S-376): stable, well-known, low-churn stacks are cheaper to live with.

## Detailed notes

### McKinley, "Choose Boring Technology" (essay and talk)
- **Innovation tokens.** A company gets roughly three tokens to spend on new or unusual technology early on; spend them on what differentiates the business, not on infrastructure. The essay presents the count as an approximate model, not a rule.
- **Boring ≠ bad.** Boring technology is well understood: its capabilities and, crucially, its failure modes are known. New technology has more *unknown unknowns*.
- **The cost is in living with it.** Adding a tool is cheap; operating it for years (monitoring, upgrades, hiring, on-call knowledge) is the real cost. He models it as a graph of business problems to technical solutions: every extra solution adds a maintenance edge for the whole organisation.
- **Against per-team polyglot choices.** Letting each team pick its own datastore or language creates global costs and loses the benefits of a shared, well-maintained platform. Etsy example: activity feeds built on the existing Memcached rather than adding Redis; usage later grew about 20x without special attention because the shared stack was maintained by others.
- **How to add something new anyway:** make it a team conversation; first ask how to solve the problem without anything new; write down the awkward workarounds and compare them with the operating cost of the new thing; trial it in low-risk production; when it replaces something, commit to retiring the old system.
- **Mastery over novelty.** Every tool hurts at first; push through to mastery. Pick a small set of tools that covers the problem domain and get good at them.
- **Closing line (talk):** happiness comes from shipping.

### Fowler, "MonolithFirst" (bliki)
- **Observation:** almost all successful microservice systems started as a monolith that grew too big and was split; systems built as microservices from scratch often ran into serious trouble.
- **Why:** (1) YAGNI: early on you don't know whether the software is useful, so speed and feedback dominate, and microservices carry a "premium"; (2) stable service boundaries are hard to find early, and refactoring across services is much harder than inside one codebase; a monolith lets you discover the boundaries first; (3) it buys time to build the operational practices microservices need.
- **Strategies:** design a modular monolith and split along its seams (logical, but Fowler notes few success stories and many monoliths that are too tangled to split); peel services off at the edges; treat the first monolith as *sacrificial architecture* to get to market; or start with a couple of coarse services.
- **Counter-view acknowledged:** starting with services can suit teams that need to scale development across separate teams from day one, or replacement systems whose boundaries are already known. Fowler's own view: don't start with microservices unless you have reasonable experience building them. He flags that the evidence is still thin.

## Key quotes
- McKinley (talk): "Adding the technology is easy, living with it is hard."
- McKinley (talk): "Prefer technology that's well understood, with failure modes that are known."
- McKinley (essay): "Technology for its own sake is snake oil."
- Fowler: "you shouldn't start a new project with microservices"
- Fowler: "By building a monolith first, you can figure out what the right boundaries are"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none yet; Q29 is new) | — | — |

## Relevance to our framework
- **(a) Idea to first spec:** the spec template for a new product should include a short "innovation tokens" line: which (at most a few) unusual technologies the product genuinely needs, and why. Everything else defaults to the stack pack. This turns McKinley's team conversation into one reviewable line in the first spec.
- **(b) Stack and scaffold:** justifies offering a **small, fixed catalogue of stack packs** (one or two per ecosystem) rather than letting each new app choose freely; per-app polyglot choices impose factory-wide costs (skills, verify recipes, AMS runbooks). Default architecture for a new product is a **single deployable monolith** (modular inside), one database, one repo. A deviation from the pack is an explicit, human-approved decision recorded in the spec.
- **(c) First deploy and handover:** a monolith on a boring stack is what the normal lanes and AMS can maintain without bespoke knowledge; "retire the old thing when you add a new thing" maps to a rule that a stack-pack deviation must name its owner and exit plan before the app is marked onboarded.
