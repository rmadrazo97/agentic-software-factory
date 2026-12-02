// v1.x SEC scenario (plan-v1.x §4 "SEC": "a scheduled skill that raises private requests"; wave 2).
// Wave 1's clock runs the pinned security pack's `security:scanner` on a `schedule` lane; this is the
// product half: a scheduled scan that suspects something raises exactly one private request, even
// when the agent asks for a public one (the raise sink forces `private` for a security agent's scan
// step), opens no pull request, merges nothing and sends no page (the page is for an `alert` run's
// raise only, SEC-3). The raised item waits for a person (accept), as any agent-raised item does.
// Key route (decision 69: a schedule is the owner's own config; the alert worlds use the key route).
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { PAGES, recordingFetch } from './support/defence.js';
import { World } from './support/world.js';

const RAISE_KEY = 'scan:my-app#dependency-confusion';

describe.skipIf(!hasDatabase)('(do) v1.x SEC: a scheduled security scan raises privately', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('one private raise (forced), no pull request, no page; a person decides it', async () => {
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    w = await World.create('do', {
      route: 'anthropic-api',
      securityPack: true,
      appTriggers: ['request', 'schedule'],
      raiseTools: true,
      scanLanes: { nightly: { trigger: 'schedule', agent: 'security:scanner' } },
      deployExtra: { schedules: { nightly: '17 * * * *' }, ...PAGES },
      sameUtcDayMs: 2 * 3_600_000,
      startOptions: { ops: { auto: false, access: false, fetch: recordingFetch(sent) } },
    });
    w.script('raise', { scan: { verdict: 'suspected', raiseKey: RAISE_KEY } } as never, undefined, {
      input: {
        app: 'my-app',
        title: 'A package name that shadows an internal one',
        text: 'The lockfile resolves a public package with the same name as an internal one.',
        dedupeKey: RAISE_KEY,
        // The agent asks for a public raise; a security agent's scan step is private whatever it asks.
        private: false,
      },
      answersFile: join(w.home, 'raise-answers.jsonl'),
    });

    await w.svc.schedules?.tick(); // first sight: the due time only
    w.clock.advance(61 * 60_000);
    expect(await w.svc.schedules?.tick()).toEqual({ fired: 1, baseline: 0, skipped: 0 });
    await w.tick();

    const run = (await w.store.listRuns({ limit: 10 })).find((r) => r.trigger === 'schedule');
    expect(run).toMatchObject({ agent: 'security:scanner', state: 'done', prNumber: null });
    const admitted = (await w.events()).filter((e) => e.event === 'raise.admitted');
    expect(admitted).toHaveLength(1);
    expect(admitted[0]?.data).toMatchObject({ private: true, occurrence: false });
    const items = await w.store.raisedItems();
    expect(items.filter((i) => i.private)).toHaveLength(1);
    expect(items.filter((i) => !i.private)).toHaveLength(0);
    expect(await w.forge.listOpenPRs(w.repo)).toEqual([]);
    expect(await w.branches()).toEqual(['main']);

    // No page: the security page is for an alert run's raise only.
    await w.svc.ops.tick();
    expect(sent.filter((s) => s.body.kind === 'alert.raise')).toEqual([]);

    // Nothing runs on the raised item until a person accepts it.
    const key = items[0]?.key ?? '';
    expect((await w.item(key)).run ?? null).toBeNull();
  }, 120_000);
});
