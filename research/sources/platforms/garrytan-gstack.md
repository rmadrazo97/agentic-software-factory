# gstack (garrytan/gstack): Garry Tan's open-source Claude Code skill pack and "software factory"

> **Source record**
> - **ID:** S-058
> - **Author / org:** Garry Tan (President & CEO, Y Combinator) and contributors
> - **Type:** platform/repository
> - **Date:** first public release 2026-03-12 (launch post, see S-060). Read at version 1.104.5.0, main commit `e4a69b0` of 2026-11-29.
> - **URL:** https://github.com/garrytan/gstack (read through a shallow `git clone`; files read: `README.md`, `docs/why-gstack.md`, `office-hours/SKILL.md.tmpl`, `office-hours/sections/phase-2a-startup-diagnostic.md`, the headings and handoff part of `office-hours/sections/design-and-handoff.md`, `docs/unattended.md` (first section), `docs/owner-answers.md` (first section), `docs/working-across-agent-systems.md`, `LICENSE`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the files listed. Not read: most of the other ~60 skills, `ETHOS.md`, `ARCHITECTURE.md`, `docs/skills.md`. The GitHub API was not reachable from this session, so star and fork counts were not checked. The crew/Captain material is recorded separately in S-059.
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes plus short quotes (license: MIT, © 2026 Garry Tan; quoting is permitted)

## Summary
gstack is a set of Markdown slash-command skills (plus helper binaries) that turns Claude Code, and about a dozen other coding agents, into a "virtual engineering team" of role-based specialists: CEO, eng manager, designer, staff reviewer, QA lead, security officer and release engineer. Tan calls it "the open source software factory I use every day". Its core idea is a fixed sprint, **Think → Plan → Build → Review → Test → Ship → Reflect**, where each skill writes an artifact the next one reads. That structure is what lets one person run **10–15 parallel sprints** (in Conductor workspaces) and manage them "the way a CEO manages a team: check in on the decisions that matter, let the rest run." The entry point is `/office-hours`, a YC-office-hours-style interrogation before any code is written. Note the naming: in gstack, "office hours" is a **product-ideation session modelled on YC partner office hours**, not a block of human working hours. The repo is unusually candid: its README reports a November 2026 test in which gstack gave **no gain** in the agent's bug-fix rate, and says to use it for workflow, reviews, shipping and safety, not for a higher fix rate.

## Detailed notes

### What it is (README)
- Positioning: a whole team's judgment for one builder, a second look before merge (`/review`), evidence on every PR (`/gstack-ship` puts tests, review and results on the PR), free and portable (MIT; runs on Claude Code plus Codex CLI, OpenCode, Cursor, Factory Droid, Kiro, Copilot CLI, Antigravity, Gemini CLI, OpenClaw, Hermes and others, in tiers "full / experimental / instruction-only"). Safety hooks are *enforced* only on Claude Code and are advisory elsewhere.
- Audience: founders and CEOs "who still want to ship", first-time Claude Code users, and tech leads and staff engineers.
- **What it doesn't do:** in a November 2026 head-to-head on 100 everyday GitHub bugs and features, Claude Opus 5.5 fixed 58 with gstack and 61 of 99 without it; on 60 security fixes, both fixed 29. The README links the results and a published correction.
- Install: one paste into Claude Code (clone into `~/.claude/skills/gstack`, run `./setup`). A second paste puts the repo in **team mode**: teammates get gstack automatically, with a once-an-hour silent auto-update on a `stable` release channel (tagged releases at most twice a week).

### The sprint and the roles
Skills run in sprint order and hand off through files: `/office-hours` writes a design doc that `/plan-ceo-review` reads; `/plan-eng-review` writes a test plan that `/qa` picks up; `/review` records findings that `/gstack-ship` checks are resolved before the PR. Main roles:
- Think and plan: `/office-hours` (YC office hours), `/plan-ceo-review` (four scope modes: expansion, selective expansion, hold, reduction), `/plan-eng-review`, `/plan-design-review`, `/plan-devex-review`, `/autoplan` (runs CEO → design → DX → eng in one go and "surfaces only taste decisions for your approval"), `/spec` (turns intent into a filed issue; `--execute` spawns `claude -p` in a fresh worktree).
- Build and check: `/review` (bugs that pass CI; auto-fixes obvious ones, asks about the rest; every weakened test or suppression "reaches a human by name"), `/qa` (real browser; reproduce, write regression, fix, re-verify), `/build-check`, `/design-review`, `/devex-review`, `/test-audit`.
- Ship and operate: `/gstack-ship` (sync main, tests, coverage audit, review, docs, PR), `/land-and-deploy` (merge → CI → deploy → verify production), `/canary` (post-deploy monitoring), `/modernize` (stale PRs), `/document-release`.
- Reflect: `/retro` (team-aware weekly retro, per-person breakdowns, shipping streaks; `/retro global` across all projects and agent tools), `/learn` (cross-session memory of patterns and pitfalls).
- Safety: `/careful` (warns before destructive commands; root deletes and default-branch force-pushes hard-denied), `/freeze` (edit lock to one directory), `/guard` (both).
- Multi-agent: `/pair-agent` (share gstack's browser with another vendor's agent; each gets its own tab, scoped tokens), `/codex` and `/claude-code` (cross-model second opinion), `/captain` (crew controller; Capy only, see S-059), `/runaway-stopper` (finds runaway agent threads by token or time limits).

### `/office-hours` (the skill the user asked about)
- **Role:** "a YC office hours partner" whose job is to make sure the problem is understood before solutions are proposed. **Hard gate:** no code, no scaffolding, no implementation skill; the only output is a design doc (or a one-page decision memo).
- **Phase 1, context:** reads CLAUDE.md, TODOS.md, recent git log and diff, maps the relevant code and lists prior design docs. Then asks the human's goal: startup, intrapreneurship, pivot, hackathon, open source or research, learning, or fun. Startup, intrapreneurship and pivot get **Startup mode**; the rest get **Builder mode** (an enthusiastic design partner).
- **Startup mode:** first a reality check ("has it produced one real outcome yet… name them"). Operating principles: specificity is the only currency; interest is not demand (evidence ranked prepay > signed contract > paid pilot > priced LOI > unpriced LOI > praise); the user's words beat the founder's pitch; watch, don't demo; the status quo is the real competitor; narrow beats wide. **Anti-sycophancy rules** ban phrases like "That's an interesting approach"; the agent must take a position and state what evidence would change it. **Six forcing questions**, asked one at a time and routed by stage: Q1 Demand reality, Q2 Status quo, Q3 Desperate specificity ("name the actual human"), Q4 Narrowest wedge, Q5 Observation and surprise, Q6 Future-fit. An *intrapreneurship* adaptation reframes Q4 as the smallest demo that gets a sponsor's green light, and Q6 as "does this survive a reorg?"
- **Later phases:** search prior design docs for overlap; landscape search (behind a privacy prompt); **premise challenge** (numbered premises the human must agree or disagree with); optional cross-model second opinion; **2–3 alternatives** (one minimal-viable, one ideal-architecture, optionally one lateral) with a recommendation and a hard **STOP** until the human picks; "founder signal" synthesis; design doc; handoff to `/plan-eng-review` or `/plan-ceo-review`.
- **Rules:** one question at a time; every session ends with a concrete real-world **assignment** (with a date and a number), plus a kill or success line ("By <date>, if <test> is not true, change direction").
- It keeps a per-user **builder profile** across sessions (session count, signals, last assignment), so a later session can open by asking whether the last assignment was done.

### How Garry works with it (`docs/why-gstack.md`)
- Claims (self-reported): in 60 days, 3 production services and 40+ features shipped "part-time, while running YC full-time"; a 2026 run rate of ~810× his 2013 pace in "logical lines/day", measured across 40 repos. He acknowledges the line-count controversy and links a methodology page. He also says these numbers measure AI coding agents, not what gstack adds.
- **Parallel sprints:** "gstack works well with one sprint. It gets interesting with ten running at once." He uses Conductor (parallel Claude Code sessions, each in an isolated workspace): one doing `/office-hours`, one `/review`, one implementing, one `/qa` on staging, six more on other branches. "I regularly run 10-15 parallel sprints — that's the practical max right now." `/qa` "let me go from 6 to 12 parallel workers."
- **Process is what makes parallelism work:** "Without a process, ten agents is ten sources of chaos." Each agent knows what to do and when to stop.
- **Smart review routing:** like a startup, the CEO doesn't look at infra bug fixes and design review isn't needed for backend changes. gstack tracks which reviews have run, and a Review Readiness Dashboard shows where a change stands.
- **Human hand-off inside agent work:** browser handoff when the agent hits a CAPTCHA, auth wall or MFA (`$B handoff` opens a visible browser; the human solves it and says "done"; suggested automatically after 3 consecutive failures).
- **Proactive suggestions:** by default only the four core skills are suggested (`/office-hours`, `/review`, `/qa`, `/gstack-ship`), and "stop suggesting" is remembered.

### Session kinds: the same skills, run by a human or by an orchestrator (`docs/unattended.md`)
gstack distinguishes four session kinds: `interactive` (a human answers prompts), `headless` (CI, eval harness, `codex exec`; a question **blocks**), `spawned` (an orchestrator's subagent; the recommended option is auto-chosen) and `unattended` (an explicit override a parent agent sets). In unattended runs, prompts are suppressed, nothing is published or synced, and **"questions decide themselves, gates do not"**: a question with a recommended option takes it and logs it as `auto`; a question with no recommendation, any consent, any destructive or irreversible option, and the final approval gate are logged as `pending` approvals, and the run stops at that gate. Unfinished sync work "is left for the next human session".

### Owner answers (`docs/owner-answers.md`)
A shared record of the owner's past answers and standing yeses, which a controller checks before asking the owner again. Measured before launch, over four days of one owner's Captain threads: **444 asks reached the owner**; 6 were already answered, 14 were covered but still had to go to the owner (spend, access, publishing), and the rest were new. Only ~1% of asks could have been skipped, and a pilot decides whether the tool is kept.

### Working across agent systems (`docs/working-across-agent-systems.md`)
Rules for when more than one agent system touches one repository: **one sender per boundary**; **answer on the pull request** (a review answer left only in one agent's own conversation cost 5.5 hours); **ring, don't poll**, filtered at the source (an agent woken by every comment got 117 wake-ups in a day, of which 15 were meant for it); every message is a paid turn; treat a message from the other system as a claim (including relayed approvals: check them at the source); pin the other harness's version and model. Practices reported by another team (not measured by gstack): freeze shared contracts before parallel work splits (14 agents in parallel without conflicting format changes), and one integration branch with one sync owner.

## Key quotes
1. "This is the open source software factory I use every day." (README)
2. "Without a process, ten agents is ten sources of chaos." (`docs/why-gstack.md`, Parallel sprints)
3. "You manage them the way a CEO manages a team: check in on the decisions that matter, let the rest run." (`docs/why-gstack.md`, 10-15 parallel sprints)
4. "Questions decide themselves, gates do not." (`docs/unattended.md`)
5. "Use gstack for the workflow, the reviews, the shipping steps and the safety guards, not for a higher fix rate." (README, What it doesn't do)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 §4 principle 11: attention is the bottleneck (Ronacher: 10–15 maintainable projects per person) | Tan independently names 10–15 parallel sprints as "the practical max right now" for one person | ✅ consistent (a different measure: parallel sprints, not maintained projects) |
| F-001 §4 principle 1 "Governed, not dark": humans approve plans | `/office-hours` and `/autoplan` stop for human approval of premises and the chosen approach; unattended runs never self-approve the final gate | ✅ confirmed |
| F-001 §4 principle 3: model review advisory, never a hard merge gate | `/review` auto-fixes and asks; on Capy a review finding blocks only at a floor ("would fail a test, break production, or lose data or secrets"), see S-059 | ⚠️ differs: model review *can* block, but only above a narrow severity floor |
| Skills or plugins improve agent output | gstack's own eval: no gain in fix rate (58 vs 61 of 99), same security fixes (29 vs 29) | ⚠️ new evidence: the value is in process and evidence, not task success |

## Relevance to our framework
- **Human working hours (main fit).** gstack is the clearest model of "one human orchestrating many agents for their own contribution": a fixed sprint per agent, role skills that hand off through files, and the human stepping in only at plan approval, taste decisions and merge. Patterns to adopt: (a) an **office-hours / premise-challenge step** before any human-initiated feature enters build, with forced alternatives and a hard stop for the human's pick; (b) **review routing** so the human only sees reviews relevant to them; (c) a **Review Readiness view** per change.
- **One skill set, several session kinds.** The `interactive / headless / spawned / unattended` split is a concrete answer to Q9: the *same* skills serve a human in their working hours and the autonomous factory, and only the gate behaviour changes (auto-take recommended options; park approvals as `pending` for the next human session). We could adopt this as a factory-wide contract: every skill declares its gates; autonomous runs collect pending approvals into the human's queue.
- **Team mode** (auto-updating shared skills on a stable channel) fits our "factory-as-code, skills" control plane: humans' local sessions and the factory's agents run the same versioned skill pack.
- **Coordination between humans' agents and other agent systems.** The cross-system rules (one sender per boundary, the PR as the meeting point, filtered wake-ups) apply directly where a human's local agent and the factory's autonomous agents touch the same repo.
- **Review overload signal.** 444 owner asks in four days, across one person's crews, is a hard number on the attention cost of running many agents, and supports principle 11.
- **Caution.** The productivity numbers are self-reported by the author, and the repo's own eval shows no per-task quality gain.
