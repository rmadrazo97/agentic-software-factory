# The Final Bottleneck (+ Gergely Orosz, "New trend: programming by kicking off parallel AI agents")

> **Source record**
> - **ID:** S-566
> - **Author / org:** Armin Ronacher (lucumr.pocoo.org) + Gergely Orosz (The Pragmatic Engineer)
> - **Type:** article (folder: `articles/`)
> - **Date:** 2026-02-13 (Ronacher); 2025-10-30 (Orosz)
> - **URL:** https://lucumr.pocoo.org/2026/2/13/the-final-bottleneck/ + https://blog.pragmaticengineer.com/new-trend-programming-by-kicking-off-parallel-ai-agents/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (both)
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted)

## Summary
Ronacher frames agent-driven development as a queueing problem: when input grows faster than review throughput, the queue overflows, and the only honest responses are backpressure and load shedding (his examples: OpenClaw with more than 2,500 open PRs; the Pi project auto-closing PRs from untrusted contributors). People increasingly no longer know what code is in their own codebase and cannot keep up with the pace they created. Because machines cannot be accountable, a human must still understand what ships, so the human stays the bottleneck. Orosz's earlier piece reports the parallel-agents trend (Anthropic engineers, Willison), suggests senior engineers who already juggle reviews and interruptions are "naturals" at it, and quotes Ronacher saying he kicks off parallel agents less than he used to because his mind can only review so much.

## Detailed notes
**Ronacher, "The Final Bottleneck".**
- Historically writing code was slower than reviewing it, though queues hid this. Now people tell him they do not know what code is in their own codebase.
- "If we make the bathtub bigger, overflow disappears" is a false belief; if input outpaces throughput the failure accumulates; backpressure and load shedding are what keep a system operable. Out-of-date PRs become unmergeable and their creators lose motivation.
- Private conversations repeat a second sentence after the excitement: people are confused about how to keep up with the pace they created. He sees this in AI-adjacent open source and in "AI-first" company teams.
- History (textile industry, shipping, programming languages): removing one bottleneck moves it downstream.
- Option 1, throttle inflow (Pi auto-closes PRs unless the person is trusted, takes "OSS vacations"). Option 2, give in: machines review machine code so humans only see pre-reviewed work, and humans "rubber stamp in the morning"; he finds this unappealing and compares it to factory responsibility for cloth.
- Conclusion: as long as he carries responsibility and is accountable he remains the bottleneck; it is not the final bottleneck because society will demand that someone takes responsibility.

**Orosz, "New trend: programming by kicking off parallel AI agents" (from The Pulse #149).**
- Reports Anthropic engineer Sid Bidasaria running several agents during an interview, and Willison's post (S-562).
- Contrasts the flow-state model of productivity with the tech lead's interrupt-driven day; suggests senior+ engineers may be naturals because they already hold parallel workstreams in their head, review across 2 to 5 workstreams, handle interruptions, delegate, and write well. So far he has only heard of senior+ engineers using parallel agents successfully.
- Ronacher's quote: he kicks off parallel agents less than he used to because there is only so much his mind can review.
- Open question he poses: will parallel agents make engineers more productive or only feel more productive; more issues may slip through and more iterations may cancel the gains.
- His own practice with agents: tests in every side project, small well-explained tasks, every third or fourth task a refactor, tracking what the agent does, and doing small edits by hand to stay aware of the codebase.

## Key quotes
- "if input grows faster than throughput, you have an accumulating failure." (Ronacher, You Are Here)
- "people are also confused about how to keep up with the pace they themselves created." (Ronacher, You Are Here)
- "When one part of the pipeline becomes dramatically faster, you need to throttle input." (Ronacher, Giving Up?)
- "I sometimes kick off parallel agents, but not as much as I used to do." (Ronacher quoted by Orosz)
- "So far, the only people I’ve heard are using parallel agents successfully are senior+ engineers." (Orosz)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003 / I-010: autonomous queues sized to review capacity (`maxOpenPRs`) | Ronacher: backpressure and load shedding are the only things that keep an overloaded review queue operable; throttle input | ✅ confirmed (argument, not data) |
| F-003: an agent cannot be held accountable; every item has an accountable human | Ronacher: machines cannot carry responsibility, so a human must understand what ships | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** *backpressure at the review queue*: when PRs arrive faster than people can review them, stop admitting new work rather than growing the queue; stale PRs are waste. Also: parallel orchestration is a senior skill, so the default for less experienced contributors should be fewer concurrent sessions.
- **(b) Lightest adoption:** extend the existing `maxOpenPRs` backpressure from autonomous lanes to the *person*: when a person's own open, unreviewed `session` PRs reach the limit, `factory start` still opens (doors stay open) but prints the count and suggests finishing review first; autonomous lanes already queue. Auto-close (load shedding) for PRs that go stale is already implied by "cancelled into the digest" patterns in the cost design and can reuse that.
- **(c) Values:** serves *protect human attention* (8) and the Tensions rule "Autonomy vs attention: attention wins". A per-level default (fewer sessions for Propose/Build contributors) fits *everyone builds* (7), where the contributor's level limits how far work goes alone.
