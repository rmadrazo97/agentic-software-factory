// The deviation register (plan-ofs §6.9): where ASF profile 1 reads an OFS tree with other runtime
// semantics than OFS gives it. Each row has a notice in `factory explain deviations` (WP8b) and a
// test. Data only: no function, no import.

export interface OfsDeviation {
  /** A stable key (`factory explain deviations.<id>`). */
  readonly id: string;
  /** What OFS says. */
  readonly ofs: string;
  /** What ASF profile 1 does instead. */
  readonly asf: string;
  /** Why. */
  readonly why: string;
}

export const OFS_DEVIATIONS: readonly OfsDeviation[] = [
  {
    id: 'skills-attachment',
    ofs: 'skills/** is available to every worker',
    asf: 'attachment only (§6.7)',
    why: 'skill text must not reach triage or autopilot classification unasked',
  },
  {
    id: 'foreman',
    ofs: 'the foreman is an agent that drives the root scope',
    asf: 'the foreman is the deterministic service; its worker body and stages/merge.md are never sent to a model',
    why: 'P4: the pipeline is deterministic',
  },
  {
    id: 'when-keys',
    ofs: 'when is prose judged by the scope worker',
    asf: 'an asf: key bound to a predicate',
    why: 'P4: the pipeline is deterministic',
  },
  {
    id: 'automation-targets',
    ofs: 'automations may target workers; the body is the run prompt',
    asf: 'stage targets only; the body must be empty',
    why: 'no free text appended to runs',
  },
  {
    id: 'factory-secrets',
    ofs: 'factory secrets are granted to runs',
    asf: 'a catalogue; grants come from workerDefaults.secrets, narrowed per app',
    why: 'least privilege',
  },
  {
    id: 'auth-environment',
    ofs: 'harness.auth.source: environment means environment variables',
    asf: 'the seat proxy supplies the credentials',
    why: 'the seat route',
  },
  {
    id: 'repository-clone',
    ofs: 'non-deferred repositories are eagerly cloned',
    asf: 'mounted per app readers (narrower)',
    why: 'MAP rules',
  },
  {
    id: 'runner-image',
    ofs: 'the runner dockerImage boots the sandbox',
    asf: 'an identity string checked against the template or the local VM; never pulled',
    why: 'E2B template / Lima VM',
  },
  {
    id: 'stage-io',
    ofs: 'stage inputs and outputs bind data',
    asf: "documentation only; the engine's typed records carry data",
    why: 'determinism',
  },
  {
    id: 'stdin-envelopes',
    ofs: 'prompt text lives in OFS slots',
    asf: 'stdin envelopes live in x-asf/kit/ (user-message data, not system prompt)',
    why: "today's stdin design",
  },
];
