# F-008: Intent to spec — triage on two axes, ask only what the repo can't answer, write a short delta spec; all as skills

> **Finding** · **ID:** F-008 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q1 · **Sources:** S-166 to S-189 · **Ideas:** I-029 to I-032 · **Feeds:** Phase 3 (operating model), Q24 (factory as code)

## Conclusion
Spec depth must scale with the request; one spec workflow for every size fails (a small bug became 16 acceptance criteria; 1,300 lines to show a date) [S-167, S-188, S-189]. The factory runs **three skills, no framework code**: **(1) triage** classifies each request on two axes, **size** (blast radius) and **risk/ambiguity**, and routes it to the smallest path that fits; **(2) interview** researches the repo first, asks only what it can't answer, in capped, ranked questions with a recommended answer, and stops when a fresh builder would have no material questions; **(3) spec** writes one short markdown file of **delta requirements with WHEN/THEN scenarios**, each linked to a test, which becomes the validation contract (F-007). The human approves intent and acceptance criteria at their permission level (F-005), and that approval also sets the change's shipping lane (F-006).

## Routes

| Route | When | Questions | Artifact | Approval |
|---|---|---|---|---|
| **Direct** | Trivial, low risk ("add a button") | None | The request itself | Per shipping lane |
| **Brief** | Small, clear | 0–3 | Intent + acceptance criteria | Requester, one click |
| **Spec** | Medium, or any risk flag | ≤5, ranked, with recommended answers | `SPEC.md`: delta requirements + scenarios + tests | Requester or owner |
| **Program** | Large or cross-cutting | Interview, then split | Several small specs, each its own change | Owner, before build |

Risk flags (sensitive area, ambiguous, cross-cutting, irreversible) push even small changes up a route [S-166, S-172]. Bugs use *current / expected / unchanged* behaviour [S-176].

## Evidence
- **Two axes and routes:** BMAD v7 starts with the smallest process that fits, sizes by blast radius, and keeps the routing rule in plain English in config [S-166]. Factory triages by type, priority, repo, team and workflow, and acts only on high-confidence matches [S-170]. Kiro picks the spec type by request kind [S-176]. Devin: a task of ≤3 human-hours fits one session; tracker labels pick the skill [S-171].
- **Interview with a stopping rule:** "interview me until you could write the spec", then build in a fresh session, with a read-only reviewer checking the diff against the spec [S-169, S-179, S-183]. Spec Kit caps open questions (3 in a draft, 5 per clarify pass), one at a time, each with a recommended answer [S-174]. Superpowers has a fresh subagent read the design cold and list open questions; nothing is built before approval [S-180]. Ask/don't-ask lists packaged as a skill [S-184]; one question at a time into `spec.md` [S-182].
- **Triage first:** check whether it already exists or was rejected before [S-180, S-181]; unclear items wait in triage with targeted questions in the requester's thread [S-173].
- **Spec format:** OpenSpec change folders with ADDED/MODIFIED/REMOVED requirements merged into living specs [S-175]; Tessl links each requirement to its test and code, and adds behaviour found after the build back to the spec [S-177]. A good issue has a problem, acceptance criteria and file pointers [S-172].
- **Approval sets autonomy:** Factory's spec approval also sets the autonomy level [S-170]; humans lock the intent block [S-166].
- **Prototypes are evidence, not the spec:** Uber's lists say when to prototype first vs. write the PRD first [S-185]; a short narrative plus edge cases plus prototype [S-186]. Agencies turn discovery-call transcripts into drafts with a skill but keep client conversations human [S-187].

## Implications
1. Three skills (triage, interview, spec) ship as framework **content**; routes and thresholds are plain-language rules in the factory manifests (Q24).
2. The spec's scenarios **are** the validation contract (F-007): no separate test plan.
3. Approval at the requester's level (F-005) sets the shipping lane (F-006).
4. Spec files live in the client repo as living specs, updated by delta on merge.

## Changelog
- 2026-11-29: created from the Q1 research batch.
