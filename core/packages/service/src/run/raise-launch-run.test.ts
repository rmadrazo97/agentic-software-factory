// V5-6: a build step's launch on the real store and the seams fakes (plan-v0.5 §3.1 step 1): the
// harness lists the raise tool only when the effective agent's `tools` and `ceilings.tools` both
// hold `raise`. A launch without `raise` in both lists carries no raise tool.
import { RAISE_TOOL_ID } from '@asf/api';
import { corePack } from '@asf/pack-core';
import type { LaunchInput } from '@asf/seams';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasDatabase, makeWorld, queuedRun, type World } from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

describe.skipIf(!hasDatabase)('the build step’s launch', () => {
  let launches: LaunchInput[] = [];
  async function buildArgv(agentTools: string[] | undefined, tools: string[] | null | undefined): Promise<string> {
    w = await makeWorld('raiselaunch');
    const harness = w.harness;
    const launch = harness.launch.bind(harness);
    launches = [];
    vi.spyOn(harness, 'launch').mockImplementation((i) => {
      launches.push(i);
      return launch(i);
    });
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

  it('carries the raise tool when both lists hold `raise`, and the raise skill in that kit text only', async () => {
    expect(await buildArgv(['raise'], ['raise'])).toContain(RAISE_TOOL_ID);
    const skill = corePack.skills.raise?.body;
    expect(skill).toBeTruthy();
    const build = launches.find((l) => l.kind === 'build');
    expect(build?.raise).toBe(true);
    expect(build?.kitText).toContain(skill);
    // The skill is appended after the step's own kit text (V5-10 choice 1), never in it.
    expect(corePack.kitText.build).not.toContain(skill);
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
    // No tool, no skill: a run without the tool is never told to call it.
    const build = launches.find((l) => l.kind === 'build');
    expect(build?.raise).toBeUndefined();
    expect(build?.kitText).not.toContain(corePack.skills.raise?.body ?? '\0');
  });
});
