# Review B (thinness): Agents and Runners v0

**Verdict:** fails value 1 twice. Both deltas can go. Two core agents, not three.

## Cut

| Item | Why | Instead |
|---|---|---|
| Lane `review` field and the `reviewer` agent | No client has named it. Safety does not rest on it: merge tiers use fixed checks, and a model can only raise a tier. A fresh context already exists: a run waiting for CI resumes in a new sandbox from branch, brief and run log (runtime) | `core:verify` writes the reviewer brief on the run's post-green resume. One invariant (below) |
| `replay` action and its invariant | No client need, Q21 has no sources, spike 2 doubts old commits install, and I-020 was adopted as "practice only" | A pilot lane, built from existing parts (below) |
| Per-run `pilot` environment | The draft calls this "none", but moving the value from deployment to run is a change | Filter on `factory.lane` and `factory.harness`, already on every span |
| `factory/replay/**`, auto-closed drafts, the `maxOpenPRs` exemption, replay-set sizes | Exist only for `replay` | Pilot pull requests are ordinary; one default of ten items |
| `core:score` | A skill that "judges nothing" is a saved view | A page in the upgrade guide: telemetry view by harness, plus forge check results |
| Digest line for pins with an end date | New service behaviour on an unverified provider fact | The update bot's pull request says it |
| `tier/coding-small`, `tier/reasoning-high` in `core` | No runner uses them on day one | Ship `tier/coding-mid`; add a tier with the runner that needs it |

## The pilot lane (no new surface)
A human-merged pull request adds `runners.next`, a local agent `implementer-next` (`extends: core:implementer`, `runner: next`) and `lanes.pilot` with a small `maxOpenPRs`. Real items go to the pilot lane and pass the ordinary gates. A person compares pass rate and cost per passed change by harness, then merges the promotion or removes the lane.

Losses:
- No backfill: a forced upgrade gets less evidence.
- Not paired, unless a person files the same brief on both lanes.
- A paired duplicate could auto-merge where the client has enabled auto-merge on those paths. The default policy has none. If it bites, add one invariant, not an action.
- **Unchecked:** how an item reaches a named lane when two lanes share a trigger (I-032: level sets the lane). If no way exists, solve that; it is smaller than `replay`.

Reopen `replay` when a client asks for backfill and spike 2 passes.

## Keep
- `implementer` and `sre`: different tools and skills, and an agent file is no new surface.
- Roles as skills; the AgentSpec mapping; body rules as a checklist.
- One runner on day one; exact pins; promotion as a human-merged pull request; rollback by `git revert`.
- The bot's `runners.next` pull request and a temporary `-next` tier: config only.

## Spec delta
**None.** No kind, field, trigger, action or telemetry attribute.

## Invariants
1. **New, one line:** the resume after green checks never restores a harness session. This keeps the reviewer brief plan-stripped.
2. Existing, unchanged: a model may raise a tier, never lower it; a run never approves or merges; no start without the pinned harness and model.

**Lost by dropping the reviewer:** a different runner for review, and a structural "exports no commits" (a post-green commit just reruns CI, inside limits). Reopen the `review` field when a client names either need.
