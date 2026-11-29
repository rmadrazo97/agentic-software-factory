# Why Software Factories Fail (or: harness engineering is not enough)

> **Source record**
> - **ID:** S-078
> - **Author / org:** Dex Horthy (HumanLayer)
> - **Type:** article (long-form essay in a GitHub repo; written version of his AI Engineer World's Fair 2026 keynote)
> - **Date:** 2026-07-23 (date of the HN submission by the author; the file itself carries no date and the GitHub commit history was not retrievable)
> - **URL:** https://github.com/humanlayer/advanced-context-engineering-for-coding-agents/blob/main/wsff.md (raw text via raw.githubusercontent.com; HN discussion: https://news.ycombinator.com/item?id=49023019, 394 points, 272 comments)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (full Markdown text. Embedded images, animations and the linked "where does the time go" side quest were not opened. HN thread read via the Algolia API, top-level comments and first-level replies)
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted; the repository declares no license)

## Summary
A first-hand failure story of a **lights-off factory**: in July 2025 HumanLayer went "full lights-off" (humans read only specs and tickets; background agents did all small and medium work). Within months they hit incidents the agents could not solve, had to dig into code nobody had read for three months, and by about the third such incident in November rewrote the system by hand. Horthy argues the cause is structural: models are trained with fast pass/fail verifiers that never penalise eroding maintainability, so more harness, loops and review bots raise the floor but not the ceiling. His prescription is to "turn the lights back on": humans stay in the loop for product review, system architecture, program design and vertical slices, with an **author-opt-in pre-review** of specs by the person who will review the PR. Roughly 40% of tasks are still one-shot. The essay also traces how the agentic factory moves the bottleneck to review, and then queues incidents and user feedback into the factory.

## Detailed notes

**Framing ("i guess we doin loops now")**
- The prevailing narrative (StrongDM's lights-off factory, OpenAI's harness engineering/Symphony): you are the bottleneck, models are good enough, code is free, ship more.
- Signals it is going badly: outages from coding-agent mishaps; Matt Pocock on codebases falling apart; Faros AI report (Horthy calls it a correlation signal, not proof): more and longer review comments, more PRs merged with no review, incidents and bugs per developer up.
- Disclosure: author sells tools in the human/agent collaboration space.
- Brownfield arrives fast: an agent-built codebase starts to struggle after roughly three to six months.

**History: the 2022 factory → the agentic factory → lights-off**
- 2022 factory loop: people decide → tracker (Linear/Jira as a state machine) → someone grabs a ticket → PR with checks and human review → ship → monitoring (pages an engineer at 3am) → user complaints back into the tracker. Teams front-loaded alignment (planning, architecture) to reduce rework and review time.
- Agentic factory (Ramp, Stripe, WorkOS, Brex cited as ~75% agent-written code): "someone builds" becomes "an agent builds". Build drops to minutes/hours; **review stays hours/days, so review is the bottleneck**. Add agentic review and agentic regression testing; review is faster but still the bottleneck.
- Then **route incidents into the factory** (instead of a 3am page, wake up to a PR that may already fix it) and **route user feedback into the factory**. The job reduces to: how much can you stuff into the queue, and how fast can you review and test what comes out?
- Lights-off (term credited to Dan Shapiro; StrongDM implementation): drop human code review; invest instead in testing, sandboxes/orchestration, automated review, monitoring, rollout, user-feedback signals. The only remaining question is how much to put in the queue.

**"We tried this"**
- July 2025: full lights-off; read only specs and tickets; background agents for all small/medium work.
- Eventually an issue too gnarly for the agent, even with deep research and many reproduction attempts. You must dig into a codebase you stopped reading months ago, while the site is down and users are angry.
- First time: ~two weeks in "claude spaghetti", accepted as worth the velocity. By about the third time (November) they decided a rewrite was easier; his cofounder spent two weeks hand-writing the patterns.

**Why: no penalty for bad design in RL**
- Claude Code's success attributed to RL inside the harness. RL loops need fast verifiers (tests pass/fail in seconds). Benchmarks like SWE-bench Multilingual reward only FAIL_TO_PASS/PASS_TO_PASS; nothing penalises eroded maintainability ("shotgun surgery"), whose cost shows up weeks or months later.
- Models got much better at one-off problems, not at improving codebase quality over time (his judgement; he states there are no good benchmarks for this). Efforts pointed the right way: SWE-Marathon, DeepSWE, Cognition's Frontier Code (quality rules, judge model). Review agents "raise the floor" but don't move the ceiling.

**"Turning the lights back on": where humans stay in the loop**
- Put human code review back and front-load alignment with AI help, in four phases: **product review** (problem, success measure, rough HTML mockups), **system architecture** (sequence diagrams, contracts, schemas), **program design** (call-stack trees, file-tree diffs, types/signatures), **vertical slices** (tracer bullets, not horizontal DB→API→UI plans).
- **Author-opt-in reviews:** to save review time, pick the person who would review the PR and walk the product/tech specs with them first (async via doc comments).
- Rough distribution: ~40% of tasks one-shot or with 1–2 rounds of light feedback; medium tasks get a single combined plan; large tasks get all phases. He sends a model to do 1–3 slices at a time and reviews as he goes.
- "You don't have too many PRs. You have too many bad PRs." A PR needing 20% rework (he estimates AI one-shots trend toward 50%) is an intellectual and emotional burden on submitter and reviewer.
- Theory of constraints: embrace constraints and move 2–3x faster safely, rather than chase 10–100x. Closing advice: learn the constraints, optimise within them, seek leverage, read the code.

**HN discussion (49023019), main viewpoints**
- PR review UX/load is the sore point; some want review to group changes by theme and importance; others say agents are poor at "authoring for review" (too-large changes touching unrelated code).
- Radical alternatives: one commenter says their agent already reviews as them and policies enforcing human review are futile, so review the working software (instant demos) instead of code; another says the best teams discuss design while working, automate nitpicks, enforce "don't break the build" and rollback, and skip PR gates.
- "Codebase zones": a solid core plus decoupled modules where agents may run freely because blast radius is contained (author agrees); critics note cross-cutting concerns break this.
- Disputes over whether models improved enough since 2025 to invalidate the July 2025 experiment. A StrongDM AI Lab member clarified their Weather Report updates about monthly; a former employee noted StrongDM was sold and the CTO moved on.

## Key quotes
1. "Next you might route incidents into the factory. Instead of paging someone at 3am, they wake up to a PR that maybe already fixes it." (The agentic software factory)
2. "In July 2025 we went full lights-off. Just read the specs and the tickets, background agents for all the small/medium stuff, the whole thing." (We tried this)
3. "By the ~third time in november, we decided it would be easier to rewrite from scratch" (We tried this)
4. "If you wanna save time during review, you pick the person who would review the PR, and run through the product/tech specs with them before you get to the coding part" (System architecture)
5. "You don't have too many PRs. You have too many bad PRs." (You probably feel like you have too many pull requests)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 1 / docs/01-vision "No dark factory" | First-hand account of a lights-off factory failing within ~4 months and requiring a hand rewrite; recommends human review back in the loop | ✅ confirmed |
| S-002 notes: "Why Software Factories Fail" was "not anti-factory" | The essay argues lights-off fails, not that factories fail; it keeps agentic review, incident and feedback routing | ✅ consistent |
| S-002 notes cite a "Feros" study (30% PRs unreviewed) | Essay names it as Faros AI's "AI acceleration whiplash" report (+31.3% PRs skip review, per its image alt text) and calls it a correlation signal | ✅ clarifies the name (Faros AI) |

## Relevance to our framework
- **Autonomous dev:** the strongest first-hand evidence against a fully lights-off mode for long-lived client code; supports our governed ladder. Shows the typical end-state of an always-on factory: two queues feeding it (incidents and user feedback) and review as the throughput limit.
- **AMS:** "route incidents into the factory, wake up to a fix PR" is the AMS pattern; the failure story shows AMS needs humans who still understand the code for the gnarly incidents.
- **Human hours:** defines where human time goes in a factory: product review, architecture, program design, slicing, and **pre-review alignment with the eventual reviewer**. Adoptable: a task-size routing rule (~40% one-shot, medium = one plan doc, large = all phases); "reviewer joins at spec time" to cut review cost; "codebase zones" where autonomy is allowed.
