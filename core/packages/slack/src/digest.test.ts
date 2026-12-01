// v0.4 §3.2 (invariants 31 and 36): the digest on the Slack door. The `digest` command and the
// Monday post render fixed fields only: no title, no text, no person; every variable string is
// masked, and the whole post is masked again in `post`.
import { ACTIONS, ApiError, DIGEST_FOOTER, type DigestView, DigestViewSchema } from '@asf/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { type Door, startDoor } from './door.js';
import * as t from './templates.js';
import { FakeSlack, ownerMessage, PIN } from './testing/fake-slack.js';
import { digestView, factoryStatus, rawLogger } from './testing/fixtures.js';
import { createStubApi, type StubApi } from './testing/stub-api.js';

const GH_TOKEN = `ghp_${'A1b2C3d4'.repeat(5)}`;

const EXPECTED_AQ = [
  'Digest 2026-W49 · 2026-11-30 to 2026-12-06 · early weeks · heartbeat over 4 weeks (few events)',
  'Heartbeat:',
  '• 1. changes released: 5 · 5 events · merged, not released',
  '• 2. lead time, median: 18.3 h · 5 events · merged, not released',
  '• 3. change fail rate: 0% · 5 events · reverts only',
  '• 5. merge rate: 83% · 6 events',
  '• 6. model cost per accepted change: $1.20 · 7 events · harness-reported, at list price, not a bill',
  '• 8. health-gate trips: not measured',
  'Needs you (4):',
  '• ASF-12 · my-app · brief · today',
  '• ASF-9 · my-app · failed-run · 1 day',
  '• (no item) · my-app · session-branch · 3 days',
  '• 1 more: `needs-you` lists them',
  'Failed at a limit (1):',
  '• ASF-9 · my-app · branch asf/ASF-9',
  'Refusals: forbidden-path 2 · door-auth 1',
  'unverified: 0',
  'Export backlog: 3 rows · oldest 2m05s · export on',
  DIGEST_FOOTER,
].join('\n');

describe('the digest template (fixed fields, inv-36)', () => {
  it('renders scenario (aq): the heartbeat with counts and notes, three needs-you rows and "1 more", unverified, footer', () => {
    expect(DigestViewSchema.safeParse(digestView()).success).toBe(true);
    expect(t.digest(digestView())).toBe(EXPECTED_AQ);
  });

  it('the Monday post is the same body under its own head', () => {
    const post = t.weeklyDigest(digestView());
    expect(post.split('\n')[0]).toBe(
      'Weekly digest 2026-W49 · 2026-11-30 to 2026-12-06 · early weeks · heartbeat over 4 weeks (few events)',
    );
    expect(post.split('\n').slice(1)).toEqual(EXPECTED_AQ.split('\n').slice(1));
  });

  it('an empty week renders counts of 0, no backlog line and the footer', () => {
    const empty = digestView({
      heartbeat: [
        { n: 1, label: 'changes released', value: null, count: 0, note: 'merged, not released' },
        { n: 5, label: 'merge rate', value: null, count: 0 },
      ],
      needsYou: [],
      needsYouMore: 0,
      limitFailures: [],
      refusals: [],
      export: { on: false, backlog: 0, oldestAgeSeconds: null },
      window: { ...digestView().window, countsOnly: true, early: false },
    });
    expect(DigestViewSchema.safeParse(empty).success).toBe(true);
    expect(t.digest(empty)).toBe(
      [
        'Digest 2026-W49 · 2026-11-30 to 2026-12-06 · heartbeat over 4 weeks (few events) · counts only',
        'Heartbeat:',
        '• 1. changes released: counts only · 0 events · merged, not released',
        '• 5. merge rate: counts only · 0 events',
        'Nothing needs you.',
        'Refusals: none',
        'unverified: 0',
        DIGEST_FOOTER,
      ].join('\n'),
    );
  });

  it('unverified is a count, never a row; the backlog shows only when it is not zero', () => {
    const v = digestView({ unverified: 4, export: { on: false, backlog: 0, oldestAgeSeconds: null } });
    const text = t.digest(v);
    expect(text).toContain('\nunverified: 4\n');
    expect(text).not.toContain('Export backlog');
    expect(t.exportBacklog({ on: false, backlog: 2, oldestAgeSeconds: null })).toBe(
      'Export backlog: 2 rows · export off',
    );
  });

  it('reads only the fixed fields: titles, text and person fields added to a view are never posted', () => {
    const v = digestView();
    const planted = {
      ...v,
      title: 'SECRET-TITLE',
      requester: 'SECRET-LOGIN',
      window: { ...v.window, note: 'SECRET-WINDOW' },
      heartbeat: v.heartbeat.map((h) => ({ ...h, reviewer: 'SECRET-REVIEWER' })),
      needsYou: v.needsYou.map((r) => ({ ...r, title: 'SECRET-ROW-TITLE', actor: 'SECRET-ACTOR' })),
      limitFailures: v.limitFailures.map((f) => ({ ...f, report: 'SECRET-REPORT' })),
      refusals: v.refusals.map((r) => ({ ...r, text: 'SECRET-REQUEST' })),
      export: { ...v.export, endpoint: 'https://SECRET-ENDPOINT.example' },
    } as unknown as DigestView;
    // The catalogue refuses such a view before any door reads it…
    expect(ACTIONS.digest.output.safeParse(planted).success).toBe(false);
    // …and the template would not post the extra fields even if one arrived.
    const text = t.digest(planted);
    expect(text).toBe(EXPECTED_AQ);
    expect(text).not.toMatch(/SECRET/);
  });

  it('masks and escapes every variable string (app, branch, check)', () => {
    const v = {
      ...digestView(),
      needsYou: [{ key: 'ASF-1', app: `x ${GH_TOKEN} <!channel>`, kind: 'brief', ageDays: 2 }],
      limitFailures: [{ key: 'ASF-1', app: 'my-app', branch: `asf/${GH_TOKEN}` }],
    } as unknown as DigestView;
    const text = t.digest(v);
    expect(text).not.toContain(GH_TOKEN);
    expect(text).not.toContain('<!channel>');
    expect(text).toContain('&lt;!channel&gt;');
  });

  it('factory status shows the export line when health carries it', () => {
    const s = factoryStatus();
    const on = t.factoryStatus(
      { ...s, health: { ...s.health, export: { on: true, backlog: 12, oldestAgeSeconds: 3700 } } },
      new Date(),
    );
    expect(on).toContain('export on · backlog 12 · oldest 1h01m');
    const off = t.factoryStatus(
      { ...s, health: { ...s.health, export: { on: false, backlog: 0, oldestAgeSeconds: null } } },
      new Date(),
    );
    expect(off).toContain('export off');
    expect(off).not.toContain('backlog');
    expect(t.factoryStatus(s, new Date())).not.toContain('export');
  });
});

describe('the digest command', () => {
  let slack: FakeSlack;
  let stub: StubApi;
  let door: Door;

  beforeEach(async () => {
    slack = new FakeSlack();
    stub = createStubApi();
    stub.on('digest', (i) => digestView(i.week ? { window: { ...digestView().window, week: i.week } } : {}));
    door = await startDoor({ port: slack, api: stub.client(), pin: PIN, logger: rawLogger() });
  });

  it('`digest` replies with the fixed-field template and never claims the post', async () => {
    await door.handle(ownerMessage('digest'));
    expect(stub.calls).toEqual([{ name: 'digest', body: {}, door: 'slack' }]);
    expect(slack.take()).toEqual([EXPECTED_AQ]);
  });

  it('`digest 2026-w50` asks for that week', async () => {
    await door.handle(ownerMessage('digest 2026-w50'));
    expect(stub.calls[0]?.body).toEqual({ week: '2026-W50' });
    expect(slack.take()[0]?.split('\n')[0]).toMatch(/^Digest 2026-W50 · /);
  });

  it('a refused week answers with the code and rule, nothing else', async () => {
    stub.on('digest', () => {
      throw new ApiError('invalid-input', 'no such week', 'bad-week');
    });
    await door.handle(ownerMessage('digest 2026-W53'));
    expect(slack.take()).toEqual(['Refused (invalid-input: bad-week).']);
  });

  it('a malformed week starts nothing', async () => {
    await door.handle(ownerMessage('digest next-week'));
    expect(stub.calls).toEqual([]);
    expect(slack.take()[0]).toMatch(/^That command does not take those arguments\./);
  });

  it('help names the command', () => {
    expect(t.HELP).toContain('`digest [YYYY-Www]`');
  });
});
