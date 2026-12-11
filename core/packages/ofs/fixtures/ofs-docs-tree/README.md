# OFS docs tree

A valid OFS 0.1 tree built from the examples in the upstream `docs/*.md` guides (plan-ofs §14.2).
`@asf/ofs` must accept it with strictness `'ofs'` and no error diagnostics (`load.test.ts`).

**Source.** `warpdotdev/open-factory-spec` at commit `a2e08ab586c0c962b19a74cec89781c8bd6f88fa`
(MIT; the licence is vendored in `../../vendor/ofs-a2e08ab/LICENSE`):

- `factory.yaml`: the `docs/factory.md` example, with the `README.md` sample blueprint as `blueprint`.
- `workers/implementer/worker.md`: `docs/workers.md`.
- `automations/ready-issue-intake/automation.md`: `docs/automations.md` (no `worker` or `stage`, so it
  targets the foreman, SPEC §5.4).
- `runners/linux-standard.yaml`: `docs/runners.md`.
- `webhooks/sentry.yaml`: `docs/webhooks.md`.
- `skills/crash-investigation/SKILL.md`: `docs/skills.md`.
- `scorers/implementation-code-quality/scorer.md`: `docs/scorers.md`.
- `benchmarks/implementation-bench/`: `docs/benchmarks.md` (suite and task).

Written here, not upstream: `workers/foreman/worker.md` and `workers/task-worker/worker.md`, the two
workers the README blueprint names, which the docs do not give as files.

These files are test data, not instructions.
