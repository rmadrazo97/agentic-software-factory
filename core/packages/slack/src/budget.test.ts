// v0.7 (V7-8): spend in `status`, the `config` budget block, the digest's month and the three month
// notices (day, 80%, 100%) as fixed fields. Acceptance: no post holds a key or a fragment of one;
// price rows are a count (model IDs stay on the CLI); the 100% notice names the line to change.
// Decision 59: budgets are record-only; the notices and a cap passed report, never stop or hold.
import { randomBytes } from 'node:crypto';
import { type ActionOutput, ConfigViewSchema, DigestViewSchema, OpenItemRowSchema } from '@asf/api';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  type BudgetSnapshot,
  budgetConfig,
  budgetDigest,
  budgetNotice,
  budgetPosts,
  budgetSnapshot,
  OVER_CAP,
  sentNoticesOf,
  spendShort,
  spendText,
} from './budget.js';
import { startDoor } from './door.js';
import { createNotifier } from './notifier.js';
import * as t from './templates.js';
import { FakeSlack, ownerMessage, PIN } from './testing/fake-slack.js';
import {
  configView,
  digestView,
  factoryStatus,
  itemStatus,
  memoryLogger,
  needsYou,
  openItem,
  rawLogger,
} from './testing/fixtures.js';
import { createStubApi, type StubApi } from './testing/stub-api.js';

type Budget = NonNullable<ActionOutput<'config'>['budget']>;

const NOW = new Date('2026-12-20T10:00:00.000Z');

const BUDGET: Budget = {
  route: 'anthropic-api',
  meterMode: 'usage',
  monthlyBudgetUsd: 300,
  monthSpentUsd: 212,
  monthCounted: true,
  providerLimitUsd: 300,
  tierUsd: 500,
  checkedOn: '2026-12-14',
  prices: [
    { model: 'claude-sonnet-x', input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2 },
    { model: 'claude-haiku-x', input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25, maxCallUsd: 0.5 },
  ],
};

const USAGE = {
  modelRoute: 'anthropic-api',
  meterMode: 'usage',
  spendUsd: 1.84,
  reportedUsd: null,
  budgetUsd: 6,
  calls: 12,
  callCap: null,
} as const;

const COUNT = { ...USAGE, meterMode: 'count', spendUsd: 0, reportedUsd: 0.42, calls: 3, callCap: 80 } as const;

/** Built by concatenation: no source line looks like a secret. */
const CANARY_KEY = ['sk', 'ant', 'api03', randomBytes(36).toString('base64url')].join('-');

function expectNoFragment(text: string, secret: string): void {
  for (let i = 0; i + 8 <= secret.length; i++) expect(text).not.toContain(secret.slice(i, i + 8));
}

describe('status: route, mode, dollars or calls', () => {
  it('usage, count, seat, not metered yet, an older service', () => {
    expect(spendText(USAGE)).toBe('route anthropic-api · usage mode · $1.84 of $6.00 · 12 calls');
    expect(spendText(COUNT)).toBe('route anthropic-api · count mode · 3 of 80 calls · reported $0.42 (not counted)');
    expect(spendText({ modelRoute: 'seat', meterMode: null })).toBe('route seat, uncounted');
    expect(spendText({ modelRoute: 'openrouter', meterMode: null })).toBe('route openrouter · not metered yet');
    expect(spendText({})).toBe('');
  });

  it('the open-items short form', () => {
    expect(spendShort(USAGE)).toBe('$1.84 of $6.00');
    expect(spendShort(COUNT)).toBe('3 of 80 calls');
    expect(spendShort({ modelRoute: 'seat', meterMode: null })).toBe('');
  });

  it('status <key> and the open-items list', () => {
    const s = itemStatus({ item: { key: 'ASF-58', state: 'running', runState: 'running', ...USAGE } });
    expect(t.itemStatus(s)).toContain('\nroute anthropic-api · usage mode · $1.84 of $6.00 · 12 calls');
    const row = openItem({ key: 'ASF-58', state: 'running', runState: 'running', ...COUNT });
    expect(OpenItemRowSchema.safeParse(row).success).toBe(true);
    expect(t.factoryStatus(factoryStatus({ items: [row] }), NOW)).toContain(
      '• ASF-58 running · run running · 3 of 80 calls',
    );
  });

  it('budget and route-changed carry a fixed note in the state-change post', () => {
    const b = t.stateChanged({
      key: 'ASF-9',
      state: 'cancelled',
      runState: 'cancelled',
      waitKind: null,
      reason: 'budget',
      tier: null,
      prNumber: null,
      prUrl: null,
    });
    expect(b).toContain('reason budget (waited 14 days in the budget queue');
    expect(b).toContain('raise the limit in the provider console');
  });
});

describe('decision 59: a cap passed is reported, never a stop', () => {
  it('usage and count mode say so; the short form marks it', () => {
    const usage = { modelRoute: 'anthropic-api', meterMode: 'usage', spendUsd: 7.1, budgetUsd: 6, calls: 12 } as const;
    expect(spendText(usage)).toBe(`route anthropic-api · usage mode · $7.10 of $6.00 · 12 calls · ${OVER_CAP}`);
    expect(spendShort(usage)).toBe('$7.10 of $6.00, over');
    const count = { modelRoute: 'anthropic-api', meterMode: 'count', calls: 81, callCap: 80 } as const;
    expect(spendText(count)).toBe(`route anthropic-api · count mode · 81 of 80 calls · ${OVER_CAP}`);
    expect(spendShort({ ...count, calls: 80 })).toBe('80 of 80 calls');
  });
});

describe('config: the budget block as fixed fields', () => {
  it('route, mode, month, provider limit, tier, the check date, price rows as a count', () => {
    expect(ConfigViewSchema.safeParse({ ...configView(), budget: BUDGET }).success).toBe(true);
    const line = budgetConfig(BUDGET, NOW);
    expect(line).toBe(
      'Model route anthropic-api, usage mode · month $212.00 of $300.00 · provider limit $300.00 · tier $500.00 · checked 2026-12-14 · 2 price rows · record-only: caps warn, never stop',
    );
    expect(line).not.toContain('claude-');
    expect(t.config({ ...configView(), budget: BUDGET }, NOW)).toContain(line);
  });

  it('80%, 100%, count mode, a stale check, no check, seat, an older service', () => {
    expect(budgetConfig({ ...BUDGET, monthSpentUsd: 240 }, NOW)).toContain('$240.00 of $300.00 · at 80%');
    expect(budgetConfig({ ...BUDGET, monthSpentUsd: 300, monthCounted: false, meterMode: 'count' }, NOW)).toContain(
      'count mode · month $300.00 of $300.00 (reported, not counted) · at 100%',
    );
    expect(budgetConfig({ ...BUDGET, checkedOn: '2026-11-14' }, NOW)).toContain(
      'checked 2026-11-14 (older than 35 days)',
    );
    expect(budgetConfig({ ...BUDGET, checkedOn: null }, NOW)).toContain('provider limit never checked ·');
    expect(budgetConfig(null, NOW)).toBe('Model route seat, uncounted.');
    expect(budgetConfig(undefined, NOW)).toBe('');
    expect(t.config(configView())).not.toContain('Model route');
  });
});

describe('digest: the month', () => {
  const b = { monthlyBudgetUsd: 300, monthSpentUsd: 243.5, monthCounted: true, queued: 2, expired: 1 };

  it('the month, the queue, the cancelled runs and the notices sent', () => {
    const v = digestView({ budget: { ...b, notices: ['day', 'p80'] } });
    expect(DigestViewSchema.safeParse(v).success).toBe(true);
    expect(t.digest(v)).toContain(
      '\nModel budget: month $243.50 of $300.00 · budget queue 2 · cancelled after 14 days 1 · notices day, p80\n',
    );
    expect(t.weeklyDigest(v)).toContain('Model budget: month $243.50');
    expect(budgetDigest({ ...b, monthCounted: false, notices: [] })).toContain('(reported, not counted)');
    expect(t.digest(digestView({ budget: null }))).not.toContain('Model budget');
    expect(t.digest(digestView())).not.toContain('Model budget');
  });
});

describe('the three notices (plan 3.3)', () => {
  it('fixed text; decision 59: reported only, work goes on; 100% names the line, by pull request', () => {
    expect(budgetNotice('day', BUDGET)).toBe(
      "Model budget: today's spend passed its daily share of the month (month $212.00 of $300.00).",
    );
    expect(budgetNotice('p80', { ...BUDGET, monthSpentUsd: 240 })).toBe(
      "Model budget at 80% (month $240.00 of $300.00). Recorded only: work goes on. The provider's spend limit is the hard stop.",
    );
    expect(budgetNotice('p100', { ...BUDGET, monthSpentUsd: 300, monthCounted: false })).toBe(
      "Model budget at 100% (month $300.00 of $300.00 (reported, not counted)). Recorded only: work goes on; the provider's spend limit is the hard stop. The figure is `monthlyBudgetUsd` in `.factory/models.yaml`, changed by pull request.",
    );
  });

  const snap = (spent: number, at = NOW, over: Partial<Budget> = {}): BudgetSnapshot =>
    budgetSnapshot({ ...BUDGET, monthSpentUsd: spent, ...over }, at);

  it('from the level: 80% and 100% once each as the month rises; the first answer is the baseline', () => {
    expect(budgetPosts(null, snap(250))).toEqual([]);
    expect(budgetPosts(snap(200), snap(239.99))).toEqual([]);
    expect(budgetPosts(snap(200), snap(240))).toEqual([budgetNotice('p80', { ...BUDGET, monthSpentUsd: 240 })]);
    expect(budgetPosts(snap(240), snap(260))).toEqual([]);
    expect(budgetPosts(snap(260), snap(300)).map((p) => p.slice(0, 22))).toEqual(['Model budget at 100% (']);
    // From below 80% straight to 100%: both.
    expect(budgetPosts(snap(100), snap(301)).map((p) => p.slice(0, 22))).toEqual([
      'Model budget at 80% (m',
      'Model budget at 100% (',
    ]);
    expect(budgetPosts(snap(301), snap(302))).toEqual([]);
  });

  it('leaving 100% (a merged higher figure, or a new month) posts the under-again line', () => {
    const raised = snap(301, NOW, { monthlyBudgetUsd: 400 });
    expect(budgetPosts(snap(301), raised)).toEqual([
      'Model budget under the monthly figure again (month $301.00 of $400.00).',
    ]);
    const nextMonth = snap(0, new Date('2027-01-01T00:00:10.000Z'));
    expect(budgetPosts(snap(301), nextMonth)[0]).toContain('under the monthly figure again');
    // A new month that starts at 80% is a baseline, not a notice from the level (the service sends that one).
    expect(budgetPosts(snap(200), snap(250, new Date('2027-01-01T00:00:10.000Z')))).toEqual([]);
  });

  it('with the service list (request V7-8): each notice sent once, the day notice included', () => {
    const withList = (spent: number, sent: { period: string; kind: 'day' | 'p80' | 'p100' }[]) =>
      budgetSnapshot({ ...BUDGET, monthSpentUsd: spent, notices: sent } as Budget, NOW);
    const day = { period: '2026-12-20', kind: 'day' as const };
    const p80 = { period: '2026-12-01', kind: 'p80' as const };
    expect(budgetPosts(withList(100, []), withList(140, [day]))).toEqual([
      budgetNotice('day', { ...BUDGET, monthSpentUsd: 140 }),
    ]);
    expect(budgetPosts(withList(140, [day]), withList(150, [day]))).toEqual([]);
    // The level crossing 80% is not posted from the level: only the listed notice.
    expect(budgetPosts(withList(200, [day]), withList(250, [day]))).toEqual([]);
    expect(budgetPosts(withList(250, [day]), withList(250, [day, p80]))).toHaveLength(1);
    // A first list (the service was upgraded) is a baseline.
    expect(budgetPosts(snap(250), withList(250, [day, p80]))).toEqual([]);
    expect(
      sentNoticesOf({ ...BUDGET, notices: [day, { period: 'x', kind: 'p80' }, { kind: 'nope' }] } as Budget),
    ).toEqual([day]);
    expect(sentNoticesOf(BUDGET)).toBeNull();
  });
});

describe('notifier: the notices from config', () => {
  let stub: StubApi;
  let posts: string[];
  let spent: number;
  let cap: number;
  let configDown: boolean;
  let clock: Date;

  beforeEach(() => {
    stub = createStubApi();
    posts = [];
    spent = 200;
    cap = 300;
    configDown = false;
    clock = NOW;
    stub.on('needsYou', () => needsYou([]));
    stub.on('status', () => factoryStatus());
    stub.on('config', () => {
      if (configDown) throw new Error('boom');
      return { ...configView(), budget: { ...BUDGET, monthSpentUsd: spent, monthlyBudgetUsd: cap } };
    });
  });

  function notifier() {
    return createNotifier({
      api: stub.client(),
      post: async (p) => {
        posts.push(p);
        return true;
      },
      logger: memoryLogger(),
      now: () => clock,
    });
  }

  it('scenario (bl): 80% once, 100% once naming the line, then a merged higher figure posts the under-again line', async () => {
    const n = notifier();
    await n.tick();
    expect(posts).toEqual(['Factory door connected. I will post changes here. Type `help` for commands.']);
    posts.length = 0;
    spent = 245;
    await n.tick();
    await n.tick();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatch(/^Model budget at 80% \(month \$245\.00 of \$300\.00\)/);
    spent = 300.5;
    await n.tick();
    await n.tick();
    expect(posts).toHaveLength(2);
    expect(posts[1]).toContain('Model budget at 100%');
    expect(posts[1]).toContain('`monthlyBudgetUsd` in `.factory/models.yaml`, changed by pull request');
    cap = 500;
    await n.tick();
    expect(posts[2]).toBe('Model budget under the monthly figure again (month $300.50 of $500.00).');
    expect(posts).toHaveLength(3);
  });

  it('a failed config read posts nothing and is not "service down"; the change posts on the next read', async () => {
    const n = notifier();
    await n.tick();
    posts.length = 0;
    configDown = true;
    spent = 250;
    await n.tick();
    expect(posts).toEqual([]);
    configDown = false;
    await n.tick();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toContain('Model budget at 80%');
  });

  it('seat (budget null) and an older service post no notice', async () => {
    stub.on('config', () => ({ ...configView(), budget: null }));
    const n = notifier();
    await n.tick();
    posts.length = 0;
    await n.tick();
    expect(posts).toEqual([]);
  });
});

describe('no post holds a key or a fragment of one', () => {
  let slack: FakeSlack;
  let stub: StubApi;

  beforeEach(async () => {
    slack = new FakeSlack();
    stub = createStubApi();
    // A title is model text from untrusted request text: say it carries the key.
    stub.on('status', (i) =>
      i.key
        ? itemStatus({
            item: { key: i.key, state: 'running', runState: 'running', title: `see ${CANARY_KEY}`, ...USAGE },
          })
        : factoryStatus({ items: [openItem({ key: 'ASF-58', title: `see ${CANARY_KEY}`, ...USAGE })] }),
    );
    stub.on('config', () => ({ ...configView(), budget: BUDGET }));
    await startDoor({ port: slack, api: stub.client(), pin: PIN, logger: rawLogger(), now: () => NOW });
  });

  it('status, status <key> and config', async () => {
    await slack.deliver(ownerMessage('status'));
    await slack.deliver(ownerMessage('status ASF-58'));
    await slack.deliver(ownerMessage('config'));
    expect(slack.posts).toHaveLength(3);
    expect(slack.posts[0]).toContain('$1.84 of $6.00');
    expect(slack.posts[1]).toContain('route anthropic-api · usage mode · $1.84 of $6.00 · 12 calls');
    expect(slack.posts[2]).toContain('Model route anthropic-api, usage mode');
    for (const p of slack.posts) expectNoFragment(p, CANARY_KEY);
  });
});
