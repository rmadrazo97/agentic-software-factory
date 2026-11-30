# Walking skeleton and tracer bullets: Cockburn's definition (via Ward's Wiki), Hunt & Thomas on tracer bullets vs. prototypes (Artima), and Gojko Adzic's "skeleton on crutches"

> **Source record**
> - **ID:** S-369
> - **Author / org:** Alistair Cockburn (definition, quoted on Ward's Wiki); Andy Hunt and Dave Thomas interviewed by Bill Venners (Artima); Gojko Adzic
> - **Type:** article (three short web texts on one idea; folder: `articles/`)
> - **Date:** Ward's Wiki page last edited 2008-08-22; Artima interview 2003-04-21; Adzic post 2014-06-09
> - **URL:** https://wiki.c2.com/?WalkingSkeleton (read via the wiki's JSON endpoint http://c2.com/wiki/remodel/pages/WalkingSkeleton) + https://www.artima.com/articles/tracer-bullets-and-prototypes + https://gojko.net/2014/06/09/forget-the-walking-skeleton-put-it-on-crutches/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the three web texts were read in full. Cockburn's original page (alistair.cockburn.us, now 404) and *Crystal Clear*, Freeman & Pryce's *Growing Object-Oriented Software, Guided by Tests* ch. 4 "Kick-Starting the Test-Driven Cycle" (the old mockobjects.com draft URL now serves unrelated content; web.archive.org was unreachable), and *The Pragmatic Programmer*'s "Tracer Bullets" topic were **not** read. Cockburn's definition is taken from its verbatim quotation on Ward's Wiki and in Adzic's post (both match).
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (copyrighted)

## Summary
A **walking skeleton** (Cockburn) is a tiny implementation of the system that performs one small end-to-end function and links together the main architectural components, so architecture and functionality can then grow in parallel. Hunt and Thomas's **tracer bullets** are the same move framed as feedback: build a skeleton application with "one thin line of execution" from UI to database, then add one use case at a time and adjust aim; they contrast this with **prototypes**, which explore one question and are thrown away. Adzic argues that with continuous delivery you can go thinner still: ship the user-facing part first on **"crutches"** (hosted services such as S3, a forms tool, Stripe, Heroku, analytics) and replace the back-end behind it later. Together they define how small the first greenfield slice should be and what it must already include.

## Detailed notes

### Cockburn's definition (quoted on Ward's Wiki, page edited 2008)
- Definition, quoted from Cockburn's (now offline) page: a tiny implementation that performs a small end-to-end function; it need not use the final architecture but should link the main architectural components; architecture and functionality then evolve in parallel.
- The wiki notes it is a pattern to **kick-start test-driven development** (pointing to the GOOS draft chapter "kickstarting TDD") and is also mentioned in *The Pragmatic Programmer*.
- A contributor clarifies it is a technique to kick-start a project in general, whatever the process.
- Walking skeleton vs. **spike**: the skeleton spans the full range of architecture types (e.g. part of the database, the data-access layer, some business logic, one data-entry form) but little functionality; a spike checks one component or feasibility and is studied then thrown away.

### Hunt & Thomas, "Tracer Bullets and Prototypes" (Artima, part VIII of an interview series, 2003)
- Origin of the metaphor: artillery computed from firing tables vs. tracer rounds that show where shots land so you can adjust in real time. The software analogue of the firing table is specifying everything up front and hoping the output hits the target.
- Tracer bullets: produce something very early that can be given to the user to see how close you are, then adjust aim; small iterations; "it all comes down to feedback".
- Up-front specification is still right where the target does not move (they cite space-shuttle-style fixed requirements), but delivery itself changes users' perception of requirements, so most targets move.
- **Skeleton application**: one thin line of execution end to end, even a "Hello, world!"-level function that goes from UI through business logic to a database (their example: store a checkbox value as a Boolean). Then add one feature per use case, end to end each time. Code is easiest to change early, when requirements are most volatile.
- **Prototypes** are for learning one specific aspect (an interface, an algorithm, a performance question, e.g. can the database take 10,000 transactions an hour). They are throwaway; it is inappropriate to over-engineer them; "like a town in a western movie", all facade.

### Adzic, "Forget the walking skeleton – put it on crutches" (2014)
- Builds on Cockburn and on Dan North's "dancing skeleton" (a skeleton plus an interface for developers to experiment on the target architecture).
- With continuous delivery, aim for an even thinner slice that **delivers value first** and builds the architecture later: ship a user-facing piece on a simpler back-end, then iteratively connect it to the target platform ("put it on crutches and ship out").
- Examples: a customer report built on Google Analytics events in two hours (the real one took weeks); a document uploader saving from the browser straight to Amazon S3 in an hour; registration and payments via JotForm with no database, kept in production for three months because it was good enough.
- Benefits: early value and early validation by real use (users paying for the JotForm skeleton validated the business and revealed unexpected things people would pay for).
- How: deliver the user-facing part as close to final as possible on a simplistic architecture; skip any back-end component that slows delivery; then replace the back-end with as few UI changes as possible (multi-version if the UI must change).
- Favourite crutches: AWS storage, databases, queues and pre-signed URLs; JotForm-style form processors; Stripe; Google Analytics as a reporting front-end; Heroku. If policy forbids remote services, use simple on-site components (a bank team served reports from plain text files with Unix tools until production database access was approved, then swapped the back-end unnoticed).

## Key quotes
- "A Walking Skeleton is a tiny implementation of the system that performs a small end-to-end function." (Cockburn, quoted on Ward's Wiki and by Adzic)
- "Whatever the skeleton application does, it does end to end, skeletally thin." (Andy Hunt, Artima, "Starting with a Skeleton Application")
- "Prototypes are designed to be thrown away." (Dave Thomas, Artima, "Building Prototypes")
- "don't worry about making the skeleton walk, put it on crutches and ship out" (Adzic)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief for Q29: walking skeleton / tracer bullet attributed to "Freeman & Pryce, Pragmatic Programmer" | The term walking skeleton is Cockburn's (Crystal Clear); GOOS uses it to kick-start TDD and *The Pragmatic Programmer* names the related idea "tracer bullets" (per Ward's Wiki and the Artima interview) | ⚠️ attribution: cite Cockburn for the term; Freeman & Pryce and Hunt & Thomas for the TDD and feedback framings. GOOS text itself not read |

## Relevance to our framework
- **(a) Idea to first spec:** the first spec should name **one end-to-end user function** the skeleton will perform (Hunt's "checkbox into the database" level), plus what is explicitly a throwaway prototype vs. kept tracer code, so agents don't polish prototypes or throw away the skeleton.
- **(b) Stack and scaffold:** the scaffold step's definition of done is a walking skeleton: every main architectural component of the chosen stack pack linked once (UI, logic, database, auth), with a test that drives it end to end. Adzic's "crutches" match the owner's rule to reuse proven services: hosted auth, Stripe, managed storage and forms are legitimate first back-ends, to be replaced only when needed.
- **(c) First deploy and handover:** the skeleton must be **automatically built, deployed and tested** from day one (this is how secondary pages seen in search results paraphrase GOOS; the book was not read, so treat it as unverified). That pipeline is exactly what the normal lanes need, so "skeleton deployed with green CI" is a natural handover gate into `core:onboard`. Subsequent features are added one use case at a time, which maps onto ordinary work items.
