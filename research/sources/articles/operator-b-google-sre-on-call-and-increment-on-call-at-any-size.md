# Google SRE book, chapter 11 "Being On-Call" (+ Increment, "On-call at any size")

> **Source record**
> - **ID:** S-462
> - **Author / org:** Andrea Spadaccini, edited by Kavita Guliani, in *Site Reliability Engineering* (Google, O'Reilly 2016); Increment Staff (Stripe's *Increment* magazine, issue 1)
> - **Type:** article (book chapter published free online; magazine article)
> - **Date:** SRE book 2016; Increment April 2017
> - **URL:** https://sre.google/sre-book/being-on-call/ (+ https://increment.com/on-call/on-call-at-any-size/)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: both pages were read through a summarising fetch with targeted follow-up questions; numbers and quotes below were confirmed in those reads. Chapter author and editor credit and the CC BY-NC-ND 4.0 licence were confirmed on the page.
> - **Cited in:** —
> - **Agenda:** Q16, Q32
> - **Content policy:** notes only (SRE book is CC BY-NC-ND 4.0; Increment is copyrighted), short quotes

## Summary
The two most-cited baselines for sizing on-call. Google's SRE chapter sets the numbers: at most 25% of an engineer's time on-call, **eight engineers minimum for a single-site 24/7 rotation** (six per site for two sites), a **5-minute** response for user-facing services and **30 minutes** for less critical ones, at most **two incidents per 12-hour shift** because one incident with its post-mortem takes about six hours, and every page must be actionable. Increment's survey of on-call by company size says the smallest companies bootstrap with three primitives (a notifier, a chat tool, monitoring), that "24/7 coverage with only two or three engineers can be a punishing experience", and that a sustainable rotation needs around eight people. Together they show that a solo or 2–3 person firm **cannot honestly sell a 24/7, 5-minute response**, and must shape the promise instead.

## Detailed notes

### SRE book, "Being On-Call"
- **Time budget**: at most 50% of SRE time on operational work, and at most 25% on-call.
- **Team size**: single-site 24/7 with week-long shifts needs at least **8** engineers; dual-site at least **6 per site**. Teams should be big enough that each engineer is on-call once or twice a quarter, which also keeps production knowledge fresh.
- **Response times**: 5 minutes for user-facing or time-critical services; 30 minutes for less time-sensitive ones. The response time is set by the business need, and the service's SLO drives it.
- **Load**: at most two incidents per 12-hour shift, because handling one, including root cause, post-mortem and fixes, takes about six hours; the paging distribution should be flat with a median of zero.
- **Primary/secondary**: the secondary may catch missed pages or do non-urgent work; related teams can act as each other's secondary.
- **Follow-the-sun** across sites removes night shifts at the cost of coordination.
- **Compensation**: time off or cash, capped, which caps how much on-call any one person takes on.
- **Operational overload** remedies: reduce noisy alerts, loan an experienced engineer, share goals with developers, in the extreme give the pager back to the developer team.
- **Alerts** must be actionable; clear escalation paths and well-defined incident management procedures reduce stress-driven mistakes.

### Increment, "On-call at any size"
- **1–10 people**: the product must work even with few users, because paying customers and investors expect it; bootstrap with a notification tool (e.g. PagerDuty), a chat tool, and monitoring (health checks, metrics, dashboards). Advantages: clear accountability and a team that knows the whole system. Downsides: hardening alerts competes with feature work, and 24/7 coverage with two or three engineers is punishing.
- **11–100**: grow to e.g. an eight-engineer two-layer rotation (one week per month on-call); route incidents to the rotation, not to the few veterans; add DR validated at least annually, centralised logs and errors, rollback over fix-forward, incident levels, post-mortems, incident commanders who coordinate rather than debug.
- **101–1,000**: teams own their services with a **backstop rotation** of senior engineers; runbooks linked from every alert; canaries and automatic rollback of degraded releases.
- **Larger**: alert deduplication and metrics, actionable-only alerts, failure injection, automated remediation replacing runbooks, follow-the-sun.

## Key quotes
1. "The minimum number of engineers needed for on-call duty from a single-site team is eight" (SRE book)
2. "All paging alerts should also be actionable." (SRE book)
3. "SRE teams should be sized to allow every engineer to be on-call at least once or twice a quarter" (SRE book)
4. "providing 24/7 coverage with only two or three engineers can be a punishing experience." (Increment)
5. "It is critical that incidents are routed to the rotation" (Increment)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003 lane B: urgent questions go "to the digest, or on-call for urgent incidents" | Both sources assume a rotation exists; a real 24/7 one needs about eight people | ⚠️ our design names on-call without saying who; at Solo and Startup there is no rotation to hand to |
| Telemetry: "the service pages operator chat for the three `ERROR` cases" | Consistent with "all pages actionable" and a flat, near-zero page rate | ✅ consistent; three pages only is the right order of magnitude |
| Security: "Falco; tamper → kill: …nobody reads alerts at Solo" | Consistent with Increment's point that small teams cannot harden and staff many alerts | ✅ consistent |

## Relevance to our framework
- **Fits:** Q16 "who answers at 3 a.m."; telemetry paging (three service pages to operator chat); F-003 lane B (AMS read-only in production); runtime "what survives a crash" (most failures self-heal by requeue).
- **(a) Pattern.** On-call is sized from the promise: response time × hours covered × people. Below about eight people, do not promise 24/7 minutes; design the system so night pages are near zero and actionable, and use a backstop rather than a rotation.
- **(b) Lightest adoption for a solo or 2–3 person firm.** (1) Sell **business-hours response** (e.g. next business morning for the factory itself) as the default tier; the factory is a development tool, so a factory outage queues runs and loses no client production state (runtime: Postgres and branches are durable). (2) The client's **production** on-call stays with the client or their existing provider (F-001: AMS is read-only in production by default); our factory never needs to wake us. (3) The three service `ERROR` pages go to one chat channel with phone push for the operator on duty; with two or three people, a weekly "pager week" plus the other person as backstop, no night response promised. (4) Each page links a one-page runbook; repeated pages become fixes. (5) An optional paid 24/7 add-on only when we can staff it, or via a partner.
- **(c) Values.** Serves *protect human attention* (our own attention is the scarce resource) and *safe by structure* (the factory fails closed and queues, so waiting until morning is safe). Strains client expectations; the contract and compliance sheet must state the response tier plainly.
