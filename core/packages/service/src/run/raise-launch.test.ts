// V5-6: `LaunchInput.raise` from the effective config (plan-v0.5 §3.1 step 1), and the v0.5
// `status` fields. A launch without `raise` in both `tools` lists carries no raise tool.
import { RAISE_TOOL_ID, type StepKind, type WorkItem } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { launchRaise } from './raise-launch.js';
import { v05ItemFields } from './status.js';
import { hasDatabase, makeWorld, queuedRun, type World } from './testing/env.js';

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
      for (const kind of kinds) expect(launchRaise(kind, config(agent, ceiling)), `${kind} ${agent} ${ceiling}`).toBe(false);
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
    expect(v05ItemFields({} as Pick<WorkItem, 'origin' | 'raise'>, { wouldAutoMerge: false, autoMergeBlockers: ['agent-raised'] })).toEqual({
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

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

describe.skipIf(!hasDatabase)('the build step’s launch', () => {
  async function buildArgv(agentTools: string[] | undefined, tools: string[] | null | undefined): Promise<string> {
    w = await makeWorld('raise-launch');
    const cfg = w.applied.config;
    if (!cfg) throw new Error('no config');
    if (agentTools === undefined) delete cfg.lane.agentTools;
    else cfg.lane.agentTools = agentTools;
    if (tools === undefined) delete cfg.policy.ceilings.tools;
    else cfg.policy.ceilings.tools = tools;
    await queuedRun(w);
    await w.run.worker.tick();
    const argv = JSON.stringify(w.sandbox.execLog.map((x) => x.req.argv));
    expect(argv).toContain('--allowedTools');
    return argv;
  }

  it('carries the raise tool when both lists hold `raise`', async () => {
    expect(await buildArgv(['raise'], ['raise'])).toContain(RAISE_TOOL_ID);
  });

  it.each([
    ['no agent tools', undefined, ['raise']],
    ['no ceilings.tools', ['raise'], undefined],
    ['ceilings.tools null', ['raise'], null],
    ['the agent lacks it', [], ['raise']],
  ] as const)('carries none with %s', async (_name, agent, ceiling) => {
    expect(await buildArgv(agent ? [...agent] : undefined, ceiling === null ? null : ceiling ? [...ceiling] : undefined)).not.toContain(
      RAISE_TOOL_ID,
    );
  });
});
