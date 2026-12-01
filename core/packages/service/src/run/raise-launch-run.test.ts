// V5-6: a build step's launch on the real store and the seams fakes (plan-v0.5 §3.1 step 1): the
// harness lists the raise tool only when the effective agent's `tools` and `ceilings.tools` both
// hold `raise`. A launch without `raise` in both lists carries no raise tool.
import { RAISE_TOOL_ID } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { hasDatabase, makeWorld, queuedRun, type World } from './testing/env.js';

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
    expect(
      await buildArgv(agent ? [...agent] : undefined, ceiling === null ? null : ceiling ? [...ceiling] : undefined),
    ).not.toContain(RAISE_TOOL_ID);
  });
});
