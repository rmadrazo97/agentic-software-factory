# F-019: Agents and runners — two core agents; runners scored as harness + model pairs on the client's own work

> **Finding** · **ID:** F-019 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q21, with F-001 roles · **Sources:** S-388 to S-393, with S-165, F-001, F-006; ideas I-017, I-020, I-028 · **Feeds:** [agents design](../../docs/agents/README.md)

## Conclusion
Scores depend on the harness and the model together: changing the scaffold alone moved results by up to 15–22 points, and infrastructure noise by about 6 [S-391, S-392]. Practitioners build small regression sets (20–50 tasks) from real work [S-389, S-390]. Upgrades change cost and behaviour, sometimes sharply [S-393]. Providers announce deprecations 60 days to 6 months ahead [S-388].

So `core` ships two agents (`implementer`, `sre`). Every other role is a skill. Review is `core:verify`, run after green checks in a fresh sandbox; its brief is advisory. A candidate runner is scored by an offline `replay`:
- it publishes nothing
- both pairs run three times
- they are graded by the merged tests, which the candidate never saw

Promotion is a human-merged `runners` change. Harnesses are pinned by digest, and a retirement date queues runs rather than falling back silently.

## Changelog
- 2026-11-29: created from the agents design, upgrade research and three Fable reviews, checked against the framework values (ADR-0005).
