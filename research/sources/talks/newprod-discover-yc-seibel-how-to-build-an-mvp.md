# How to build an MVP (Michael Seibel, YC Startup Library) + "YC's essential startup advice"

> **Source record**
> - **ID:** S-370
> - **Author / org:** Michael Seibel (Y Combinator Group Partner); Y Combinator (essential advice article)
> - **Type:** talk (video lecture with transcript on YC's library page) + article
> - **Date:** talk page created 2023-03-15 (YC library metadata; video length 1,013 s); essential-advice article created 2020-06-09 (library metadata)
> - **URL:** https://www.ycombinator.com/library/Io-how-to-build-an-mvp (transcript embedded in the page data) + https://www.ycombinator.com/library/4D-yc-s-essential-startup-advice
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full transcript of the talk and full article text read (slides and video not viewed; YouTube is blocked here). Seibel's earlier Startup School lecture "How to Plan an MVP" (2019) was **not** read; only its title and existence were seen.
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (copyrighted)

## Summary
YC's core advice for a new product is to **launch something minimal quickly, talk to users and iterate**, because you only start learning about users when a product is in front of them. Seibel's talk shows that famous MVPs (Airbnb, Justin.tv/Twitch, Stripe) were fast to build, had very limited functionality and appealed to a small set of users with an acute problem ("hair on fire"). His four tactics for building it fast map directly onto an agentic intake: **set a specific deadline** (two weeks to six weeks), **write the spec down**, **cut the spec** to what a desperate customer needs to start, and **don't fall in love with the MVP**. The essential-advice article adds "do things that don't scale", the **90/10 solution**, and picking one or two key metrics early.

## Detailed notes

### Talk: "How to build an MVP" (Seibel, 2023)
- **Midwit meme framing:** both the naive and the expert founder conclude "launch quickly and iterate"; the over-thinker does hundreds of surveys and interviews, fundraises for a year and hires before launching. The MVP is "just the best way to start the conversation" with users; it probably won't work at first.
- **Loop:** get a product out quickly, talk to initial customers, iterate so it helps them reach their goals, repeat. After three to six iterations the MVP will look very different.
- **Objections answered:** "minimum lovable" / "God-level products" thinking; fear that a bad first impression loses customers. Early adopters are used to products that don't work well; people who would leave after a breakage would never have tried a new product anyway. Fear should be examined ("is my company actually going to die?"), not acted on.
- **"Fake Steve Jobs":** even the iPhone shipped without an App Store, video or 3G; the version people remember is the third or fourth iteration.
- **Examples, with three common traits** (fast to build, very limited functionality, appealed to a small set of users):
  - Airbnb v1: no payments, no map view, airbeds only, only spun up in a city for a conference.
  - Justin.tv (later Twitch): one page, one streamer, expensive third-party CDN streaming.
  - Stripe v1 (not yet named Stripe; the auto-transcript renders its name as "slash debt slash payments"): tiny bank partner, accounts set up by manual paperwork nightly, almost no API features; good enough for early YC startups that only needed simple card payments.
- **Hair on fire:** sell a brick to someone whose hair is on fire and they will use it; target desperate customers first, leave the non-desperate for later.
- **Surveys are not a substitute:** customers are experts in their problem, not in its solution; only a product in front of them starts that conversation. Applies to enterprise software too.
- **How to build it fast (four tricks):**
  1. Give yourself a **very specific deadline** (he names two weeks, a month, or a month and a half).
  2. **Write down your spec**: list the five or ten features you think are required, so you build instead of re-debating.
  3. **Cut the spec**: for each item ask whether a truly desperate customer needs it to start.
  4. **Don't fall in love with your MVP**: fall in love with the user; the product will change.
- Close: better to have a hundred people love the product than a hundred thousand who kind of like it; doing things that don't scale and recruiting customers one at a time is fine.

### Article: "YC's essential startup advice" (YC Startup Library)
- Launch right away; a mediocre product launched early beats waiting for "perfect", provided it contains a "quantum of utility" that outweighs its warts.
- After launch, **do things that don't scale** (links Paul Graham): get the first customers by any means, including manual work (Airbnb founders photographing listings themselves).
- **90/10 solution** (Paul Buchheit): find the way to get 90% of the value for 10% of the effort; a 90% solution available now beats a 100% solution that takes ages.
- Most important early tasks: write code and talk to users; everything else (conferences, press, corp dev) is a distraction or "fake work".
- A small group of customers who love you beats a large group who kind of like you; you can and sometimes should fire customers.
- Pick **one or two key metrics** very early and choose work almost exclusively by its impact on them; do less, really well.
- Don't grow before product-market fit; mind unit economics; don't obsess over competitors ("startups die of suicide not murder").

## Key quotes
- "you'd only really start learning about your user when you put a product in front of them" (talk, opening)
- "Second, write down your spec." (talk, "how do you make sure you do it quickly")
- "does a truly desperate customer need that feature to start?" (talk, "cut that spec")
- "Don't fall in love with your MVP." (talk, tactic four)
- "look for the “90/10 solution”" (essential advice, attributed to Paul Buchheit)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief for Q29: "YC's MVP advice" | Launch fast, deadline, written-then-cut spec, early adopters with acute pain, iterate with users | ✅ confirmed (from the 2023 talk; the 2019 "How to Plan an MVP" talk was not read) |
| `docs/01-vision.md`: A1 Build offered as "Fixed-scope milestones from spec to production" | YC frames the first build as fixed deadline with a deliberately cut spec, followed by iteration; scope is the variable | ⚠️ differs in emphasis: fixed time, cut scope |

## Relevance to our framework
- **(a) Idea to first spec:** the discovery skill should end with a **one-page brief with a deadline, a short feature list, and a "cut" pass** where every item is challenged with "does a desperate first user need this to start?". It should also name the **target early adopter**, their acute problem, and **one or two success metrics**. This is lighter than a PRD and fits F-008's capped interview.
- **(b) Stack and scaffold:** YC's examples lean on existing infrastructure (a third-party CDN, a small bank partner, manual back-office steps). This supports choosing boring, proven services and doing things that don't scale (manual admin steps) rather than building internal tooling in v1.
- **(c) First deploy and handover:** "launch" is the point of the first slice, so the first deploy path must reach real users quickly (a production URL with analytics for the chosen metrics). After launch the work becomes an iterate loop driven by user feedback, which is exactly the normal evolve lane (A2); the handover can happen at first launch rather than after a "complete" v1.
