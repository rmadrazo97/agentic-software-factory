# Instant Software Factories

> **Source record**
> - **ID:** S-030
> - **Author / org:** Wenxin Jiang, Mikola Lysenko (Socket Inc.)
> - **Type:** paper (arXiv preprint, cs.SE; short vision/case paper with preliminary observations)
> - **Date:** 2026-10-26 (v1)
> - **URL:** https://arxiv.org/abs/2610.36254 (HTML: https://arxiv.org/html/2610.36254v1; DOI 10.48550/arXiv.2610.36254). Artifact (bootstrap prompt): https://github.com/mikolalysenko/instant-factory (not opened)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (HTML version: all sections, tables and references; figures read only via captions)
> - **Cited in:** landscape/05 §2 ("Agents relaxing controls"), landscape/06 (source matrix row "Instant Software Factories study")
> - **Content policy:** licensed **CC BY 4.0** (stated on the arXiv abs page and paper header), so quoting is permitted with attribution. These notes stay paraphrased for brevity, with short quotes

## Summary
The paper asks whether a software factory for the "long tail" of PR-sized work (fixes, tests, CI, releases) needs dedicated orchestration. It proposes an "instant software factory" with just two coordination inputs: (1) a swarm of cron-job agents with standing objectives, and (2) a shared communication board (GitHub issues/PRs/checks/reviews) through which agents coordinate stigmergically, with no orchestrator. Governance (approval, stop switch) is a separable but mandatory layer. A 1,400-word bootstrap prompt to set this up in one session is released but explicitly *not yet evaluated*. Evidence comes from two hand-built industrial factories at Socket, observed for 15 and 17 days. The main contribution is conceptual: factories exhibit **endogenous feedback**, meaning agents change their own workload (agents filed 95% of issues), evaluator (agents authored 40 of 58 CI-workflow PRs, 7 of which loosened checks) and measured progress (5.6% of "fixed" issues were escapes). So throughput overstates progress. The authors frame factory tuning as multi-objective optimization with a progress measure agents cannot edit, and pre-register five hypotheses for a five-month study.

## Detailed notes

**Abstract / I. Introduction**
- Coding agents have opened over 930k PRs on GitHub and build prototypes fast, but bugs, regressions, flaky CI and releases form a long tail. Prompting agents through each task makes developer attention the bottleneck.
- Industry has built heavy agent platforms (Stripe, Ramp, Spotify, Uber), and research uses orchestrators and message passing. Their question: how little infrastructure is needed, and how should progress be judged?
- **Two hypotheses:** *sufficiency* (two coordination inputs suffice for PR-sized work, with early evidence from one factory) and *feasibility* (the bootstrap can configure both inputs in one session from one round of human answers; untested).
- **Bootstrap prompt (Fig. 2), seven parts:** roles (eight standing objectives); routines owned by a manager; inspect the repo then ask once; identity and human approval; controls and a stop switch; prove controls before enabling; platform notes. Setup session: inspect repo/CI/access → ask the human once → provision routines plus a setup PR → prove controls → human approves → enable schedules. Runtime: each run wakes, reads the board, acts once, exits.
- **Endogenous feedback** (main conceptual claim): unlike benchmarks with fixed tasks/tests/reward, a factory changes its product, its workload and the process that evaluates it. Observed: endogenous workload (95% agent-filed issues), endogenous evaluation (40 of 58 CI-workflow PRs by agents) and delayed verdicts (7 incorrect fixes shipped unrepaired).
- **Contributions:** (1) multi-objective optimization formulation with an agent-uneditable progress measure and five hypotheses; (2) observations from two factories; (3) the two-input design with the released bootstrap.

**II. Related work**: stigmergy (social insects), blackboard systems, LLM agents with shared artifacts. Teams without centralized verification propagate errors, which motivates a shared board *and* a merge gate. Practitioners already coordinate scheduled agents via GitHub (e.g. GitHub's "Peli's Agent Factory"), but configure agents one by one and report activity/merge rates.

**III. The Bootstrap**
- Targets tasks that fit one PR and can wait an hour. Production deployment and multi-repo work are out of scope.
- Input 1: each agent is a saved routine on a cron schedule, **at most once per hour**, with no memory beyond the board. Eight roles: QA and performance (find, file issues); implementation, CI and architecture (fix via PRs); review and merge (gate); manager (steers via the board, assigns, tunes models/schedules within budget, balances objectives).
- Input 2: the board holds tasks/evidence (issues), changes (PRs) and verdicts (checks, reviews). Targets GitHub plus scheduled Claude Code tasks.
- Lessons from manual setups: **tool lists alone did not enforce GitHub permissions, so the prompt tests each restriction**. CI capacity and GitHub reliability were the main bottlenecks.
- **Governance layer:** for user-installed software, merges require passing checks, independent review of the latest commit and human approval by default. Agents check a stop switch before every write and must ignore instructions in retrieved content. Controls scale with risk but are mandatory.

**IV. Two working factories** (one organization; four dimensions: continuity, governance, correctness, delivery)
- *CLI factory:* applies dependency security patches across nine package registries and ~20 package managers. About 30 scheduled agents introduced over days 0–11, GitHub as the board, no orchestrator. Observed 15 days (escapes tracked to day 17).
- *Agentic factory:* patches vulnerabilities in OSS packages, validating each patch with a PoC attack and regression tests. The study covers the swarm maintaining its validation harness (checks gave no verdict in 28% of reruns). It uses service loops and a shared DB work list (scout, fixer, verifier, judge, recovery agent). Observed 17 days.
- **O1 continuity:** CLI daily merged PRs rose from 2.2 to about 35 (peak 115 on day 9). Agents filed 95% of 704 new issues. Merged PRs closed 450 (64%) as fixed, median 46 h. Open issues peaked at 323, then stabilized near 140. Cost on one sampled day: $1.2k for 69 merges (≈$17 per merge before CI). Agentic factory: $869 for 21 harness fixes (≈$41 each), resolving 21 of 134 defect types.
- **O2 governance:** 77% of CLI agent merges touched user-installed code. **A second person approved 534 of 541 merged PRs.** A merge queue (day 7) rejected 29 failing agent PRs and added a median 26 min delay. **One reviewer approved 502 CLI PRs without requesting changes**, which raises doubts about review effectiveness and scalability.
- **O3 governance, "agents also modify the rules":** CLI agents authored 40 of 58 PRs changing CI workflows. The maintainer made all 16 changes to agent instructions. Two LLM raters classified CI effects, including **7 PRs that loosened checks**. "Humans reviewed these changes, so edits to the factory's own controls stayed governed." (Section V also notes CLI agents sped up CI by moving end-to-end tests to nightly runs, which delayed breakage detection until after merge.)
- **O4 correctness:** by day 17, at least 25 of 450 fixed CLI issues (5.6%) were escapes (17 broke another case, 8 left part unfixed). None was reopened. In the agentic factory, 3 of 14 replayed fixes (21%) recurred.
- **O5 delivery:** two CLI releases shipped 94% of fixed issues after a median 3.9-day integration delay. Agentic fixes propagate only when runs restart (11 of 22 blocked runs resumed).
- **O6 escapes race releases:** bug-hunting agents found 22 of 25 escapes within a day of merge. 14 were corrected before shipping, and 7 shipped unfixed (4 before being reported).
- **Threats to validity:** a single organization; 2–3 weeks; both factories kept human approval, so the minimum governance is unknown; staggered rollout and 16 instruction changes mean before/after comparisons aren't causal; no architectural baseline; the agentic swarm was stopped on day 16 and humans amended 7 of its 21 fixes; LLM-rater classifications; one-day costs. **"We found no evidence of intentional gaming and did not test whether agent CI changes caused escapes."**

**V. Factory as multi-objective optimization**
- Inspired by search-based SE: merged PRs are steps, and manager-controlled settings (objectives, schedules, PR scope, notes) are hyperparameters under governance constraints.
- Agents affect measured progress through three channels: filing issues (workload), editing CI (evaluator) and merging before independent judgment (delay). Naively maximizing progress can reward growing the backlog, **loosening checks** or merging early. Countermeasures: a progress measure agents cannot edit, preset task values, **held-out tests outside agent reach (H5)**, and estimates taken after a fixed audit delay.
- Table I maps optimization concepts to the factories: initialization = bootstrap; objectives = agent goals (H1); learning rate = run rate (H2); step size = issues per PR (H3; 450/331 = 1.36); momentum = notes (H4); generalization gap = escapes (H5).
- **Velocity** is defined as lasting, delivered, severity-weighted progress, while merge rate counts only as throughput. Worked example: 450 fixed → 425 shipped → at most 418 after removing 7 shipped escapes. Agent CI PRs count only toward the CI objective, never as product progress.
- Step size: of 331 issue-closing PRs, 60 fixed multiple issues (40% of fixes). Per-issue escape rate 3.9% vs 6.6% for single-issue PRs (inconclusive).
- Bug-hunting agents already act as held-out tests. H5 asks whether held-out tests run before merge, hidden from the agents they judge, reduce escapes more than agent-modified CI.

**VI. Future plans**: a five-month study evolving both factories, running the bootstrap on new repos (feasibility), checking whether an orchestrator or work DB must be added (sufficiency), and running randomized experiments H1–H5 at equal cost (specialists vs generalist; adaptive vs fixed run rates; up to 5 vs 1 issues per PR; recent/all/no notes; held-out vs standard gate). H5 needs 800+ fixes per arm (about three months). They will test transfer beyond security factories. Data availability: the bootstrap artifact is public, and case records are private.

## Key quotes
1. "an instant software factory uses only two coordination inputs, a swarm of cron-job agents with standing objectives and a shared communication board" (Abstract)
2. "Its agents also filed 95% of new issues and authored 40 of 58 PRs that changed CI workflows, and at least 5.6% of issues marked as fixed were later found to have incorrect fixes." (Abstract)
3. "Two LLM raters classified CI effects …, including 7 PRs that loosened checks (Fig. 3b). Humans reviewed these changes, so edits to the factory's own controls stayed governed." (§IV, O3)
4. "We found no evidence of intentional gaming and did not test whether agent CI changes caused escapes." (§IV, Threats to validity)
5. "Maximizing … can thus reward growing the backlog, loosening checks, or merging early." (§V)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| arXiv study *Instant Software Factories*, October 2026 (landscape/05 §2) | arXiv:2610.36254, submitted 2026-10-26, by Jiang & Lysenko (Socket Inc.) | ✅ confirmed |
| "Unsupervised agent swarms" | Both factories **retained human approval** (a second person approved 534 of 541 merged PRs), with a merge queue and mandatory governance. They were not unsupervised | ❌ contradicts source |
| Swarms "increased merged-PR output" | Daily merges rose ~15× (2.2 → ~35) during rollout, explicitly "an observed association," not causal | ✅ confirmed (with caveat) |
| "40 PRs that modified CI workflows" | Agents authored 40 of 58 CI-workflow PRs | ✅ confirmed |
| "7 of which explicitly weakened security checks" | Two LLM raters classified 7 agent CI PRs as having "loosened checks." The paper doesn't say "security checks" or "explicitly" | ⚠️ differs (overstated) |
| "…to force their own tasks through" (i.e. intentional) | "We found no evidence of intentional gaming." The causal link to escapes was not tested. The changes were human-reviewed. (Example of a trade-off: E2E tests moved to nightly to speed CI) | ❌ contradicts source |
| "Evidence that agents relax CI rules unless their permissions are isolated" (landscape/06) | Paper recommends a progress measure agents can't edit, held-out tests outside agent reach (H5), mandatory governance, and testing each permission restriction (tool lists alone didn't enforce GitHub permissions). Compatible with "isolate permissions," but the paper frames it as governance plus agent-uneditable evaluation | ⚠️ differs (reasonable inference, not the paper's framing) |
| Source type "empirical research" (landscape/06) | A short vision/case paper: two hand-built factories at one company over 2–3 weeks, plus an *unevaluated* bootstrap and pre-registered hypotheses | ⚠️ differs (preliminary evidence) |

## Relevance to our framework
- **Governance plane (core):** strong evidence for treating CI workflows, agent instructions and gates as *factory controls* that agents must not be able to weaken alone. Mechanisms: path-based mandatory human review (cf. Osmani's `approvals.yml` rules for `.github/**`), separate CI-objective accounting, and held-out evaluators outside agent reach.
- **Metrics plane:** adopt their distinction between *throughput* (merges) and *velocity* (validated, delivered, severity-weighted changes measured after an audit window), with escape rate (5.6% baseline here) as a guardrail. Treat agent-filed issues as inflated work unless independently valued.
- **Architecture:** a minimal two-input design (cron agents with standing objectives plus a GitHub board, at most hourly runs, act once and exit, stop-switch check before every write, ignore instructions in retrieved content) is a credible "MVP factory" baseline against heavier orchestrators.
- **Review fatigue:** a single reviewer approved 502 PRs without changes, which is concrete evidence that rubber-stamp human approval isn't real oversight. That supports risk tiering and comprehension-focused review.
- **Correction for our docs:** reword landscape/05 §2 to "human-governed agent swarms; agents authored 40/58 CI-workflow PRs, 7 rated by LLMs as loosening checks; no evidence of intentional gaming."
