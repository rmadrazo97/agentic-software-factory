# Shape Up (Ryan Singer, 37signals): "Set Boundaries" (appetite), "Write the Pitch", "Place Your Bets" (new products: R&D, production and cleanup modes) and "Get One Piece Done"

> **Source record**
> - **ID:** S-368
> - **Author / org:** Ryan Singer, 37signals (Basecamp)
> - **Type:** article (book published free online; folder: `articles/`)
> - **Date:** unknown (book first published 2019; online edition page footer "Copyright ©1999-2026 37signals LLC"; the HEY example refers to a July 2020 launch, so the chapter text was revised after 2020)
> - **URL:** https://basecamp.com/shapeup (chapters read: https://basecamp.com/shapeup/1.2-chapter-03 "Set Boundaries", https://basecamp.com/shapeup/1.5-chapter-06 "Write the Pitch", https://basecamp.com/shapeup/2.3-chapter-09 "Place Your Bets", https://basecamp.com/shapeup/3.2-chapter-11 "Get One Piece Done"; table of contents)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the four chapters above were read in full (chapter 6 up to its worked examples; the embedded sketches and screenshots were not inspected). The other chapters and the appendices ("Adjust to Your Size", "How to Begin to Shape Up") were not read.
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (copyrighted, "All rights reserved")

## Summary
Shape Up is Basecamp's product process: senior people "shape" a raw idea into a bounded pitch, a betting table bets six-week cycles on pitches, and a small team builds it with fixed time and variable scope. For greenfield work the key chapter is "Place Your Bets", which says **new products are different**: they go through **R&D mode** (senior people spike to find the load-bearing architecture, no shipping expected), **production mode** (normal shaped cycles; "shipping" means merged to main) and **cleanup mode** (unstructured, at most two cycles, final-cut decisions), while still betting only one cycle at a time. The **appetite** (a time budget fixed before design: "small batch" 1–2 weeks or "big batch" 6 weeks) is the boundary that turns a raw idea into something shapeable, and the **pitch** (problem, appetite, solution, rabbit holes, no-gos) is the first written artefact. In building, teams should **integrate one vertical slice** to something demoable within about the first week.

## Detailed notes

### Chapter 3: Set Boundaries
- Shaping starts by setting boundaries; the conversation differs completely if people think it is a small tweak or a redesign. A conversation always starts from a **raw idea** (e.g. "customers are asking for group notifications").
- **Appetite** = how much time and attention the idea deserves, expressed as a time budget for a standard team. Two sizes: **Small Batch** (one designer plus one or two programmers for one or two weeks, batched into a six-week cycle) and **Big Batch** (same team, full six weeks). If six weeks is inconceivable, narrow the problem or break off a meaningful part that can be shaped to six weeks.
- **Fixed time, variable scope**: an appetite is the opposite of an estimate (estimates start with a design and end with a number; appetites start with a number and end with a design). The fixed time box later forces the team to separate core from peripheral.
- "Good" is relative to constraints; the appetite leads to different solutions (e.g. a flat textarea vs. a fully modelled set of columns).
- Default response to raw ideas: a soft "Interesting. Maybe some day." No backlog; too early to say yes or no.
- **Narrow down the problem**: ask "what's really going wrong?" rather than "what could we build?". Examples: a permissions request became a one-day warning on the archive action; the "calendar" request became "help me see free spaces", discovered by asking the customer *when* she wanted a calendar. If no specific pain point can be found, the appetite also limits how much research is worthwhile.
- **Grab-bags** ("redesign the Files section", anything labelled "2.0") are not projects; their "Files 2.0" project failed until split into smaller projects with their own appetites.
- Ready for the next step when there is a raw idea, an appetite and a narrow problem definition.

### Chapter 6: Write the Pitch
- The pitch presents a potential bet in a form the people who schedule work can judge. Five ingredients: **Problem** (raw idea or use case; best as a single specific story of why the status quo fails), **Appetite** (how much time, and how that constrains the solution), **Solution** (core elements, easy to grasp; sketches at the right abstraction), **Rabbit holes** (details called out to avoid trouble), **No-gos** (functionality or use cases deliberately excluded).
- Always present problem and solution together: a solution without a problem gives no test of fitness; a problem without a solution is "unshaped work" that pushes research down to the wrong level.
- The appetite in the pitch prevents unproductive debate; "it takes work and design insight to get to a simple idea that fits in a small time box".

### Chapter 9: Place Your Bets (existing vs. new products)
- **Existing products**: standard process (shape, bet, build, ship by end of cycle). Building on an existing product is like crafting furniture for a house already built.
- **New products** are like deciding where the walls and foundation go. Three phases unfold over multiple cycles, but they still bet only one cycle at a time:
  - **R&D mode**: the idea is "a theory or a glimmer"; much scrapwork; you learn what you want by building it. Three adjustments: bet the time on **spiking key pieces** rather than a well-shaped pitch; the **senior people are the team** (at Basecamp the CTO programs with the CEO/designer) because you cannot delegate what you don't know yet and early architectural decisions "define the 'holes' that future features fit into"; and **no shipping is expected**, the aim is to commit to "load-bearing structure" (main code and UI decisions). Continue cycle by cycle.
  - **Production mode**: once the most important architectural decisions are settled and the product does the few essential things that define it, others can contribute. Formal shaping, betting and building again; multiple teams in parallel possible. Because there are no customers yet, **"shipping" means merging into the main codebase** and expecting not to touch it again; features can still be cut before launch.
  - **Cleanup mode**: last phase before launch, no shaping, no team boundaries, leadership at the helm, work merged continuously in small bites; discipline to work only on must-haves; **should not last longer than two cycles**. Leadership makes "final cut" decisions; a smaller V1 surface means less to support and maintain.
- Example: HEY spent about a year in R&D mode with three senior people, about a year in production mode with all teams, then two cycles of cleanup, cutting the feature set significantly before the July 2020 launch. Each bet was placed one cycle at a time.
- A grey-area example: Hill Charts, an experimental feature on an existing product, was framed like a production-mode bet on a new product (usable internally first, a second cycle needed before customers).
- Questions at the betting table: does the problem matter, is the appetite right, is the solution attractive, is this the right time, are the right people available.

### Chapter 11: Get One Piece Done
- Teams should not create a master plan that only comes together at the end ("Lots of things are done but nothing is really done"). Aim for something tangible and demoable "in the first week or so" by **integrating vertically on one small slice** rather than horizontal layers.
- Case study (clients in projects): the designer picked the central visibility toggle; the programmer wired it to save state on all content types; about three days in it was demoed and called done.
- Programmers need not wait for design (the pitch gives enough to start back-end modelling); affordances come before pixel-perfect screens; program just enough for the next step; start in the middle (the core, novel part).

## Key quotes
- "Estimates start with a design and end with a number. Appetites start with a number and end with a design." (ch. 3)
- "We have to learn what we want by building it." (ch. 9, R&D mode)
- "The aim is to spike, not to ship." (ch. 9, R&D mode)
- "Shipping means merging into the main codebase and expecting not to touch it again." (ch. 9, production mode)
- "Cleanup shouldn't last longer than two cycles." (ch. 9, cleanup mode)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| `docs/01-vision.md`: A1 Build (greenfield) is sold as "Fixed-scope milestones from spec to production" | Shape Up argues the opposite for scope: fix the time (appetite), let scope vary; for a new product the first cycles cannot be reliably shaped at all (R&D mode) | ⚠️ differs: a fixed-time / variable-scope framing is the practitioner norm for new products |
| F-008: spec depth must scale with the request (routes Direct/Brief/Spec/Program) | Appetite sizes work before design (small batch 1–2 weeks, big batch 6 weeks), and grab-bags must be split | ✅ consistent (appetite is a time-based sizing axis that F-008 does not have) |

## Relevance to our framework
- **(a) Idea to first spec:** adopt the **pitch** as the first greenfield artefact: problem (one concrete story), appetite, solution sketch, rabbit holes, no-gos. It is one page and maps directly onto F-008's "Brief"/"Spec" routes, adding the missing **appetite** field. Make "narrow the problem" (ask *when* the need arose) an interview prompt in the discovery skill.
- **(b) Stack and scaffold:** R&D mode says the first cycle's job is to settle **load-bearing structure** (main code and UI decisions) with the most senior people, not to ship features. For the factory, that is the stack-pack choice plus a spike, made with the accountable human closely in the loop (interactive lane, not autonomous).
- **(c) First deploy and handover:** the three modes give a clean handover rule: once the load-bearing decisions are settled ("production mode"), work can be delegated to normal lanes, and "shipped" means merged to main. Integrate **one vertical slice** demoable in about a week. Cap pre-launch "cleanup" at a fixed budget. Bet one cycle at a time instead of a fixed-scope contract.
