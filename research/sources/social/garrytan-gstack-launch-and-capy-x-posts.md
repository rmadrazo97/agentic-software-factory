# Garry Tan on X: the gstack launch thread (March 2026) and the Capy "software factory" posts (Sept–Oct 2026)

> **Source record**
> - **ID:** S-060
> - **Author / org:** Garry Tan (@garrytan), President & CEO of Y Combinator
> - **Type:** social post (two short X threads plus related single posts)
> - **Date:** 2026-03-12 (launch thread); 2026-09-15, 2026-09-23 and 2026-10-27 (Capy posts)
> - **URL:** Launch thread: https://x.com/garrytan/status/2032014570118922347 → replies …2032014572396425569, …2032014574757789992, …2032014576557179044; quote-post https://x.com/garrytan/status/2032020478811095300. Capy posts: https://x.com/garrytan/status/2099964487667454097, https://x.com/garrytan/status/2102834280980459694 (+ replies …2102836168157192586, …2102896035874156873), https://x.com/garrytan/status/2115193524152860771 (+ reply …2115210866962624810). All read through `https://api.fxtwitter.com/garrytan/status/<id>`.
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial. Read: the text of every post listed and three attached images (the launch README screenshot; the screenshot of the Capy agent's summary on the 2026-09-23 post; the "860 pull requests merged in 27 days" card). Not read: replies by other people, two images on the 2026-09-23 replies, and the contribution-graph image on the 2026-10-27 post. Garry Tan has no separate long-form announcement (blog post or X article) that we could find. The repo's `docs/why-gstack.md` (recorded in S-058) is his long-form explanation.
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted); posts are short, so quotes are kept to fragments

## Summary
These are Garry Tan's own posts introducing gstack and, six months later, describing the agent factory he moved it onto. The March launch thread presents gstack as his "*exact* skill setup" and gives a one-line day-in-the-life: start with a plan, hone it with two skills, let Claude Code one-shot it, and use a CLI browser tool for QA. With that he claims "almost 100 PR's in the last 7 days". The September–October posts describe moving from "raw Codex/Claude Code via Conductor" to Capy, a cloud agent platform with **Captains** running "10 to 20 subagents at all times". He reports at least a 4× speed-up and 860 merged PRs in 27 days across three repos. Together they show one person's progression from *parallel local sessions he drives* to a *controller-led crew he only approves*, which is the human-hours → autonomous-factory spectrum in Q9.

## Detailed notes

### Launch thread, 2026-03-12 (about 1.01M views and 6.6K likes on the first post at retrieval)
1. **08:43 UTC:** he has been "having such an amazing time with Claude Code" that he wants people to have his "*exact* skill setup": "Introducing gstack", installable by pasting a short text into Claude Code. The attached image is the original README: "gstack turns Claude Code from one generic assistant into a team of specialists you can summon on demand", with six skills at launch: `/plan-ceo-review` (Founder/CEO: find the 10-star product inside the request), `/plan-eng-review` (eng manager/tech lead), `/review` (paranoid staff engineer: bugs that pass CI but blow up in production), `/ship` (release engineer: "for a ready branch, not for deciding what to build"), `/browse` (QA engineer: logs in, clicks through, screenshots), `/retro` (engineering manager: commit history, work patterns and shipping velocity for the week). A "Without gstack" list says the agent takes requests literally and never asks if you're building the right thing, "Review my PR" gives inconsistent depth, and you still do QA by hand.
2. **Reply:** "Here's a day in the life of how I use Claude code to crush almost 100 PR's in the last 7 days": he starts with a plan, uses two different skills to hone it, Claude Code "can usually one-shot from there", and the "huge unlock I built today" is `/browse` using Playwright via a CLI, not MCP.
3. **Reply:** he is "sort of still in awe how simple this is and how well it works."
4. **Reply:** gstack is at github.com/garrytan/gstack, open source and MIT; one paste installs it locally and "a 2nd one to install it in your repo for your teammates."
5. **Quote-post (09:06 UTC):** "I just open sourced my whole Claude Code setup here."
- Context: the thread replies to his own post from earlier that day saying "MCP sucks honestly" (it eats context, needs toggling, auth is bad). He had vibe-coded a ~100-line CLI wrapper for Playwright in 30 minutes, and it "worked 100x better."
- Note: `/office-hours` was **not** among the six launch skills; it was added later (it is the documented entry point in today's README, S-058).

### Capy posts, Sept–Oct 2026
- **2026-09-15:** he had just started using @capydotai with GStack/GBrain "on some fix waves on outstanding issues/PRs", and it did what would have taken a day with raw Codex/Claude Code "in about half as much time, using the same frontier models."
- **2026-09-23:** using Capy "daily on all my GStack/GBrain PRs" and going "at least 4x faster" than "raw Codex/Claude Code via Conductor". The attached screenshot is the agent's own summary of one PR: parallel agents in isolated workspaces consolidated into one PR; long-running builds and CI with evidence attached (it proved that the merged tree matched the tree that passed 25,090 tests); "durable coordination across pauses and callbacks" so the human didn't have to "babysit every run"; and full GitHub follow-through (contributor credit, issue clean-up). It ends with gstack supplying "the engineering discipline", Capy the agents, environment, continuity and GitHub integration, and "You kept the important decisions, including approval of additional validation and the merge itself." Replies: Capy "out of box does far far better parallelization, workflow, and automatic coordination than almost anything I've seen so far"; "Bigger fixes, better test coverage, more issues resolved and faster."
- **2026-10-27:** "The @capydotai software factory renormalization of your GitHub contribution colors is real". His PRs are "hot and heavy with Capy Captains (10 to 20 subagents running at all times on GStack and GBrain)". He quotes another user (@_arjun) saying Capy lets him "stay on top of 5-10+ things going on in parallel." A follow-up image ("What did my Capy software factory do on the greenest days?") is a card headed **"860 pull requests merged in 27 days"** (481 gbrain, 246 gstack, 133 gbrain-evals) in October 2026. On the top day, Oct 26 (45 PRs merged), "The agent factory ships itself": `/captain` ("run a whole crew of coding agents from one controller"), `/ship`'s review loop converging, the merge queue requiring a `/ship` receipt, and weekly tagged releases on a stable channel.

## Key quotes
1. "I wanted you to be able to have my *exact* skill setup" (2026-03-12, launch post)
2. "I start with a plan, I use 2 different skills to hone it, CC can usually one-shot from there" (2026-03-12, thread reply)
3. "I'm going at least 4x faster than I was when just using raw Codex/Claude Code via Conductor." (2026-09-23)
4. "Capy Captains (10 to 20 subagents running at all times on GStack and GBrain)" (2026-10-27)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q9 (one person running many agents; moving from interactive to autonomous) | New topic for our docs: a dated first-hand path from ~10–15 Conductor sessions he drives to 10–20 always-on subagents under Captains | new topic |
| F-001 §4 principle 1 "Governed, not dark" | The agent summary he posted says the human "kept the important decisions, including approval of additional validation and the merge itself" | ✅ consistent (this is the agent's own words, which he shared) |

## Relevance to our framework
- **Human working hours → autonomous development.** These posts show one operator moving between modes over six months: in March he drives each session himself (plan → two review skills → one-shot → browser QA); by October the factory runs continuously and he answers approvals. Our framework should support both ends for the *same person*, and let work move between them (a human-started sprint handed to the autonomous crew; a crew asking the human).
- **Throughput claims to treat carefully.** "~100 PRs in 7 days", "4× faster" and "860 PRs in 27 days" are self-reported, mostly on his own tooling repos. S-059 adds the caveats: smaller PRs and longer PR lead time.
- **Pattern: decisions stay human.** Even in the most autonomous setup he describes, the shared agent summary keeps validation approvals and the merge with the human; S-059 documents how that is shaped (one-word answers relayed by a Captain).
- **Context.** He publicly promotes Capy, a third-party product, so treat comparisons with other tools as a user's endorsement, not a benchmark.
