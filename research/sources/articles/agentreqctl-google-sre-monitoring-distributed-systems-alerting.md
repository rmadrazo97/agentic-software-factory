# Monitoring Distributed Systems (Site Reliability Engineering, chapter 6)

> **Source record**
> - **ID:** S-285
> - **Author / org:** Rob Ewaschuk, edited by Betsy Beyer (Google SRE); chapter of *Site Reliability Engineering* (O'Reilly, 2016), free online edition at sre.google
> - **Type:** article (book chapter, free online edition)
> - **Date:** 2016 (online edition page shows copyright 2017)
> - **URL:** https://sre.google/sre-book/monitoring-distributed-systems/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (via a page-to-text fetch; figures not inspected)
> - **Cited in:** —
> - **Agenda:** Q25
> - **Content policy:** notes only (copyrighted)

## Summary
The canonical SRE statement of alerting discipline. A notification that reaches a human (page, ticket or email) is expensive; it must be urgent, actionable, about a new problem, and require human judgment. Anything with a rote response should be automated rather than paged, anything non-urgent belongs on a dashboard or a ticket, and email alerts drown in noise. The chapter gives a checklist to run before adding any alerting rule, two case studies of noise being cut deliberately (Bigtable, Gmail), and asks teams to review page volume with management every quarter. It is the oldest well-tested answer to "how do automated detectors raise work for humans without burning them out", which is exactly Q25.

## Detailed notes
**Definitions.** An *alert* is a notification meant for a human, delivered as a page, a ticket, or an email ("alert spam"). White-box monitoring uses internal metrics and logs; black-box monitoring tests what users see. Black-box is good for paging (it fires only on real, current user impact); white-box is needed to diagnose.

**Why page sparingly.** Paging interrupts work and personal time, and too many pages make people ignore or "filter out" pages, so real ones are missed. Monitoring should not raise alerts on vague suspicion.

**Simplicity over cleverness.** Google avoids "magic" systems that learn thresholds or infer causality; complex dependency-aware alert logic has had limited success. Rules that catch real incidents should be simple, predictable and reliable. Signals and alerts that are rarely used should be removed. A 10 to 12 person SRE team typically has one, sometimes two, people mainly building and maintaining monitoring.

**Symptoms vs. causes.** Monitoring answers "what is broken" (symptom) and "why" (cause). Page mainly on symptoms; cause-based alerts are for debugging and should page only when the cause is definite and imminent. One team's cause is another team's symptom.

**Four golden signals.** Latency (split successes and errors), traffic, errors (explicit, implicit, by policy), saturation (including predicted exhaustion). Paging on these gives decent baseline coverage. Use histograms, not averages, because averages hide the tail.

**Checklist before adding a rule** (paraphrased):
- Does it detect a condition that is otherwise undetected, urgent, actionable, and user-visible now or soon?
- Will I ever be able to ignore it as benign? When, and how do I prevent that?
- Does it definitely mean users are hurt? Can drained traffic and test deployments be filtered out?
- Can I act on it? Is action urgent or could it wait until morning? Could the action be automated safely? Is the action a lasting fix or a workaround?
- Are other people already being paged for this, making this one redundant?

**Philosophy.** Every page should get an urgent response, and people can only do a few urgent things a day before fatigue. Every page should be actionable and need intelligence. Pages should be about novel problems or events not seen before. Rote, algorithmic responses are a red flag.

**Case study: Bigtable.** The SLO was on mean latency; a heavy tail made alerts fire constantly, much of it not actionable, and real problems were missed. The team temporarily relaxed the SLO to the 75th percentile, disabled email alerts, and used the freed time to fix root causes. This traded short-term alert coverage for long-term health.

**Case study: Gmail.** Alerts fired whenever the scheduler (Workqueue) de-scheduled individual tasks, which became unmaintainable with thousands of tasks. Tension between scripting a workaround and pushing for a real fix; the chapter treats scripted, rote pages as technical debt that management must prioritise fixing.

**Long run.** Heroic short-term availability burns people out; occasionally accepting a controlled loss of availability is worth it. Review page frequency (incidents per shift) in quarterly reports with management. Non-urgent problems go to dashboards, not email.

## Key quotes
1. "Every page should be actionable." (Alerting philosophy)
2. "If a page merely merits a robotic response, it shouldn't be a page." (Alerting philosophy)
3. "Pages with rote, algorithmic responses should be a red flag." (Gmail case study)
4. "Email alerts are of very limited value and tend to easily become overrun with noise" (Conclusion)
5. "Paging a human is a quite expensive use of an employee's time." (Setting reasonable expectations / philosophy)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 11: protect human attention with bounded digests | Pages must be few, urgent and actionable; non-urgent items go to dashboards/tickets; review page volume quarterly | ✅ confirmed (same principle, from SRE practice) |
| I-009 open question: how urgent must something be to skip the digest? | Only urgent, actionable, user-affecting, novel conditions should interrupt a person; everything else waits | ✅ gives a usable test |
| F-001 principle 3: deterministic first, recurring judgments graduate into code | A page with a rote response should be automated or fixed, not repeated | ✅ consistent |

## Relevance to our framework
- **(a) What agents may raise, with what evidence:** adopt the chapter's checklist as the **admission test for any agent-raised request**: is it new (not already known), actionable, does it show real user/business impact (symptom, not just a cause the agent suspects), and what is the concrete next action? A finding that fails any question is logged, not raised.
- **(b) Dedupe and noise control:** "are others already paged for this?" becomes a mandatory dedupe check against open work items before a request is created. Remove detectors whose raised items are routinely closed as "won't fix" (the rarely-useful alert rule).
- **(c) Prioritisation and budgets:** treat human attention as a fixed daily budget ("a few urgent responses a day"). Track **agent-raised items per review window** like pages per shift and report it in the monthly client review. When a detector blows the budget, follow Bigtable: loosen its threshold temporarily and fix root causes rather than tolerating noise.
- **(d) Human triage and approval:** only urgent, user-affecting items may interrupt (on-call, lane B); everything else goes to the "Needs you" digest (I-009). Items with a rote response should not go to a human at all; they become an automated playbook (with its own gate).
- **(e) Routing into lanes and tiers:** symptom-level, urgent findings route to lane B (AMS) with on-call; non-urgent improvements become backlog items for lane A. A repeated rote fix is a candidate for the auto-merge tier (F-006) once it has a deterministic check.
