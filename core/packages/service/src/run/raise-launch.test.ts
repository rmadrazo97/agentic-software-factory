// V5-6: `LaunchInput.raise` from the effective config (plan-v0.5 §3.1 step 1), and the v0.5
// `status` fields (pure). The executor's argv is checked in `raise-launch-run.test.ts`.
import type { StepKind, WorkItem } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { launchRaise, withRaiseSkill } from './raise-launch.js';
import { v05ItemFields } from './status.js';

function config(agentTools: string[] | undefined, tools: string[] | null | undefined) {
  return {
    lane: {
      name: 'development',
      triggers: ['request'] as ['request'],
      agent: 'core:implementer' as const,
      intake: 'core:triage' as const,
      maxOpenPRs: 2,
      ...(agentTools === undefined ? {} : { agentTools }),
    },
    policy: {
      decisionDoors: ['cli' as const, 'console' as const],
      name: 'local',
      apps: {},
      areas: [],
      approveMerge: null,
      ceilings: {
        maxTurns: 80,
        timeoutMinutes: 60,
        maxOpenPRs: 3,
        models: [],
        ...(tools === undefined ? {} : { tools }),
      },
      deny: [],
    },
  };
}

describe('launchRaise', () => {
  const kinds: StepKind[] = ['triage', 'build', 'verify', 'fix', 'spec', 'onboard'];

  it('only build and fix, and only with `raise` in both lists', () => {
    for (const kind of kinds) {
      expect(launchRaise(kind, config(['raise'], ['raise'])), kind).toBe(kind === 'build' || kind === 'fix');
    }
    const off: [string[] | undefined, string[] | null | undefined][] = [
      [undefined, ['raise']],
      [[], ['raise']],
      [['raise'], undefined],
      [['raise'], null],
      [['raise'], []],
      [['other'], ['other']],
    ];
    for (const [agent, ceiling] of off) {
      for (const kind of kinds)
        expect(launchRaise(kind, config(agent, ceiling)), `${kind} ${agent} ${ceiling}`).toBe(false);
    }
  });
});

describe('v0.5 status fields', () => {
  it('a person’s item: origin person, no evidence, one occurrence; the run’s report, or null', () => {
    expect(v05ItemFields({ origin: 'person', raise: null }, null)).toEqual({
      origin: 'person',
      evidence: null,
      occurrences: 1,
      wouldAutoMerge: null,
      autoMergeBlockers: null,
    });
    // A record built before v0.5 has no origin.
    expect(
      v05ItemFields({} as Pick<WorkItem, 'origin' | 'raise'>, {
        wouldAutoMerge: false,
        autoMergeBlockers: ['agent-raised'],
      }),
    ).toEqual({
      origin: 'person',
      evidence: null,
      occurrences: 1,
      wouldAutoMerge: false,
      autoMergeBlockers: ['agent-raised'],
    });
  });

  it('an agent item: its label and occurrences, never its text or key', () => {
    const fields = v05ItemFields(
      {
        origin: 'agent',
        raise: {
          raisedBy: 'core:implementer',
          raisedRunId: '00000000-0000-4000-8000-000000000001',
          private: false,
          evidence: 'checked',
          occurrences: 4,
          closeReason: null,
          closedAt: null,
          regressionOf: null,
        },
      },
      { wouldAutoMerge: null, autoMergeBlockers: null },
    );
    expect(fields).toEqual({
      origin: 'agent',
      evidence: 'checked',
      occurrences: 4,
      wouldAutoMerge: null,
      autoMergeBlockers: null,
    });
  });
});

describe('withRaiseSkill', () => {
  const skill = { name: 'core:raise', body: '# Raise\nCall it once.\n' };
  it('appends the pack’s raise skill after the kit text, separated as the kit parts are', () => {
    expect(withRaiseSkill('card\n', { skills: { raise: skill } } as never)).toBe('card\n\n# Raise\nCall it once.\n');
    expect(withRaiseSkill('card', { skills: { raise: skill } } as never)).toBe('card\n\n# Raise\nCall it once.\n');
  });
  it('adds nothing for a pack that ships no raise skill', () => {
    expect(withRaiseSkill('card\n', { skills: {} } as never)).toBe('card\n');
  });
});
