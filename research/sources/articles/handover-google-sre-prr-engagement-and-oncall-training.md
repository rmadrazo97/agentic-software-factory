# The Evolving SRE Engagement Model (ch. 32) + Accelerating SREs to On-Call and Beyond (ch. 28), *Site Reliability Engineering* (Google)

> **Source record**
> - **ID:** S-425
> - **Author / org:** Google SRE. Ch. 32 by Acacio Cruz and Ashish Bhambhani (ed. Betsy Beyer, Tim Harvey); ch. 28 by Andrew Widdowson (ed. Shylaja Nukala). From *Site Reliability Engineering* (O'Reilly, 2016), free online at sre.google
> - **Type:** article (two book chapters, online edition)
> - **Date:** 2016 (book publication)
> - **URL:** https://sre.google/sre-book/evolving-sre-engagement-model/ + https://sre.google/sre-book/accelerating-sre-on-call/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (both chapters, online edition)
> - **Cited in:** —
> - **Agenda:** Q6, Q20
> - **Content policy:** notes only (copyrighted; no licence statement found on the pages)

## Summary
These two chapters describe the best-documented in-house handover practice in industry: how a development team hands a running service to a different team (SRE) that must operate and change it, and how that team brings new people to the point of being trusted on call. Chapter 32 defines the **Production Readiness Review (PRR)**: agree SLOs and training, analyse the service against a checklist and recent postmortems, fix gaps jointly, **train** the receiving team, then transfer responsibilities *progressively* while the original developers stay available. It then argues that handover-by-review does not scale (2–3 SREs for 2–3 quarters per service) and that codifying production practice into a supported **platform** makes services ready by design (about one SRE for one quarter). Chapter 28 gives the training side: ordered learning paths, a checklist with comprehension questions, reverse engineering, postmortem reading, "Wheel of Misfortune" role play, controlled breakage, newcomers updating docs, shadow and reverse-shadow on-call, and access widened only as learning is shown.

## Detailed notes
**Ch. 32, engagement models.**
- Services usually start without SRE. Not every service gets SRE: some get only the Production Guide (documentation) or a short consultation (1–2 SREs, a few hours). Long-term engagement is reserved for services that grew by orders of magnitude or became critical dependencies.
- **Simple PRR model** (late, for launched services; 1–3 SREs). Objectives: verify the service meets production standards and its owners can work with SRE; improve reliability and reduce expected incidents. Phases:
  1. *Engagement:* agree SLO/SLA, potentially disruptive reliability changes, and training schedules.
  2. *Analysis:* learn the service; check maturity against a service-specific checklist (e.g., do updates touch too much at once, are dependencies the right serving instances, are user-visible failures instrumented and alerted); review recent incidents and postmortems.
  3. *Improvements and refactoring:* prioritised by reliability impact, negotiated and done jointly with developers.
  4. *Training:* the PRR reviewers own training the whole SRE team, helped by developers: design overviews, request-flow deep dives, production setup, hands-on operational exercises. Training "unblocks onboarding".
  5. *Onboarding:* responsibilities (parts of operations, change management, access rights) move progressively; the dev team stays available to back up and advise for a period.
  6. *Continuous improvement:* keep standards as the service changes; feed lessons into postmortems, change reviews and the Production Guide. Example: developers stay on the on-call rotation and join weekly on-call meetings.
- **Early engagement model:** SRE joins at design/build and takes over during or after build.
- **Disengagement:** a service may not warrant SRE; staying with the dev team is a positive outcome when it is reliable and low-maintenance.
- **Frameworks and SRE platform.** Problems with per-service onboarding: slow and serialised (2–3 SREs, 2–3 quarters each), features rebuilt per service, local fixes not shared. Solution: codify best practice into supported frameworks (Java, C++, Go) with a common control surface; SRE runs the platform (load shedding, overload, traffic, logging, monitoring), product teams handle application bugs and their own on-call. Framework onboarding: usually one SRE over one quarter. Platform teams are sized to the platform, not to the number of services.

**Ch. 28, getting people to on-call.**
- Trust is the base: on-callers must know how the system works, diagnose the unusual, ask for help, act under pressure.
- Table of recommended patterns vs anti-patterns: cumulative learning, reverse engineering, postmortems, contained realistic breakage, role play, early shadowing and real project work, vs "trial by fire" on tickets, checklist-only training, hiding outages and giving juniors leftovers.
- *On-call learning checklist* per area: key experts, critical documents, things to internalise, and comprehension questions that a mentor reviews before the learner advances. Access ("powerups") goes from read-only to production-mutating as sections are completed.
- *Reverse engineering* a production service without owner help, then presenting a diagram of a real stack slice to a senior SRE.
- *Five practices:* (1) curated postmortems as teaching material, reading clubs; (2) "Wheel of Misfortune" role play, 30–60 min, often from real outages, with a game master; (3) break and fix real things on a diverted instance, e.g., a quarterly exercise predicting behaviour of a degraded stack and checking against monitoring; (4) documentation as apprenticeship: newcomers fix stale on-call docs with experts; (5) shadow on-call early (copies of pages in business hours; listed as postmortem co-authors), then reverse shadow (learner primary, senior watches).
- Going on-call is gated by a final exam or completed checklist; learning continues through recorded team presentations.

## Key quotes
1. "The Training phase unblocks onboarding of the service by the SRE team." (ch. 32, Onboarding)
2. "Onboarding each service required two or three SREs and typically lasted two or three quarters." (ch. 32, Lessons Learned)
3. "Any type of training is better than random tickets and interrupts" (ch. 28, Learning Paths That Are Cumulative and Orderly)
4. "Yet it's unfair to make newbies wait until their first real page to have a chance to learn and retain knowledge." (ch. 28, Shadow On-Call Early and Often)
5. "Outdated documentation is less of a problem for senior SREs who are already up to speed" (ch. 28, Documentation as Apprenticeship)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Vision: comprehension artefacts (ADRs, docs, runbooks) are deliverables | Google treats docs as one input; the receiving team takes over only after hands-on training, and access widens with demonstrated learning | ⚠️ partial: artefacts necessary, not sufficient |
| New-product: `HANDOVER.md` with rollback and restore commands | Consistent with PRR analysis items; the PRR adds rehearsal (role play, controlled breakage) before handover | ✅ consistent, lighter |

## Relevance to our framework
- **(a) Pattern:** (1) *progressive handover with the giver on standby*: the receiving team takes responsibilities step by step while the originators stay available; (2) *rehearse, don't read*: a Wheel-of-Misfortune drill from a real incident and a reverse-shadow period prove the client can operate the system; (3) *platform over per-service handover*: put production practice in the shared platform so each app needs less transfer. Our factory is that platform for the client; the packs and gates carry the practice.
- **(b) Lightest adoption:** add a "reverse shadow" stage to Line B exit: for a few weeks the client's owner runs the "Needs you" queue, Policy changes and one incident drill as primary, while we watch and only advise. The drill reuses a real past run failure or incident; the comprehension-question checklist can be generated per app from `context/` and answered by the client, checked by a person. No new component; evidence lands in the handover PR.
- **(c) Values:** serves **9 The client owns it** and **5 Safe by structure** (access and rights widen as learning is shown, like our levels in F-005). Strains **8 Protect human attention** (drills cost client hours) and **1 Thin** if a training programme grows; keep it to one drill and one reverse-shadow window, sized to the client.
