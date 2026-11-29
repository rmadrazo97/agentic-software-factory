# Stripe's Minions now ship 9,000 pull requests a week

> **Source record**
> - **ID:** S-011
> - **Author / org:** Stripe Developers (YouTube channel @StripeDev). Speaker is a Stripe developer-productivity engineer who gave the earlier Minions talk at the same meetup. The name is not stated in the captions and could not be confirmed because the YouTube page was blocked.
> - **Type:** talk (meetup talk, about 19 minutes)
> - **Date:** unknown. YouTube metadata was not retrievable (rate-limited). Internal clues: Orbit "has been a thing for like four months", and the speaker refers to a previous version of the talk given "in March". Our deep-dive labels it "StripeDev, Nov 2026", which is unverified.
> - **URL:** https://www.youtube.com/watch?v=Yuo2V3f0ltY (title confirmed through YouTube oEmbed). Transcript: YouTube auto-generated English captions (en-US), downloaded with yt-dlp.
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial. Full auto-caption transcript read. Slides and video not viewed. Speaker name, date and description not retrieved.
> - **Cited in:** landscape/02 §1; landscape/06 (source matrix); deep-dives/agent-design/agent-specs-and-constitution.md (org table, linked directly); deep-dives/delivery-workflow/git-and-version-history.md (§1 intro, case-study table)
> - **Content policy:** notes only (copyrighted)
> - **Companion record:** `stripe-minions-blog-series.md` (Parts 1 and 2 of the stripe.dev blog)

## Summary
A follow-up meetup talk on Stripe's agent tooling. It introduces **Orbit**, Stripe's in-house web app for every agent conversation. Orbit is built on a cloud-hosted harness called **Explore**, which starts **minions** on devboxes when it needs compute. The talk also covers **TEST.md** (per-service instructions for agentic testing) and **Gru** (an opt-in, on-box adversarial reviewer agent). Headline numbers: 92% of engineers use Orbit weekly, about 50% of PRs go through Orbit, and minions produce about 9,000 PRs per week, roughly 20% of all Stripe PRs, up from about 1,000. The speaker argues that a single company-owned harness lets the developer-productivity team change agent behaviour for the whole company overnight. Review and verification, not code generation, are now the bottleneck.

## Detailed notes
Timestamps are approximate minute markers from the captions.

- **[00:00] Intro.** About 5% of Stripe engineers work on developer productivity. The talk is a sequel to the earlier Minions talk.
- **[00:01–00:02] Minions recap.**
  - A single prompt goes all the way to a PR with no conversation. This is "a deterministic way" of always ending in a PR.
  - Value comes from everything between the code change and a reviewable PR: test services, realistic fake data (fake payments, customers, products), and machine provisioning.
- **[00:02–00:03] From one PR to dozens.** Engineers now run dozens of minions or more, which led to Orbit, a web interface similar to the Claude or Codex desktop apps (session sidebar plus agent chat).
- **[00:03–00:05] Why build Orbit in-house.**
  1. No code is written on laptops. Stripe uses VMs (devboxes, "cattle, not pets", usually one per branch), and off-the-shelf desktop apps do not fit that primitive. Agents also keep running when the laptop is closed.
  2. Model agnosticism: avoid lock-in to one lab.
  3. Security: every agent conversation, including incident investigations that touch customer data, stays in-house.
- **[00:05–00:06] Explore harness.**
  - Orbit runs on a cloud harness called Explore. The name reflects its original purpose of exploring rather than writing code.
  - It is persistent and not tied to the laptop, like ChatGPT.
  - When it needs to write code, it creates minions: a tool lets it provision compute (devboxes) on demand.
- **[00:06–00:07] Always-on monitoring agents.**
  - Example: Orbit posts in Slack that it is watching a feature rollout, scanning logs for errors and Slack for user reports.
  - Teams also use it to watch support inbound and logs.
  - It sits as a layer above traditional observability and can surface positive signals too (e.g. "roll out wider").
- **[00:07–00:10] Agentic testing and TEST.md.**
  - Analogous to CLAUDE.md and AGENTS.md. Most Stripe services now have a TEST.md that tells any agent how to test that service.
  - This matters for very large services where testing is non-trivial.
  - Minion PRs come back with evidence: the agent makes the change, finds realistic synthetic test data, starts the required microservices, opens the UI in a browser and walks the flow to capture before/after screenshots (shown for the Stripe Dashboard).
  - Example of a hard case: "step 50 of creating a new tax entity in Thailand". A company-wide effort provides synthetic data, so customers' real data is never used.
- **[00:10–00:13] Gru, the on-box adversarial reviewer.**
  - "Gru is the boss of the Minions." An on-box review agent that runs *before* pushing to CI, which is expensive at Stripe (millions of unit tests).
  - Opt-in for minions and now for any coding agent.
  - The minion proposes a change and Gru critiques it (missed cases, obvious errors, missing tests). The minion may accept or push back, and they "argue" until consensus.
  - Trade-off: more minutes before the PR is ready, but a higher chance of merging and fewer comments from humans and other agents.
  - Measured at scale over thousands of PRs, this adversarial review makes PRs **merge faster by about 20 minutes**, despite 5–15 minutes of extra agent time.
- **[00:13–00:14] Next: code review inside Orbit.** A preview of an in-house PR review interface (PR view plus Orbit chat side by side) to replace GitHub as the review surface, showing agent evidence such as screenshots inline.
- **[00:14–00:15] Metrics.**
  - 92% of engineers use Orbit weekly.
  - 50% of PRs go through Orbit in some way; the rest use Codex or Claude directly.
  - Orbit is about four months old.
  - Minion PRs: "like 9,000 pull requests a week", about 20% of all Stripe PRs, versus about 1,000 at the previous talk.
  - Tasks have become more ambitious, including whole stacks of PRs.
- **[00:15–00:17] Why owning the harness matters.**
  - The team can enforce adversarial review, the testing method and before/after evidence deterministically and company-wide.
  - Getting 4,000–5,000 engineers to change agent habits through skills or rules alone is hard in a codebase of "almost 300 million lines".
  - Example: recent models write too many tests, which costs money. Stripe added a new deterministic minion phase that slims tests down according to set criteria.
- **[00:17–00:19] Lessons.**
  1. At scale, "one path" (minions) beats ten custom tools, scripts and skill files.
  2. The bottleneck is now review and verification: "15 pull requests in 10 minutes" but two weeks to reach production.
  - The speaker repeats an earlier prediction that it will soon seem strange that humans ever reviewed code line by line. Agents must help with review, and verification through agentic testing and TEST.md is the next focus.

## Key quotes
1. [00:10] "The sort of extension of TEST.md is Gru. So if we have Minions, we have to have Gru."
2. [00:12] "doing this adversarial review where two agents argue with each other until they reach a consensus before pushing, it results in the PRs merging faster by like 20 minutes."
3. [00:14] "we're doing like 9,000 pull requests a week. It's about 20% of all pull requests at Stripe."
4. [00:17] "at scale, one path for making doing work with agents beats like 10 custom tools."
5. [00:18] "That is our main bottleneck now, trying to get changes into production. It's not creating the changes."

(The quotes are from auto-generated captions and may contain transcription errors.)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Minions "evolved into Orbit (scaled workflows)" (landscape/02 §1) | Orbit is a web app and conversation layer on the Explore cloud harness. It *launches* minions; minions still exist and are measured separately. | ⚠️ differs: Orbit sits on top of minions, it is not their successor |
| Adversarial reviewer agent Gru (landscape/02 §1; agent-specs table) | Gru: on-box, pre-push, opt-in adversarial review agent that argues with the minion to consensus. PRs merge about 20 min faster. | ✅ confirmed (opt-in, pre-push detail added) |
| `TEST.md` files guide deterministic test execution (landscape/02 §1, landscape/06) | TEST.md tells agents *how to test a service*: start services, use synthetic data, drive the UI, capture screenshots. It is agentic testing guidance, not a deterministic test runner. | ⚠️ partially: TEST.md exists, but "deterministic test execution" misdescribes it |
| Scaled from 1,000 to 9,000 agent-created **and merged** PRs per week (landscape/02 §1; git-and-version-history) | "like 9,000 pull requests a week", about 20% of all PRs, up from about 1,000. "Merged" is not said explicitly for the 9,000 figure. | ✅ confirmed for the number. ⚠️ "merged" is not explicit. |
| Ruby monorepo of 100M+ lines | "almost 300 million lines of code"; no monorepo or Ruby wording in the talk | ⚠️ differs (size is larger; monorepo claim unsupported) |
| Pre-warmed remote devboxes and role-specialised agents (agent-specs table) | Devboxes, one per branch, confirmed. The only specialised role named is Gru (reviewer); Explore/Orbit is a conversation harness. | ✅ devboxes. ⚠️ "role-specialised agents" overstated (only reviewer + minion) |
| Date "StripeDev, Nov 2026" (git-and-version-history table) | Date not retrievable here | ❓ unverified |
| Sharp reduction in unit cost per change vs local interactive use | Not stated. Only cost remarks: CI is expensive, and test over-generation is costly. | ❌ not in source |

## Relevance to our framework
- **Verification plane:** a pre-push, on-box adversarial reviewer (Gru) improves time-to-merge even though it adds agent minutes. This is evidence for putting an agent-vs-agent review stage before CI and human review.
- **Context and spec layer:** TEST.md is a per-component "how to verify me" contract for agents, distinct from AGENTS.md (how to edit). We should add a verification-instructions artefact per component.
- **Control plane / governance:** owning the harness enables company-wide, overnight policy changes (e.g. a deterministic test-slimming phase). This argues for one paved path over many per-team scripts.
- **Interaction plane:** a persistent cloud conversation harness that provisions compute on demand, plus always-on monitoring agents for rollouts.
- **New metric for our docs:** minions account for about 20% of all Stripe PRs. 92% weekly Orbit use and 50% of PRs through Orbit are adoption metrics, not minion metrics; do not conflate them.
