// v0.7 (V7-8): the spend fields of `status`, the `config` budget block, the digest's month and
// `factory credential check`. Acceptance: no output holds a key or a fragment of one. Key-shaped
// fixtures are built by concatenation, so no source line looks like a secret.
// Decision 59: budgets are record-only; a cap passed or a month at 80%/100% is reported, never a stop.
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type ActionOutput,
  ConfigViewSchema,
  checkAnthropicKey,
  checkOpenRouterKey,
  DigestViewSchema,
  OpenItemRowSchema,
} from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderConfig, renderFactoryStatus, renderItemHeader } from './render.js';
import {
  MONTHLY_CAP_LINE,
  monthLevel,
  OVER_CAP,
  priceUsd,
  RECORD_ONLY_LINE,
  renderBudgetConfig,
  renderBudgetDigest,
  renderMonth,
  renderSpend,
  spendMarker,
} from './render-budget.js';
import { renderDigest } from './render-digest.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';
import { configView, factoryStatus, itemStatus, run, T0 } from './testing/fixtures.js';

type Budget = NonNullable<ActionOutput<'config'>['budget']>;
type Digest = ActionOutput<'digest'>;
type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;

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
    { model: 'claude-opus-x', input: 5, output: 25, cacheRead: 0.075, cacheWrite: 6.25, maxCallUsd: 4 },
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

const COUNT = {
  modelRoute: 'anthropic-api',
  meterMode: 'count',
  spendUsd: 0,
  reportedUsd: 0.42,
  budgetUsd: 6,
  calls: 3,
  callCap: 80,
} as const;

function withSpend(s: ItemStatus, f: Partial<ItemStatus['item']>): ItemStatus {
  return { ...s, item: { ...s.item, ...f } };
}

describe('status: the run line of plan-v0.7 §1', () => {
  it('usage mode: route, mode, dollars of the cap, calls', () => {
    expect(renderSpend(USAGE)).toBe('route anthropic-api · usage mode · $1.84 of $6.00 · 12 calls');
  });

  it('count mode: the call cap is the stop; reported dollars are evidence, never spend', () => {
    expect(renderSpend(COUNT)).toBe(
      'route anthropic-api · count mode · 3 of 80 calls · reported $0.42 (evidence, not counted)',
    );
    expect(renderSpend({ ...COUNT, reportedUsd: null })).toBe('route anthropic-api · count mode · 3 of 80 calls');
  });

  it('decision 59: a run past its cap is reported, not stopped', () => {
    expect(renderSpend({ ...USAGE, spendUsd: 7.1 })).toBe(
      `route anthropic-api · usage mode · $7.10 of $6.00 · 12 calls · ${OVER_CAP}`,
    );
    expect(renderSpend({ ...COUNT, calls: 95, reportedUsd: null })).toBe(
      `route anthropic-api · count mode · 95 of 80 calls · ${OVER_CAP}`,
    );
    expect(renderSpend({ ...USAGE, spendUsd: 6 })).not.toContain(OVER_CAP);
    expect(spendMarker({ ...USAGE, spendUsd: 7.1 })).toBe(' [$7.10/$6.00, over]');
    expect(spendMarker({ ...COUNT, calls: 81 })).toBe(' [81 of 80 calls, over]');
  });

  it('seat is uncounted; a key-route run not metered yet; nothing from an older service', () => {
    expect(renderSpend({ modelRoute: 'seat', meterMode: null })).toBe('route seat, uncounted');
    expect(renderSpend({ modelRoute: 'openrouter', meterMode: null })).toBe('route openrouter · not metered yet');
    expect(renderSpend({})).toBe('');
    expect(renderSpend({ modelRoute: null })).toBe('');
  });

  it('the open-items marker: dollars of the cap, or calls of the call cap', () => {
    expect(spendMarker(USAGE)).toBe(' [$1.84/$6.00]');
    expect(spendMarker(COUNT)).toBe(' [3 of 80 calls]');
    expect(spendMarker({ modelRoute: 'seat', meterMode: null })).toBe('');
    expect(spendMarker({})).toBe('');
  });

  it('the open-items list shows the marker; the row parses', () => {
    const row = {
      key: 'ASF-58',
      app: 'my-app',
      state: 'running' as const,
      reason: null,
      title: 'Add a flag',
      runState: 'running' as const,
      waitKind: null,
      tier: null,
      prNumber: null,
      prUrl: null,
      updatedAt: T0,
      ...USAGE,
    };
    expect(OpenItemRowSchema.safeParse(row).success).toBe(true);
    expect(renderFactoryStatus(factoryStatus({ items: [row] }))).toContain(
      '  ASF-58    my-app  running run running [$1.84/$6.00]  Add a flag',
    );
  });

  it('the item header carries the line and the month', () => {
    const s = withSpend(itemStatus({ key: 'ASF-58', state: 'running', run: run() }), USAGE);
    expect(renderItemHeader(s, NOW, renderMonth(BUDGET))).toContain(
      '\nroute anthropic-api · usage mode · $1.84 of $6.00 · 12 calls · month $212.00 of $300.00',
    );
    expect(renderItemHeader(s, NOW).endsWith('\nroute anthropic-api · usage mode · $1.84 of $6.00 · 12 calls')).toBe(
      true,
    );
  });

  it('the month in count mode is "reported, not counted"', () => {
    expect(renderMonth({ ...BUDGET, monthCounted: false })).toBe('month $212.00 of $300.00 (reported, not counted)');
    expect(renderMonth({ ...BUDGET, monthlyBudgetUsd: null })).toBe('month $212.00 (no monthly figure set)');
  });

  it('budget and route-changed carry a fixed note; budget names the provider limit (decision 59)', () => {
    const b = renderItemHeader(
      itemStatus({ state: 'cancelled', reason: 'budget', run: run({ state: 'cancelled' }) }),
      NOW,
    );
    expect(b).toContain('state: cancelled (budget)');
    expect(b).toContain('raise the limit in the provider console');
    const r = renderItemHeader(
      itemStatus({ state: 'cancelled', reason: 'route-changed', run: run({ state: 'cancelled' }) }),
      NOW,
    );
    expect(r).toContain('the model route changed before it started');
  });
});

describe('factory status <key> end to end', () => {
  let t: TestEnv;
  beforeEach(async () => {
    t = await makeTestEnv();
  });
  afterEach(async () => {
    await t.cleanup();
  });

  it('a key-route run reads the month once from config', async () => {
    t.server.on('status', () => withSpend(itemStatus({ key: 'ASF-58', state: 'running', run: run() }), USAGE));
    t.server.on('config', () => configView({ budget: BUDGET }));
    expect(await t.run('status', 'ASF-58')).toBe(0);
    expect(t.stdout()).toContain(
      'route anthropic-api · usage mode · $1.84 of $6.00 · 12 calls · month $212.00 of $300.00',
    );
    expect(t.server.callsOf('config')).toHaveLength(1);
  });

  it('a seat run reads no config; a failed config read leaves the month out', async () => {
    t.server.on('status', (i) =>
      i.key === 'ASF-1'
        ? withSpend(itemStatus({ state: 'running', run: run() }), { modelRoute: 'seat', meterMode: null })
        : withSpend(itemStatus({ key: 'ASF-2', state: 'running', run: run() }), COUNT),
    );
    expect(await t.run('status', 'ASF-1')).toBe(0);
    expect(t.stdout()).toContain('route seat, uncounted');
    expect(t.server.callsOf('config')).toHaveLength(0);
    // No config handler: the stub answers 500; status still prints.
    expect(await t.run('status', 'ASF-2')).toBe(0);
    expect(t.stdout()).toContain('route anthropic-api · count mode · 3 of 80 calls');
    expect(t.stdout()).not.toContain('month');
  });

  it('--watch: spend alone does not reprint the header; a cap does', async () => {
    const answers = [
      withSpend(itemStatus({ state: 'running', run: run(), lastLogId: 1 }), USAGE),
      withSpend(itemStatus({ state: 'running', run: run(), lastLogId: 1 }), { ...USAGE, spendUsd: 2.5, calls: 13 }),
      withSpend(itemStatus({ state: 'merged', run: run({ state: 'done' }), lastLogId: 1 }), {
        ...USAGE,
        spendUsd: 2.5,
        calls: 13,
      }),
    ];
    t.server.on('status', (_i, n) => answers[Math.min(n, answers.length) - 1] as ItemStatus);
    t.server.on('config', () => configView({ budget: BUDGET }));
    expect(await t.run('status', 'ASF-1', '--watch')).toBe(0);
    const out = t.stdout();
    expect(out.match(/\$1\.84 of \$6\.00/g)).toHaveLength(1);
    expect(out.match(/\$2\.50 of \$6\.00/g)).toHaveLength(1);
  });
});

describe('factory config: the budget block', () => {
  it('the fixture is a valid ConfigView', () => {
    expect(ConfigViewSchema.safeParse(configView({ budget: BUDGET })).success).toBe(true);
  });

  it('route, month, provider limit and tier with the check date, each price row', () => {
    expect(renderBudgetConfig(BUDGET, NOW)).toEqual([
      'model route    anthropic-api, usage mode',
      'month          $212.00 of $300.00 (70%)',
      'provider       provider limit $300.00 (checked 2026-12-14) · tier $500.00',
      'prices         3 rows (per million tokens)',
      '  claude-sonnet-x  in $3.00 · out $15.00 · cache read $0.30 · cache write $3.75 · largest call $2.00',
      '  claude-haiku-x  in $1.00 · out $5.00 · cache read $0.10 · cache write $1.25 · largest call $0.50',
      '  claude-opus-x  in $5.00 · out $25.00 · cache read $0.075 · cache write $6.25 · largest call $4.00',
      `budget         ${RECORD_ONLY_LINE}`,
    ]);
  });

  it('decision 59: 80% and 100% are reported only, work goes on; 100% names the line (a pull request, not a door action)', () => {
    const at80 = renderBudgetConfig({ ...BUDGET, monthSpentUsd: 240 }, NOW);
    expect(at80[2]).toBe(
      "               80%: reported only; work goes on (the provider's spend limit is the hard stop)",
    );
    const at100 = renderBudgetConfig({ ...BUDGET, monthSpentUsd: 300, monthCounted: false, meterMode: 'count' }, NOW);
    expect(at100[0]).toBe('model route    anthropic-api, count mode');
    expect(at100[1]).toBe('month          $300.00 of $300.00 (reported, not counted) (100%)');
    expect(at100[2]).toBe(
      `               100%: reported only; work goes on (the provider's spend limit is the hard stop); the figure is ${MONTHLY_CAP_LINE}`,
    );
  });

  it('the level uses the service thresholds in exact micro-dollars', () => {
    expect(monthLevel(239.999999, 300)).toBe('under');
    expect(monthLevel(240, 300)).toBe('p80');
    expect(monthLevel(299.999999, 300)).toBe('p80');
    expect(monthLevel(300, 300)).toBe('p100');
    expect(monthLevel(1000, null)).toBe('under');
  });

  it('a check older than 35 days, a check never made', () => {
    expect(renderBudgetConfig({ ...BUDGET, checkedOn: '2026-11-14' }, NOW)[2]).toContain(
      'checked 2026-11-14, older than 35 days: read the console again',
    );
    expect(renderBudgetConfig({ ...BUDGET, checkedOn: '2026-11-15' }, NOW)[2]).not.toContain('older');
    expect(renderBudgetConfig({ ...BUDGET, checkedOn: null, providerLimitUsd: null, tierUsd: null }, NOW)[2]).toBe(
      'provider       provider limit not recorded (never checked: record deploy.modelAccount) · tier not recorded',
    );
  });

  it('seat, and an older service', () => {
    expect(renderBudgetConfig(null, NOW)).toEqual(['model route    seat, uncounted (no run or month cap)']);
    expect(renderBudgetConfig(undefined, NOW)).toEqual([]);
    expect(renderConfig(configView())).not.toContain('model route');
  });

  it('prices print as written, two to six decimals', () => {
    expect(priceUsd(3)).toBe('$3.00');
    expect(priceUsd(0.075)).toBe('$0.075');
    expect(priceUsd(0.000001)).toBe('$0.000001');
    expect(priceUsd(3.75)).toBe('$3.75');
  });

  it('end to end: `factory config`', async () => {
    const t = await makeTestEnv();
    try {
      t.clock.now = NOW;
      t.server.on('config', () => configView({ budget: BUDGET }));
      expect(await t.run('config')).toBe(0);
      expect(t.stdout()).toContain('model route    anthropic-api, usage mode');
      expect(t.stdout()).toContain('provider limit $300.00 (checked 2026-12-14) · tier $500.00');
    } finally {
      await t.cleanup();
    }
  });
});

describe('factory digest: the month', () => {
  function digest(over: Partial<Digest> = {}): Digest {
    return {
      window: {
        week: '2026-W51',
        start: '2026-12-14T00:00:00.000Z',
        end: '2026-12-21T00:00:00.000Z',
        weeks: 1,
        countsOnly: false,
        early: false,
      },
      heartbeat: [],
      needsYou: [],
      needsYouMore: 0,
      limitFailures: [],
      refusals: [],
      unverified: 0,
      export: { on: false, backlog: 0, oldestAgeSeconds: null },
      ...over,
    };
  }

  it('the month, the budget queue, the cancelled runs and the notices sent', () => {
    const b = {
      monthlyBudgetUsd: 300,
      monthSpentUsd: 243.5,
      monthCounted: true,
      queued: 2,
      expired: 1,
      notices: ['day', 'p80'] as ('day' | 'p80' | 'p100')[],
    };
    const d = digest({ budget: b });
    expect(DigestViewSchema.safeParse(d).success).toBe(true);
    expect(renderDigest(d)).toContain(
      '\nMonth: $243.50 of $300.00 · budget queue 2 · cancelled after 14 days 1 · notices day, p80\n',
    );
    expect(renderBudgetDigest({ ...b, monthCounted: false, notices: [] })).toBe(
      'Month: $243.50 of $300.00 (reported, not counted) · budget queue 2 · cancelled after 14 days 1 · notices none',
    );
    expect(renderDigest(digest({ budget: null }))).not.toContain('Month:');
    expect(renderDigest(digest())).not.toContain('Month:');
  });
});

// ---- factory credential check ----

/** A random base64url body: no source line holds a key-shaped value. */
function body(n = 64): string {
  return randomBytes(n).toString('base64url').slice(0, n);
}

const anthropicKey = (b: string) => ['sk', 'ant', 'api03', b].join('-');
const oauthToken = (b: string) => ['sk', 'ant', 'oat01', b].join('-');
const openRouterKey = (hex: string) => ['sk', 'or', 'v1', hex].join('-');

/** Every 8-character window of the secret: none may appear in any output. */
function expectNoFragment(t: TestEnv, secret: string): void {
  const all = `${t.stdout()}\n${t.stderr()}`;
  for (let i = 0; i + 8 <= secret.length; i++) expect(all).not.toContain(secret.slice(i, i + 8));
}

describe('factory credential check (plan-v0.7 3.1): a pass or the refusal, never the key', () => {
  let t: TestEnv;
  let dir: string;
  beforeEach(async () => {
    t = await makeTestEnv();
    dir = join(t.home, 'keys');
    await mkdir(dir, { mode: 0o700 });
  });
  afterEach(async () => {
    await t.cleanup();
  });

  async function keyFile(value: string, mode = 0o600, name = 'model.key'): Promise<string> {
    const path = join(dir, name);
    await writeFile(path, value, { mode });
    await chmod(path, mode);
    return path;
  }

  it('an API key passes; one trailing newline is the file end, not the key', async () => {
    const key = anthropicKey(body());
    const path = await keyFile(`${key}\n`);
    expect(await t.run('credential', 'check', '--file', path)).toBe(0);
    expect(t.stdout()).toBe(`credential check: pass (anthropic-api: the API-key form; ${path} is 0600 and yours)`);
    expectNoFragment(t, key);
  });

  it('the file named in service.yaml (deploy.modelKey) by default', async () => {
    const key = anthropicKey(body());
    const path = await keyFile(key);
    await writeFile(
      join(t.home, '.config/asf/service.yaml'),
      `ports:\n  api: 1\ndeploy:\n  modelKey:\n    file: ${path}\n    secretRef: model-key\n`,
      { mode: 0o600 },
    );
    expect(await t.run('credential', 'check')).toBe(0);
    expect(t.stdout()).toContain('credential check: pass');
    expectNoFragment(t, key);
  });

  it('scenario (bn): a subscription-shaped token is refused as key-form, with fixed text', async () => {
    const token = oauthToken(body());
    const path = await keyFile(token);
    expect(await t.run('credential', 'check', '--file', path)).toBe(1);
    expect(t.stdout()).toBe(
      'credential check: refused (key-form): A subscription OAuth token is not an API key (model access invariant 1).',
    );
    expectNoFragment(t, token);
  });

  it.each([
    ['whitespace inside', (b: string) => `${anthropicKey(b.slice(0, 32))} ${b.slice(32)}`],
    ['an Authorization scheme', (b: string) => `Bearer ${anthropicKey(b)}`],
    ['a JWT', (b: string) => ['eyJ', b, b].join('.')],
    ['an Admin key', (b: string) => ['sk', 'ant', 'admin01', b].join('-')],
    ['two trailing newlines', (b: string) => `${anthropicKey(b)}\n\n`],
    ['another vendor', (b: string) => openRouterKey(b)],
  ])('refused: %s, and nothing of it is printed', async (_name, make) => {
    const value = make(body());
    const path = await keyFile(value);
    expect(await t.run('credential', 'check', '--file', path)).toBe(1);
    expect(t.stdout()).toMatch(/^credential check: refused \(key-form\): /);
    expectNoFragment(t, value.replace(/\s/g, ''));
  });

  it('route openrouter: its key passes, an Anthropic key is refused', async () => {
    const hex = randomBytes(32).toString('hex');
    const good = await keyFile(openRouterKey(hex), 0o600, 'or.key');
    expect(await t.run('credential', 'check', '--route', 'openrouter', '--file', good)).toBe(0);
    expect(t.stdout()).toContain('credential check: pass (openrouter: the API-key form;');
    const key = anthropicKey(body());
    const bad = await keyFile(key, 0o600, 'ant.key');
    expect(await t.run('credential', 'check', '--route', 'openrouter', '--file', bad)).toBe(1);
    expect(t.stdout()).toContain('refused (key-form): an Anthropic key belongs in OpenRouter as the BYOK key');
    expectNoFragment(t, key);
    expectNoFragment(t, hex);
  });

  it('the file: wider than 0600, a symlink, missing; refused by the path, never by its content', async () => {
    const key = anthropicKey(body());
    const wide = await keyFile(key, 0o644, 'wide.key');
    expect(await t.run('credential', 'check', '--file', wide)).toBe(1);
    expect(t.stdout()).toContain('credential check: refused (key-file/mode):');
    const link = join(dir, 'link.key');
    await symlink(await keyFile(key, 0o600, 'real.key'), link);
    expect(await t.run('credential', 'check', '--file', link)).toBe(1);
    expect(t.stdout()).toContain('refused (key-file/symlink)');
    expect(await t.run('credential', 'check', '--file', join(dir, 'none.key'))).toBe(1);
    expect(t.stdout()).toContain('refused (key-file/missing)');
    expectNoFragment(t, key);
  });

  it('a file too large is refused before it is looked at', async () => {
    const value = anthropicKey(body(5000));
    const path = await keyFile(value);
    expect(await t.run('credential', 'check', '--file', path)).toBe(1);
    expect(t.stdout()).toContain('refused (key-file/too-large)');
    expectNoFragment(t, value);
  });

  it('no file named, a relative path, an unknown route: exit 2', async () => {
    expect(await t.run('credential', 'check')).toBe(2);
    expect(t.stderr()).toContain('set deploy.modelKey.file in service.yaml, or pass --file <path>');
    expect(await t.run('credential', 'check', '--file', 'model.key')).toBe(2);
    expect(await t.run('credential', 'check', '--route', 'seat', '--file', '/x')).toBe(2);
  });

  it('a malformed deploy.modelKey is refused by its name, not echoed', async () => {
    const key = anthropicKey(body());
    await writeFile(
      join(t.home, '.config/asf/service.yaml'),
      `deploy:\n  modelKey:\n    file: ${key}\n    secretRef: model-key\n`,
      { mode: 0o600 },
    );
    expect(await t.run('credential', 'check')).toBe(2);
    expect(t.stderr()).toContain('deploy.modelKey is malformed');
    expectNoFragment(t, key);
  });
});

describe('the key form (local copy of route-key, request V7-8)', () => {
  it('Anthropic: the API-key form only', () => {
    expect(checkAnthropicKey(anthropicKey(body(40)))).toBeNull();
    expect(checkAnthropicKey(anthropicKey(body(39)))?.rule).toBe('key-form');
    expect(checkAnthropicKey('')?.message).toBe('The key is empty.');
    expect(checkAnthropicKey(['sk', 'ant', 'ort01', body()].join('-'))?.message).toContain('refresh token');
    expect(checkAnthropicKey(['sk', 'ant', 'sid01', body()].join('-'))?.message).toContain('session credential');
    expect(checkAnthropicKey(`${anthropicKey(body())}\u0000`)?.message).toContain('control character');
  });

  it('OpenRouter: 64 lower-case hex digits only', () => {
    expect(checkOpenRouterKey(openRouterKey('a'.repeat(64)))).toBeNull();
    expect(checkOpenRouterKey(openRouterKey('A'.repeat(64)))?.rule).toBe('key-form');
    expect(checkOpenRouterKey(oauthToken(body()))?.message).toBe('a subscription or OAuth token is never a key');
    expect(checkOpenRouterKey(['eyJ', 'a', 'b'].join('.'))?.message).toContain('federated');
  });
});
