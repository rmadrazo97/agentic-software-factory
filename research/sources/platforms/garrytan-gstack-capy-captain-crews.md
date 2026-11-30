# gstack + Capy: the software factory (Captains, crews, merge trains and owner approvals)

> **Source record**
> - **ID:** S-059
> - **Author / org:** Garry Tan and gstack contributors (documentation inside the garrytan/gstack repository; Capy is a third-party cloud agent platform, capy.ai)
> - **Type:** platform/repository (design and operations docs)
> - **Date:** `capy/README.md` reports numbers "measured 2026-10-29"; both docs were read at gstack main commit `e4a69b0` (2026-11-29)
> - **URL:** https://github.com/garrytan/gstack/blob/main/capy/README.md and https://github.com/garrytan/gstack/blob/main/crew/docs/captain.md (read through a shallow `git clone`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ `capy/README.md` read in full. 🟡 `crew/docs/captain.md` (916 lines) read in part: the opening, "The model in one paragraph", Roles, Lane discipline, Plan before build, Contributions from outside the crew, The READY contract, Approvals, The ask format, The digest, The daily flaky pass, The owner's device and The lessons loop. Not read: drive layout, CREW.md, merge-train mechanics in detail, the setup section, and `crew/docs/recommended-harness.md` (headings only).
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes plus short quotes (license: MIT, © 2026 Garry Tan; quoting is permitted)

## Summary
This is gstack's own write-up of how Garry Tan runs an always-on agent software factory across his repositories. A long-running controller agent (a Capy **Captain**) owns one repository's flow and directs a **crew** of worker threads (**lanes**), each on its own machine, branch and *named files*. Lanes plan with `/autoplan`, build, run `/gstack-ship`, and hand in a strict **READY** block; only the Captain merges, in batched **merge trains** bound to the exact reviewed head. The human owner's role is cut down to decisions: every ask reaches him through the Captain in a fixed plain-language format with a recommended default, and he answers in one word ("rec", "do it"), often from his phone. The doc reports a 3.0× rise in merged PRs (197 vs 65 in 14 days) after Captains took over. It also states the caveats: PRs got smaller (median 1,292 → 422 changed lines), and time from PR open to merge rose from 1.1 h to 5.6 h because trains batch merges. For Q9 this is the most detailed first-hand operating model we have for a factory that runs autonomously while one human steers it in short bursts.

## Detailed notes

### The numbers (`capy/README.md`, 14 days after vs 14 days before 2026-10-15)
- 197 PRs merged to gstack main, up from 65 (3.0×); 194 versions shipped (13.9/day), up from 62; 36 PRs merged in one day on both Oct 25 and Oct 26; median 2.4 days from a reported issue to its fix's merge (52 issues). 1,874 PRs merged across eight of Garry's repositories in the same window. The footnote says many of those repositories were *created* during the window, so that figure is "volume, not a speedup".
- Caveats in the text: PRs got smaller (so "3x the PRs" is true and "3x the code" is not). PR open → merge time went *up* (1.1 h → 5.6 h median) because trains batch merges. Capy threads were already writing 57 of the 65 "before" PRs, so this measures the step to Captains, merge trains and `/gstack-ship` before READY, not Capy versus no agents.

### How it started: rules grown from the owner's replies
Capy threads started writing gstack PRs on 2026-09-15. On 2026-10-15 Garry approved two "fix waves", and the next day he handed gstack's development to a Captain ("GStack Minder") whose standing job is to keep the repo moving and main green. Within two weeks there were **seven Captains** (gstack, gbrain, alphaclaw, two eval projects, a game, a magazine). Each owner reply became a rule and then code in gstack:
- "yes merge when green" → a standing merge approval → merge trains (one paid gate covers up to five READY PRs).
- "just run the failed test again and note that it is flaky… a flaky test fix pass every day" → a one-rerun rule plus a daily flaky-pass automation.
- "for each plan approval i want a before/after, why it matters, what caused us to work on this, and big decisions" → the plan-ask format.
- "use gstack autoplan to make a plan… and then eli5 for approval from me" → *Plan before build*.
- "Gstack should be the actual holder of how to do things not one off Capy files" → every rule lives in the gstack repository, not in a crew's notes.

### Architecture (Captain, crew, lanes)
- Flow (from the doc's diagram): Garry → *one-word answers* → Captain ↔ peer Captains (findings, priorities); Captain → briefs → lanes (plan with `/autoplan`, build, fix wave); lanes → plain-English plan plus a recommendation, or a `/gstack-ship` receipt with READY → Captain → train (one gate, up to 5 PRs) → main; flake records → daily flaky pass.
- **Roles** (`captain.md`): the **owner** decides only what only the owner can: product and behaviour, spend over a cap, anything published outside the repo, thresholds and budgets, closing a contribution, anything destructive. Every answer is recorded in the owner's words. The **controller** (Captain) runs the crew: it starts lanes on disjoint files, keeps the rules file (`CREW.md`), the digest and notes, validates READYs, builds and merges trains, relays asks, and decides everything that needs no access, credentials, over-cap spend or cited approval. A **lane** owns named files, builds on its own branch and machine, runs `/gstack-ship`, sends one READY, writes one report and **never merges**. An optional **merge lane** watches PRs and CI so CI pings don't wake the expensive Captain context.
- **One committer per shared tree:** the controller never commits to a lane's branch, and lanes never push to each other's. A lane that needs a file another live lane owns asks the controller; all cross-thread traffic goes through the controller, "never peer to peer, so one place holds the state."
- **Lane discipline:** a lane never stops to ask whether to continue. It comes back only for new scope, a conflict with another owner, missing access, or an owner decision, and it explains each option in plain language with its cost. It goes forward instead of stopping to fix: a bad item is set aside, reported and repaired afterwards. A red main gets the breaking change **reverted** instead of every lane waiting on a root cause.
- **Plan before build:** a building lane's first act is an `/autoplan` run on its brief; it builds nothing until the owner's word has come back through the controller and been recorded into the run. Bug fixes and read-only lanes are exempt.
- **READY contract:** full head SHA; all required checks green at that head; a `SHIP_RECEIPT` written by `/gstack-ship` at that head; flaky cases already in the ledger; and an `Unverified:` line listing every claim the lane did not check itself. "A green PR page is not a READY." Merges use `--match-head-commit`, so nothing lands at a head nobody reviewed.
- **Blocking floor:** a review finding blocks only when it "would fail a test, break production, or lose data or secrets" (Garry's floor); everything else goes in the PR body. At most two review rounds per PR.
- **Outside contributions:** an outside PR is treated as a bug report and untrusted input, never checked out or run. A crew lane rewrites the fix from main and credits the contributor. The owner, 2026-11: "i want us to rewrite / run our own review on all bug fixes because i don't trust contributor code!"

### The human interface: approvals, asks and the digest
- **Three approval shapes:** (A) *the record*: an `## Approvals` table in every lane report and PR body with the date, the ask, the owner's exact words, who relayed them and what they cover; standing approvals (for example pre-approved paid-gate spend with a cap) are cited by rule. (B) *the plan ask*: before → after, why it matters, what caused the work, big decisions, closed by "do it", which takes every recommendation at full scope. (C) *the merge ask*: captioned before/after images, why, blast radius, the approvals table, and the evidence.
- **Ask format:** "written so a five-year-old could follow it": Captain name, then one lettered line per decision, with the options and "Recommendation: <x> because <why>. A1 to take recommendation." The recommendation is always option 1, and "do it" takes all of them. When the owner must *do* something (create a token, approve a deployment), the ask includes the exact URL and numbered click-by-click steps ending in the one word to reply. "An ask that cannot be put this way is not ready to send."
- **The digest** (`DIGEST.md`, rewritten every controller turn): **Needs you** (owner-only decisions; "empty is the goal"), **New** (what landed), **In progress** (every lane, what it owns, its state, and the age of its last report; ages turn stalls into the controller's next action).
- **The owner's device:** actions that exist only in the owner's logged-in browser or machine (approving a deployment review, a local-only build) go through the controller via a paired device and are recorded.
- **Lessons loop:** every report ends with one Lesson; the controller turns each into a CREW.md rule, an AGENTS.md line or a tool-fix issue. Reverts and S1 fixes get a postmortem that asks why the lane and every reviewer believed the change was right. A rule the owner states for every Captain is forwarded to the thread that keeps the shared rules.
- **Daily flaky pass:** a scheduled automation starts one lane each morning to fix the worst repeat flaky test, with a PR that shows it red before green. Nothing is retried into green and no threshold moves.

### Peer Captains, evals and cost
- Captains message each other "with evidence", not chatter. An eval Captain found `/review` downgrading real bugs and gstack had a lane on it within the hour. When Garry said "hurry up" to one Captain, another reordered its merge queue.
- Prompt or skill changes are judged by preregistered evals (a no-skill arm, a length-matched placebo, decoys, metered spend) "never by gut feel". One eval found gstack lost to the placebo on a cheap model.
- Cost: paid gates are pre-approved ("it's fine run as many $93 paid gates as you want who cares"), but token spend per PR is tracked and capped, and growth is treated as a bug. One long-lived parent context reached 1.36B tokens, hence "keep threads small" and hand long steps to fresh children. Most Captain wake-ups used to be "nothing to report", hence: message only on a decision, a blocker, a READY or a finished phase.

### "How Garry uses it" (`capy/README.md`)
- He answers in one word, from his phone ("rec", "do it", "Take all recommendations"); long answers mean the ask was badly shaped.
- He asks for explanations, not jargon ("Eli5 these recommendations"); gate codes and slot numbers never reach him.
- He wants to see what changed: every merge ask shows before/after images.
- He spends money to save time and tokens to save money.
- He pushes for parallelism: five to eight lanes on disjoint files whenever there is a backlog.
- He turns every annoyance into a rule and every rule into gstack, and asks the factory to improve itself ("Ask all captains for feedback on how fast or slow things are…", then "Can you fix GStack to incorporate the feedback").

### Why they think it's the best factory (their claims)
The owner decides and only decides; main stays green at volume; every rule is code (bins that refuse a stale receipt, a ship policy file); it measures itself (`gstack-factory-scorecard`: lead time, gate cost, red-train rate and flaky events, weekly, against DORA, reporting `unavailable` rather than 0); it is honest about cost.

## Key quotes
1. "The owner decides, and only decides. Garry's job is one-word answers to plain-language questions." (`capy/README.md`, Why we think it is the best software factory)
2. "Lanes never ask Garry directly. Everything goes through the Captain, which asks in plain words and brings back his exact reply." (`capy/README.md`, Captains, crews and lanes)
3. "A lane never stops to ask whether to continue." (`captain.md`, Lane discipline)
4. "**Needs you** (decisions only the owner can make, in the ask format; empty is the goal)" (`captain.md`, The digest)
5. "Small PRs are the point (each one is reviewed, gated and revertible on its own), but they are not more total output." (`capy/README.md`, The numbers)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 §4 principle 11 "Protect human attention": bounded digests, an "All clear" exit, small PRs | Same pattern, independently: a DIGEST with "Needs you" whose goal is empty, one-word answers with a default, small PRs, and messages only on decisions, blockers or READY | ✅ confirmed |
| F-001 §4 principle 1 "Governed, not dark": humans approve plans and changes to the factory | The owner approves every plan before build and every rule change; standing approvals are explicit, recorded and capped | ✅ confirmed |
| F-001 §4 principle 3: model review advisory, never a hard merge gate | Review findings block only above a floor (fail a test, break production, lose data or secrets); everything else is advisory in the PR body | ⚠️ differs slightly: a narrow blocking floor |
| I-003 "Enforce rules in code, explain them in prompts" | "Every rule is code": bins refuse stale receipts, tests cap prompt sizes, a ship policy file | ✅ confirmed |
| F-001 §4 principle 10 "Bounded loops" | Review rounds capped at two per PR, runaway-thread limits, one rerun per flaky case, token caps | ✅ confirmed |

## Relevance to our framework
- **Autonomous development (main fit).** A worked operating model: a controller agent per repository; lanes with **named-file ownership** (no two lanes edit the same file); a READY contract bound to the head SHA; merge trains; revert-on-red-main; a daily flaky pass. It answers Q9's conflict question directly with **one committer per tree, file ownership tracked in the digest, and all cross-lane traffic routed through the controller.**
- **Human working hours / owner cadence.** The human interface is designed, not improvised: three approval shapes, a fixed ask format with a recommended default and a "do it" shortcut, plain language only, exact URLs for owner actions, and a digest whose "Needs you" section should be empty. That is a concrete spec for our "review window" or "office hours" concept, in which the human comes in, clears the Needs-you list in one-word answers, and leaves. It also gives a *routing rule*: lanes never talk to the human directly; one agent owns the human channel.
- **AMS.** Fix waves, the daily flaky pass, revert-first on red main, untrusted outside PRs rewritten by a lane, and S1 fixes "through the same gates" are directly reusable maintenance patterns.
- **Learning loop.** "Every annoyance becomes a rule, every rule becomes code in the shared skill repo" is a strong version of our graduation protocol (F-001 principle 6), with provenance (each rule carries the thread that produced it).
- **Costs and failure stories worth citing:** a 1.36B-token parent context, full-depth review on small diffs once making `/gstack-ship` cost about 50M tokens per PR that needed the full test gate, Captain wake-ups that were mostly "nothing to report", version and CHANGELOG collisions as the second-biggest time sink, and the PR lead time rising 1.1 h → 5.6 h.
- **Caution.** Numbers are self-reported by the author's own factory, on his own repos (mostly the tooling itself). Capy is a commercial platform the author praises publicly (see S-060).
