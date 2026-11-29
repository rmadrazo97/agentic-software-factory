# Ideas

Ideas worth keeping: from sources, or your own. Each card has a status you control:
`candidate` (flagged, not yet judged) → `liked` (you want it considered) → `adopted` (used in the design) or `rejected` (with a reason). Start new ones from the [template](_template.md).

The ideas below were flagged by Claude while processing your sources (I-007 to I-012 come from F-003, I-013 to I-017 from F-004). Verdicts were set on 2026-11-29 in the [decision log](../../docs/decisions/README.md). Four stay `candidate` because nothing needs them yet: I-001, I-014, I-033 and I-039.

| ID | Idea | Status | Origin | Agenda |
|---|---|---|---|---|
| [I-001](I-001-paired-eval-cases.md) | Paired eval cases | candidate | S-034 | Q3 |
| [I-002](I-002-plan-by-expected-pain.md) | Plan by "expected pain" | rejected | S-002 | Q1 |
| [I-003](I-003-rules-in-code-not-prompts.md) | Enforce rules in code, explain them in prompts | adopted | S-034, S-025, S-030 | Q3 |
| [I-004](I-004-decisions-nobody-made.md) | A layer before the stack: "the decisions nobody made" | adopted (modified) | S-033, S-028 | Q1 |
| [I-005](I-005-executive-summary-checkpoint.md) | Executive-summary checkpoint before verification | rejected | S-010 | Q6 |
| [I-006](I-006-observe-mode-before-enforcement.md) | Observe mode before enforcement | rejected | S-015 | Q5 |
| [I-007](I-007-three-lanes-one-system.md) | Three lanes, one system | adopted | S-058, S-088, S-085 | Q9 |
| [I-008](I-008-assignee-and-delegate.md) | Accountable assignee, executing delegate | adopted | S-089, S-082, S-067 | Q9 |
| [I-009](I-009-needs-you-digest.md) | A "Needs you" digest with review windows | adopted | S-059, S-075, S-076, S-065 | Q9 |
| [I-010](I-010-review-budget-wip-limit.md) | Review budget as the work-in-progress limit | adopted | S-079, S-080, S-070 | Q9 |
| [I-011](I-011-risk-tiered-approvals.md) | Risk-tiered approvals instead of one human gate | adopted | S-077, S-069, S-090, S-080 | Q9 |
| [I-012](I-012-contributor-tiers-in-git.md) | Contributor tiers by role, enforced in git (now Ship / Build / Propose) | adopted | S-067, S-057, S-066, S-073 | Q9 |
| [I-013](I-013-one-server-thin-clients.md) | One execution server, thin clients | adopted | S-097, S-100, S-115 | Q10 |
| [I-014](I-014-thread-is-a-run.md) | A chat thread is a factory run | candidate | S-107, S-109, S-110, S-111 | Q10 |
| [I-015](I-015-act-as-requester.md) | Act as the person who asked | rejected | S-120, S-121, S-119 | Q10 |
| [I-016](I-016-interface-ladder-by-size.md) | Interface ladder by company size | adopted (modified) | S-123, S-122, S-121 | Q10 |
| [I-017](I-017-skills-in-agent-skills-format.md) | Write every skill in the Agent Skills format | adopted | S-095, S-096, S-097, S-099 | Q10 |
| [I-018](I-018-doors-not-a-harness.md) | Doors, not a harness | adopted (yours) | own idea · S-044, S-039 | Q10 |
| [I-019](I-019-fail-closed-lanes.md) | Fail-closed shipping lanes | adopted | S-136, S-145, S-130, S-126 | Q22 |
| [I-020](I-020-shadow-then-promote.md) | Shadow, then promote | adopted (modified) | S-125, S-143, S-128, S-136 | Q22 |
| [I-021](I-021-reviewer-brief.md) | A brief, not a diff | adopted | S-143, S-147, S-146, S-144 | Q22 |
| [I-022](I-022-bootstrap-then-persist-verify.md) | Bootstrap verification, then save it as a skill | adopted | S-149, S-162, S-155 | Q23 |
| [I-023](I-023-validation-contract-first.md) | Validation contract before code | adopted | S-151, S-152 | Q23 |
| [I-024](I-024-explore-then-freeze.md) | Explore live, then freeze into a fixed test | adopted | S-160, S-158 | Q23 |
| [I-025](I-025-necessity-pruning-gate.md) | Necessity pruning before a change ships | adopted (modified) | S-165 | Q22 |
| [I-026](I-026-model-decides-code-dispatches.md) | The model decides, plain code dispatches | adopted | S-165 | Q4 |
| [I-027](I-027-attempt-records-prune-lessons.md) | Keep each attempt; prune unused lessons | adopted (modified) | S-165 | Q22 |
| [I-028](I-028-held-out-self-improvement.md) | Judge factory self-improvement on held-out cases | adopted (modified) | S-165 | Q22 |
| [I-029](I-029-two-axis-triage.md) | Two-axis triage, smallest route | adopted | S-166, S-170, S-176 | Q1 |
| [I-030](I-030-capped-interview.md) | Capped interview with a stopping rule | adopted | S-174, S-180, S-169 | Q1 |
| [I-031](I-031-delta-specs-linked-to-tests.md) | Delta specs linked to tests | adopted | S-175, S-177, S-176 | Q1 |
| [I-032](I-032-approval-sets-lane.md) | Spec approval sets the shipping lane | adopted | S-170, S-166 | Q1 |
| [I-033](I-033-data-context-pack.md) | Optional data-context pack (Auto Ontology) | candidate | S-246 | Q2 |
| [I-034](I-034-draft-certify-learn-context.md) | Draft, certify, learn for context | adopted (modified) | S-246 | Q2 |
| [I-035](I-035-readiness-gates-lanes.md) | Readiness levels gate the lanes | adopted | S-220, S-224 | Q2 |
| [I-036](I-036-onboarding-pr.md) | One onboarding PR, nothing runs before merge | adopted | S-242, S-222 | Q2 |
| [I-037](I-037-apps-detected-then-declared.md) | Apps graph: detect, then declare only what's missed | adopted (revised) | S-240, S-241, S-226, S-236 | Q2 |
| [I-038](I-038-cross-app-change-one-item.md) | A cross-app change is one work item | adopted (revised) | S-232, S-229, S-235 | Q2 |
| [I-039](I-039-layered-code-intelligence.md) | Layered code intelligence as packs | candidate | S-243, S-244, S-245 | Q2 |
