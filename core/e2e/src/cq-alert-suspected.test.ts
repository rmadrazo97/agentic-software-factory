// v0.8 agentic defence scenario (cq), plan-v0.8-security §6 (cj); inv-91, SEC-3: a suspected attack
// gives one private raise and one `alert.raise` page to the client, linking the rule's dashboard
// from the person-merged `rules.yaml` (never a link from the alert); ours gets `{kind, count}`. A
// second alert on the rule adds an occurrence and no page. Once a person accepts the item, its run
// is claimed first. Key route only (decision 69).
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { ALERT_WORLD, alertBody, DASHBOARD, PAGES, recordingFetch } from './support/defence.js';
import { World } from './support/world.js';

const RAISE_KEY = 'log:my-app#login-spike';

describe.skipIf(!hasDatabase)('(cq) a suspected attack from a log alert', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('one private raise, one client page with the dashboard, a count to ours; a repeat adds an occurrence only', async () => {
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    w = await World.create('cq', {
      ...ALERT_WORLD,
      deployExtra: PAGES,
      startOptions: { ops: { auto: false, access: false, fetch: recordingFetch(sent) } },
    });
    const answers = join(w.home, 'raise-answers.jsonl');
    const suspect = (alertId: string) =>
      w.script('raise', { scan: { verdict: 'suspected', raiseKey: RAISE_KEY } } as never, undefined, {
        input: {
          app: 'my-app',
          title: 'Possible credential stuffing on login',
          text: 'The login-spike rule fired with a count far above its attack line.',
          dedupeKey: RAISE_KEY,
          private: true,
          evidence: { kind: 'alert', alertId },
        },
        answersFile: answers,
      });

    suspect('a-cq-1');
    expect(await w.postAlert(alertBody({ alert_id: 'a-cq-1', count: 900 }))).toBe(202);
    await w.tick();
    const admitted = (await w.events()).filter((e) => e.event === 'raise.admitted');
    expect(admitted).toHaveLength(1);
    expect(admitted[0]?.data).toMatchObject({ private: true, occurrence: false });
    const items = (await w.store.raisedItems()).filter((i) => i.private);
    expect(items).toHaveLength(1);
    const key = items[0]?.key ?? '';

    // The page: the client gets the line with the rule's dashboard; ours the kind and a count only.
    await w.svc.ops.tick();
    const client = sent.filter((s) => s.url.startsWith('https://client') && s.body.kind === 'alert.raise');
    const ours = sent.filter((s) => s.url.startsWith('https://ours') && s.body.kind === 'alert.raise');
    expect(client).toHaveLength(1);
    expect(String(client[0]?.body.text)).toContain(DASHBOARD);
    expect(String(client[0]?.body.text)).toContain(key);
    expect(client[0]?.body).toMatchObject({ unfurl_links: false, unfurl_media: false });
    expect(ours.map((s) => s.body)).toEqual([{ kind: 'alert.raise', count: 1 }]);

    // A second alert on the rule: an occurrence, no second page.
    suspect('a-cq-2');
    expect(await w.postAlert(alertBody({ alert_id: 'a-cq-2', count: 950 }))).toBe(202);
    await w.tick();
    const again = (await w.events()).filter((e) => e.event === 'raise.admitted');
    expect(again).toHaveLength(2);
    expect(again[1]?.data).toMatchObject({ occurrence: true });
    await w.svc.ops.tick();
    expect(sent.filter((s) => s.body.kind === 'alert.raise')).toHaveLength(2);

    // The alert evidence is checked against the run's own alert (never the agent's word).
    await w.svc.ctx.raises.checkEvidence();
    expect((await w.item(key)).item).toMatchObject({ evidence: 'checked' });

    // Accepted, the item's run is claimed before an older person-accepted run.
    w.script('edit');
    await w.tick(); // triage of the raised item
    const older = await w.request('Add a --csv-header flag');
    await w.accept(older);
    await w.accept(key);
    const raisedRunId = (await w.item(key)).run?.id ?? '';
    expect((await w.store.getRun(raisedRunId))?.startClass).toBe('security');
    const before = (await w.store.listLog({ limit: 1000 })).at(-1)?.id ?? 0;
    await w.tick();
    const claimed = (await w.store.listLog({ afterId: before, limit: 1000 })).filter((e) => e.event === 'run.claimed');
    expect(claimed[0]?.runId).toBe(raisedRunId);
  }, 120_000);
});
