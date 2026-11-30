# 40x More Merged PRs With 2.7x the Engineers

> **Source record**
> - **ID:** S-013
> - **Author / org:** Walden Yan (co-founder and Chief Product Officer, Cognition, makers of Devin)
> - **Type:** talk
> - **Date:** Delivered at AI Engineer Code Summit 2026 (November 2026); video uploaded 2026-11-18
> - **URL:** https://www.youtube.com/watch?v=U92J5mCDLMc (+ talk page with full transcript and slide text: https://ai.engineer/talks/U92J5mCDLMc-40x-more-merged-prs-2-7x-engineers)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (full transcript from the ai.engineer talk page; YouTube blocked automated subtitle download)
> - **Cited in:** landscape/01 §2; deep-dives/delivery-workflow/git-and-version-history.md (§ visual proof; table row "Cognition (Devin) / Walden Yan")
> - **Content policy:** notes only (copyrighted)

## Summary
A ~14-minute talk on how Cognition's own engineering team works with Devin. Over roughly 12 months merged PRs grew 40× while engineering headcount grew 2.7×. Yan attributes this to a "self-driving by default" process, small vertically responsible pods, Slack-centric evidence-based workflows (bug video in, fix video out), a fully local test environment inside each agent VM, agent-driven analysis of the development process itself, and a shift from giving agents *tasks* to giving them *jobs* (ongoing goals with a metric). Examples: P99 latency, GPU inference throughput on new Nvidia hardware, and a 44-day Android app kept at parity with iOS.

## Detailed notes
- **0:00–1:40 The headline chart.** Merged-PR throughput up 40× over ~12 months; headcount up 2.7× in the same period (small black line on the chart). Yan says each engineer is "more than 10x" more productive and claims PR quality is the same or higher. No size/quality measure of PRs is shown.
- **1:40–3:30 Self-driving PRs and pods.** Software-factory default: PRs go from bug report to merge, monitoring and maintenance with no human; humans get escalations when judgment is needed. Around March 2026 the team was told that picking Linear tickets and handing them to an agent is not a sustainable role. Larger teams were split into pods of 2–3 engineers with "swarms of agents" and vertical responsibility: listening to customer bug reports, QA testing, product management; each engineer owns their own Linear board and delegates implementation to agents.
- **3:30–4:30 Slack everywhere.** Customer sends a bug video in Slack → forwarded to an internal channel → Devin tagged → Devin replies with a PR plus a video proving the fix → proof forwarded to the customer, often without opening an IDE or GitHub. Goal: run the whole lifecycle without opening an IDE or a coding agent UI.
- **4:30–7:00 Infrastructure change (the hard part).** Previously: test against cloud staging (staging DB, live servers, manual click-through). Now: every service runs locally via Docker Compose, every third-party service has a local mock, all inside a single VM each Devin gets; agents never touch live services to test. VMs are rebuilt from scratch every hour from the latest code; Devin is first responder when a snapshot build breaks. Devin writes and maintains its own *testing skills* for the codebase. Several engineers moved to iPads; Yan argues cloud VMs are also more secure (fewer secrets on laptops). Multiplayer test example: Devin created several accounts that joined the same Zoom call from one VM and exchanged voice memos.
- **7:00–8:00 Recursive self-improvement of the process.** Because all code, PRs and decisions are tracked in the cloud, agents analyze them for wasted time/tokens, scriptable steps and missing tests. Devin posts improvement ideas to a channel daily (e.g., Node setup change saves ~1 minute of CI; a lint-script change catches ~20% more of a bug class before AI code review).
- **8:00–9:50 From tasks to jobs.** Give agents goals, not prompts: e.g., "improve backend P99 latency" → agent adds telemetry, sets Datadog alerts, decomposes work, sends weekly Slack reports and daily phone updates. Make everything measurable (click latency, layout shift via bounding boxes, onboarding retention) and let an agent optimize it continuously.
- **9:50–11:00 Example: inference on Nvidia Vera Rubin GPUs.** Kernels did not exist; an agent got a dedicated set of GPUs and a tokens-per-minute target; over about a week it found ~8–9 strategies, sending the best to a human for final approval; throughput went from worse than GB300 to "significantly better" (no absolute numbers).
- **11:00–13:30 Example: Android app.** Engineer "Sam" had Devin maintain parity between the iOS app (blueprint) and a new Android app: persistent hooks on the codebase to monitor iOS changes, listening to Slack user feedback, live pixel-for-pixel QA against the iOS app, escalating only important decisions. After 44 days a working Android app (to be released); most days had zero human messages, and on those days Devin merged "upward of like 40, 50 PRs a day". Engineers mostly watch recordings in Slack. "It's not a slop application."
- **13:30 Close.** Most teams are limited by ambition: "it's time to be ambitious."

> Text cross-checked on 2026-11-29 against your copy of the auto-caption transcript. Your copy skips a passage in the middle (the vertical "pods" section); this record covers it from the full ai.engineer transcript.

## Key quotes
1. "this 40x is a 40x in the number of merged PRs we are producing on our engineering team" (0:40)
2. "by default, our entire software development process is just run by Devin from end to end" (2:00)
3. "every coding agent in our company now does not need to touch any live services at all to test their changes" (5:05)
4. "moving from the world where you're giving tasks to your agents to giving jobs to your agents" (8:05)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Walden Yan is CPO and co-founder of Cognition | Stated | ✅ confirmed |
| 40× merged PRs over 12 months with 2.7× engineering growth | Stated, with chart | ✅ confirmed |
| ">10x productivity gain per engineer while maintaining architectural quality" | ">10x more productive"; PRs "just as high quality, if not higher" (Yan's judgment, unmeasured); "architectural" quality is not mentioned | ⚠️ differs (quality claim is an unsupported assertion; "architectural" is our addition) |
| Vertical pods of 2–3 engineers backed by agent swarms, owning support, QA, PM and the Linear board | Confirmed (support = "listening to customer bug reports") | ✅ confirmed |
| Slack-only, "fully unattended" interface; Devin replies with recorded video; nobody needs an IDE | Slack + video proof confirmed; but Yan explicitly keeps escalations for human judgment, so "fully unattended" overstates it | ⚠️ differs (overstated) |
| "Isolated local environments in microVMs / Docker Compose" | Docker Compose inside "a single virtual machine" per Devin; "microVM" is not said | ⚠️ differs (microVM not in source) |
| Mocks of every third-party service; rebuilt hourly from main | Confirmed ("every hour we pull the latest version of the code") | ✅ confirmed |
| Devin repairs VM snapshots when builds break | Confirmed | ✅ confirmed |
| Goal-driven agents: reduce P99 latency | Confirmed | ✅ confirmed |
| iOS/Android parity over 44 days, merging 40–50 PRs per day | 44 days confirmed; "40–50 PRs a day" only on days with no human message ("upward of"), not an average | ⚠️ differs (not a daily average) |
| "cloud test environments were replaced by containers in isolated VMs" | Confirmed in substance | ✅ confirmed |
| Deep-dive: "AI Engineer, 2026" | AI Engineer Code Summit 2026 | ✅ confirmed |
| Deep-dive: "engineers review PRs from Slack without opening IDEs" | Confirmed ("without having to open IDE or even GitHub most of the time") | ✅ confirmed |

## Relevance to our framework
- **Execution plane:** "agent-testable codebase" is a prerequisite: every service runnable via Compose with third-party mocks inside the agent sandbox; hourly rebuilt snapshots with an agent on-call for broken builds; agent-maintained testing skills.
- **Verification/evidence:** video/screenshot proof attached to PRs and forwarded to requesters.
- **Learning plane:** a daily "process improvement" agent mining traces for CI time, token waste and missing checks.
- **Control plane / work model:** "jobs not tasks" (long-running, metric-driven objectives with escalation points) is a work-item type our docs do not yet model explicitly; also pods owning their own boards.
- **Caveat:** all metrics are self-reported by a vendor about its own product; no external measurement.
