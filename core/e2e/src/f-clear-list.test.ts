// Scenario (f), plan §15 and invariant 3: a model-access variable of the clear list set in the
// service's environment refuses every step at preflight, before any sandbox exists. Nothing of
// the variable reaches a step, a log row or the forge.
import { CLAUDE_CLEAR_LIST } from '@asf/api';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { MODEL_ID } from './support/repo.js';
import { itemFailReason, World } from './support/world.js';

const KEY_VALUE = 'sk-ant-api03-E2Eclearlistvalue0123456789abcdefABCDEF';

describe.skipIf(!hasDatabase)('(f) clear-list variable set', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('refuses the run at preflight with no sandbox; triage is refused too; nothing leaks', async () => {
    w = await World.create('f');
    const { key, runId } = await w.accepted();
    expect(CLAUDE_CLEAR_LIST).toContain('ANTHROPIC_API_KEY');

    // The owner's shell exports an API key; the service is restarted from it.
    await w.svc.stop();
    await w.start({ hostEnv: { PATH: '/usr/bin:/bin', ANTHROPIC_API_KEY: KEY_VALUE, CLAUDE_CODE_USE_BEDROCK: '1' } });
    const createsBefore = w.sandbox.execs.length;
    await w.tick();
    const s = await w.item(key);
    expect(s.item.state).toBe('failed');
    expect(s.run).toMatchObject({ id: runId, state: 'failed', reason: 'preflight', prNumber: null });
    const refused = (await w.events()).filter((e) => e.event === 'run.start_refused').map((e) => e.data);
    expect(refused).toEqual([{ check: 'preflight', rules: ['clear-list-variable'] }]);
    // Preflight runs before `create`: no sandbox, no exec, no push.
    expect(w.sandbox.execs.length).toBe(createsBefore);
    expect(await w.fakeSandbox.list()).toEqual([]);
    expect(await w.branches()).toEqual(['main']);

    // Triage is a step too: it is refused the same way.
    const other = await w.client.request({ app: w.app, text: 'Another change' });
    await w.tick();
    expect((await w.item(other.key)).item).toMatchObject({ state: 'failed', reason: 'preflight' });
    expect(await itemFailReason(w, other.key)).toBe('preflight');
    const row = (await w.client.needsYou({})).rows.find((r) => r.kind === 'failed-triage');
    expect(row).toMatchObject({ key: other.key, reason: 'preflight' });
    expect(w.sandbox.execs.length).toBe(createsBefore);

    const everything = JSON.stringify(await w.events()) + w.log.lines.join('\n');
    expect(everything).not.toContain(KEY_VALUE);
    expect(everything).not.toContain('ANTHROPIC_API_KEY');

    // Unset again (restart without it): retry runs.
    await w.svc.stop();
    await w.start({ hostEnv: { PATH: '/usr/bin:/bin', HOME: '/nonexistent' } });
    await w.client.retry({ key });
    await w.tick();
    const after = await w.item(key);
    expect(after.run).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    const build = w.sandbox.of('build-or-fix').at(-1);
    // v0.7 (3.1): on a key route the harness gets exactly the route's own variables (its base URL and
    // the placeholder), never a value from the host.
    const routeEnv =
      w.keyRoute === null
        ? {}
        : ((await w.svc.ctx.routes[w.keyRoute]?.prepare({ runId: 'r', modelId: MODEL_ID }))?.env ?? {});
    const cleared = Object.entries(build?.env ?? {}).filter(([k]) =>
      (CLAUDE_CLEAR_LIST as readonly string[]).includes(k),
    );
    expect(cleared.filter(([k, v]) => (routeEnv as Record<string, string>)[k] !== v)).toEqual([]);
  }, 60_000);
});
