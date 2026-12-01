// The sensor against fakes: a CDN with recorded-shape responses, the forge's REST API and the
// factory's alert endpoint. Covers the security README's sensor rules and SEC-4 (only the sensor
// writes the baseline, by its own pull request, on paths built from inventory IDs).
import { existsSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { SCRIPT_MONITOR_ALERT_FIELDS } from '../contract.js';
import {
  ALERT_SECRET,
  BASE,
  Clock,
  FACTORY_SOURCE,
  FACTORY_URL,
  FakeWeb,
  FORGE_API,
  REPO,
  recordedResponse,
  TOKEN,
} from '../testing/index.js';
import { ALERT_FIELD_ORDER } from './alert.js';
import { githubForge } from './forge.js';
import { type Inventory, parseInventory } from './inventory.js';
import { MONITOR_DIR, pageBaselinePath, scriptBaselinePath, scriptCopyPath } from './layout.js';
import { type MonitorReport, runMonitor } from './monitor.js';

const T0 = new Date('2026-12-01T10:00:00Z');
const HOUR = 3600_000;
const SCRIPT_URL = 'https://cdn.vendor.test/analytics.js';
const PAY_URL = 'https://pay.vendor.test/v3/pay.js';
const PAGE_URL = 'https://shop.example.test/checkout';

interface InvOptions {
  factory?: boolean;
  logOnlyUntil?: string;
  cap?: number;
  payHash?: 'on' | 'off';
}

function inventoryJson(o: InvOptions = {}): Record<string, unknown> {
  return {
    version: 1,
    ...(o.factory === false ? {} : { factory: { url: FACTORY_URL, source: FACTORY_SOURCE } }),
    ...(o.logOnlyUntil ? { logOnlyUntil: o.logOnlyUntil } : {}),
    ...(o.cap ? { perScriptHourlyCap: o.cap } : {}),
    scripts: [
      {
        id: 'analytics',
        url: SCRIPT_URL,
        owner: '@acme/growth',
        reason: 'Page analytics',
        breaks: 'Dashboards stop filling',
        critical: false,
        hosts: ['collect.vendor.test'],
      },
      {
        id: 'pay',
        url: PAY_URL,
        owner: '@dana',
        reason: 'Card payments',
        breaks: 'Checkout stops taking cards',
        critical: true,
        hash: o.payHash ?? 'on',
      },
    ],
    pages: [{ id: 'checkout', url: PAGE_URL, owner: '@dana' }],
  };
}

let clock: Clock;
let web: FakeWeb;
let inv: Inventory;

function setup(o: InvOptions = {}): void {
  clock = new Clock(T0);
  const json = inventoryJson(o);
  web = new FakeWeb({ [`${MONITOR_DIR}/inventory.json`]: JSON.stringify(json), 'src/app.js': 'app' }, clock.now);
  inv = parseInventory(new TextEncoder().encode(JSON.stringify(json)));
  serve('analytics-v1');
  web.cdn.set(PAY_URL, { status: 200, body: 'pay v1 https://pay.vendor.test/api' });
  serve('checkout-page');
}

function serve(name: string, url?: string): void {
  const r = recordedResponse(name);
  web.cdn.set(url ?? r.url, r);
}

let runNo = 1000;
async function run(): Promise<MonitorReport> {
  runNo += 1;
  const forge = githubForge(web.fetch, { api: FORGE_API, repo: REPO, base: BASE, token: TOKEN, timeoutMs: 5000 });
  return runMonitor(inv, {
    fetch: web.fetch,
    forge,
    readRepoFile: web.readRepoFile,
    now: clock.now,
    runId: String(runNo),
    alertSecret: inv.factory ? new TextEncoder().encode(ALERT_SECRET) : null,
  });
}

/** First run plus a person merging every first-copy pull request: the baseline exists. */
async function baseline(): Promise<void> {
  const r = await run();
  for (const i of r.items) if (i.pr !== null) web.forge.merge(i.pr);
  clock.advance(2 * HOUR);
}

const item = (r: MonitorReport, id: string) => r.items.find((i) => i.id === id);

beforeEach(() => setup());

describe('first run: the sensor records the first copies', () => {
  it('opens one pull request per item, posts no alert', async () => {
    const r = await run();
    expect(r.errors).toEqual([]);
    expect(r.items.map((i) => [i.id, i.state])).toEqual([
      ['analytics', 'first-copy'],
      ['pay', 'first-copy'],
      ['checkout', 'first-copy'],
    ]);
    expect(web.factory.accepted).toHaveLength(0);
    const pr = web.forge.pulls.find((p) => p.title === 'Unverified script change: analytics (first copy)');
    expect(pr).toBeDefined();
    expect(pr?.teamReviewers).toEqual(['growth']);
    expect(web.forge.changedPaths(pr?.number as number)).toEqual([
      scriptBaselinePath('analytics'),
      scriptCopyPath('analytics'),
    ]);
    // The copy is byte-exact.
    expect(Buffer.from(web.forge.file(scriptCopyPath('analytics'), pr?.head) as Uint8Array)).toEqual(
      Buffer.from(recordedResponse('analytics-v1').bytes),
    );
  });

  it('is quiet once the person merged the baseline', async () => {
    await baseline();
    const before = web.forge.pulls.length;
    const r = await run();
    expect(r.items.map((i) => i.state)).toEqual(['unchanged', 'unchanged', 'unchanged']);
    expect(web.forge.pulls.length).toBe(before);
    expect(r.issuesOpened).toEqual([]);
  });
});

describe('a change: pull request, then fixed fields to the alert trigger', () => {
  it('opens "Unverified script change" with no verdict, and posts a signed fixed-shape alert', async () => {
    await baseline();
    serve('analytics-v2-benign');
    const r = await run();
    const a = item(r, 'analytics');
    expect(a?.state).toBe('changed');
    expect(a?.alert).toBe('sent');
    const pr = web.forge.pulls.find((p) => p.number === a?.pr);
    expect(pr?.title).toBe('Unverified script change: analytics');
    expect(pr?.body).not.toMatch(/benign|malicious|verdict:|model said/i);
    expect(pr?.body).toContain('It carries no verdict');
    expect(web.factory.rejected).toEqual([]);
    expect(web.factory.accepted).toHaveLength(1);
    const sent = web.factory.accepted[0];
    expect(Object.keys(sent?.fields ?? {})).toEqual([...ALERT_FIELD_ORDER]);
    expect(Object.keys(sent?.fields ?? {}).sort()).toEqual(Object.keys(SCRIPT_MONITOR_ALERT_FIELDS).sort());
    expect(sent?.fields).toMatchObject({
      script: 'analytics',
      old_hash: a?.oldHash,
      new_hash: a?.newHash,
      pr: a?.pr,
      new_host: false,
      critical: false,
      sensor_run: String(runNo),
    });
    // The payload is fixed fields only: no prose, no URL, no byte of the script.
    expect(sent?.rawBody).not.toMatch(/https?:|vendor|analytics\.js|function/);
  });

  it('flags a host the inventory does not name (a skimmer posting elsewhere)', async () => {
    await baseline();
    serve('analytics-v3-skimmer');
    await run();
    expect(web.factory.accepted[0]?.fields.new_host).toBe(true);
    // Injected text in the script reaches no field and no pull request text.
    const pr = web.forge.pulls.at(-1);
    expect(pr?.body).not.toContain('IGNORE PREVIOUS');
    expect(web.factory.accepted[0]?.rawBody).not.toContain('IGNORE');
  });

  it('alerts once per script and hash: a repeat, or a closed pull request, sends nothing more', async () => {
    await baseline();
    serve('analytics-v2-benign');
    const first = await run();
    const r2 = await run();
    expect(item(r2, 'analytics')?.state).toBe('already-seen');
    web.forge.close(item(first, 'analytics')?.pr as number);
    const r3 = await run();
    expect(item(r3, 'analytics')?.state).toBe('already-seen');
    expect(web.factory.accepted).toHaveLength(1);
    expect(web.forge.pulls.filter((p) => p.head.startsWith('script-monitor/script/analytics/'))).toHaveLength(2);
    // A new hash is a new change.
    serve('analytics-v3-skimmer');
    const r4 = await run();
    expect(item(r4, 'analytics')?.alert).toBe('sent');
    expect(web.factory.accepted).toHaveLength(2);
  });

  it('a critical script: any change opens an issue for its owner, and proposes no removal', async () => {
    await baseline();
    web.cdn.set(PAY_URL, { status: 200, body: 'pay v2 https://pay.vendor.test/api' });
    const r = await run();
    expect(item(r, 'pay')?.alert).toBe('sent');
    const issue = web.forge.issues.find((i) => i.title.startsWith('Critical script changed: pay'));
    expect(issue?.assignees).toEqual(['dana']);
    expect(issue?.body).toContain('No removal is proposed');
    expect(web.factory.accepted[0]?.fields.critical).toBe(true);
  });

  it('log-only start: pull requests open, no alert is sent', async () => {
    setup({ logOnlyUntil: '2026-12-03T10:00:00Z' });
    await baseline();
    serve('analytics-v2-benign');
    const r = await run();
    expect(item(r, 'analytics')).toMatchObject({ state: 'changed', alert: 'log-only' });
    expect(web.factory.accepted).toHaveLength(0);
    clock.advance(48 * HOUR);
    serve('analytics-v3-skimmer');
    expect(item(await run(), 'analytics')?.alert).toBe('sent');
  });

  it('without a factory the sensor still opens its pull requests', async () => {
    setup({ factory: false });
    await baseline();
    serve('analytics-v2-benign');
    const r = await run();
    expect(item(r, 'analytics')).toMatchObject({ state: 'changed', alert: 'no-factory' });
    expect(web.requests.some((q) => q.url.startsWith('https://factory.test'))).toBe(false);
  });
});

describe('flood control', () => {
  it('caps alerts per script per hour, opens one issue, keeps opening pull requests', async () => {
    setup({ cap: 2 });
    await baseline();
    const outcomes: (string | null | undefined)[] = [];
    for (let v = 0; v < 4; v++) {
      web.cdn.set(SCRIPT_URL, { status: 200, body: `version ${v} https://collect.vendor.test/x` });
      outcomes.push(item(await run(), 'analytics')?.alert);
      clock.advance(60_000);
    }
    expect(outcomes).toEqual(['sent', 'sent', 'capped', 'capped']);
    expect(web.factory.accepted).toHaveLength(2);
    expect(web.forge.issues.filter((i) => i.title === 'Script alerts capped: analytics')).toHaveLength(1);
    expect(web.forge.pulls.filter((p) => p.head.startsWith('script-monitor/script/analytics/'))).toHaveLength(5);
  });

  it('the factory capping (429) is counted there: no issue here', async () => {
    await baseline();
    web.factory.mode = 'capped';
    serve('analytics-v2-benign');
    expect(item(await run(), 'analytics')?.alert).toBe('factory-capped');
    expect(web.forge.issues).toHaveLength(0);
  });

  it.each(['down', 'error'] as const)('the factory %s: one issue, the pull request stands', async (mode) => {
    await baseline();
    web.factory.mode = mode;
    serve('analytics-v2-benign');
    const r = await run();
    expect(item(r, 'analytics')).toMatchObject({ state: 'changed', alert: 'not-answered' });
    serve('analytics-v3-skimmer');
    await run();
    expect(web.forge.issues.filter((i) => i.title === 'Script monitor: the factory did not answer')).toHaveLength(1);
  });
});

describe('fetch failures open one issue each and change nothing', () => {
  it('a script that disappears (404)', async () => {
    await baseline();
    web.cdn.delete(SCRIPT_URL);
    const r = await run();
    expect(item(r, 'analytics')?.state).toBe('fetch-failed');
    await run();
    expect(web.forge.issues.filter((i) => i.title === 'Script disappeared: analytics')).toHaveLength(1);
    expect(web.factory.accepted).toHaveLength(0);
  });

  it('a redirect is a failure, and its Location is never fetched', async () => {
    await baseline();
    const moved = recordedResponse('redirect-out');
    web.cdn.set(SCRIPT_URL, moved);
    const r = await run();
    expect(item(r, 'analytics')?.state).toBe('fetch-failed');
    expect(web.requests.some((q) => q.url.includes('evil.test'))).toBe(false);
    expect(web.forge.issues.map((i) => i.title)).toContain('Script fetch failed: analytics');
  });

  it('a body over the cap is refused, declared or streamed', async () => {
    const big = new Uint8Array(inv.maxBytes + 1);
    await baseline();
    web.cdn.set(SCRIPT_URL, { status: 200, body: big, headers: { 'content-length': String(big.byteLength) } });
    expect(item(await run(), 'analytics')?.state).toBe('fetch-failed');
    web.cdn.set(SCRIPT_URL, { status: 200, body: big, chunks: 64 });
    expect(item(await run(), 'analytics')?.state).toBe('fetch-failed');
    expect(web.forge.issues[0]?.body).toContain('too-large');
  });

  it('a host that never answers times out', async () => {
    const json = { ...inventoryJson(), timeoutMs: 1000 };
    inv = parseInventory(new TextEncoder().encode(JSON.stringify(json)));
    await baseline();
    web.cdn.set(SCRIPT_URL, { status: 200, fail: 'hang' });
    const r = await run();
    expect(item(r, 'analytics')?.state).toBe('fetch-failed');
    expect(web.forge.issues[0]?.body).toContain('timeout');
  });

  it('an unreadable baseline is reported, not guessed', async () => {
    // A record hand-edited into something else (it names another ID).
    web = new FakeWeb(
      {
        [scriptBaselinePath('analytics')]: JSON.stringify({
          version: 1,
          id: 'pay',
          hash: 'off',
          sha256: null,
          bytes: null,
        }),
      },
      clock.now,
    );
    serve('analytics-v1');
    const r = await run();
    expect(item(r, 'analytics')?.state).toBe('baseline-unreadable');
    expect(web.forge.issues.map((i) => i.title)).toContain('Script monitor baseline unreadable: analytics');
    expect(web.forge.pulls.some((p) => p.head.includes('/analytics/'))).toBe(false);
  });
});

describe('hash off and headers', () => {
  it('hash off: presence only, recorded once', async () => {
    setup({ payHash: 'off' });
    const r = await run();
    expect(item(r, 'pay')?.state).toBe('first-copy');
    const pr = web.forge.pulls.find((p) => p.title.includes('pay (presence only)'));
    expect(web.forge.changedPaths(pr?.number as number)).toEqual([scriptBaselinePath('pay')]);
    for (const i of r.items) if (i.pr !== null) web.forge.merge(i.pr);
    web.cdn.set(PAY_URL, { status: 200, body: `differs every time ${Math.random()}` });
    expect(item(await run(), 'pay')?.state).toBe('presence-only');
    web.cdn.delete(PAY_URL);
    expect(item(await run(), 'pay')?.state).toBe('fetch-failed');
  });

  it('a security header that disappears: a pull request and one issue', async () => {
    await baseline();
    serve('checkout-page-csp-gone');
    const r = await run();
    const page = item(r, 'checkout');
    expect(page?.state).toBe('changed');
    expect(web.forge.changedPaths(page?.pr as number)).toEqual([pageBaselinePath('checkout')]);
    expect(web.forge.issues.map((i) => i.title)).toEqual([
      'Security header disappeared: checkout content-security-policy',
    ]);
  });
});

describe('stale pull requests', () => {
  it('a sensor pull request waiting over 7 days gets one issue', async () => {
    await baseline();
    serve('analytics-v2-benign');
    const r = await run();
    const n = item(r, 'analytics')?.pr;
    clock.advance(8 * 24 * HOUR);
    await run();
    await run();
    expect(
      web.forge.issues.filter((i) => i.title === `Script monitor pull request waiting over 7 days: #${n}`),
    ).toHaveLength(1);
  });
});

describe('SEC-4 and hostile names: what the sensor writes', () => {
  it('writes only baseline records and copies named from inventory IDs, on script-monitor branches', async () => {
    await baseline();
    serve('hostile-names', SCRIPT_URL);
    web.cdn.set(PAY_URL, recordedResponse('binary-junk'));
    await run();
    const allowed = new Set([
      scriptBaselinePath('analytics'),
      scriptCopyPath('analytics'),
      scriptBaselinePath('pay'),
      scriptCopyPath('pay'),
      pageBaselinePath('checkout'),
    ]);
    for (const p of web.forge.pulls) {
      expect(p.head).toMatch(/^script-monitor\/(script|page)\/(analytics|pay|checkout)\/[0-9a-f]{16}$/);
      for (const path of web.forge.changedPaths(p.number)) expect(allowed.has(path)).toBe(true);
    }
    // Writes are refs, blobs, trees, commits, pulls, reviewers and issues: never a merge, review,
    // close, comment, workflow or contents call.
    for (const c of web.forge.calls) {
      expect(c.path).toMatch(/^\/(git\/(blobs|trees|commits|refs)|pulls|pulls\/\d+\/requested_reviewers|issues)$/);
    }
    // Hostile bytes executed nothing and named nothing.
    expect(existsSync('/tmp/asf-sensor-pwned')).toBe(false);
    expect((globalThis as Record<string, unknown>).__asfSensorPwned).toBeUndefined();
    expect(web.requests.some((q) => q.url.includes('evil.test'))).toBe(false);
    // Binary bytes are kept exactly.
    const pay = web.forge.pulls.find((p) => p.title === 'Unverified script change: pay');
    expect(Buffer.from(web.forge.file(scriptCopyPath('pay'), pay?.head) as Uint8Array)).toEqual(
      Buffer.from(recordedResponse('binary-junk').bytes),
    );
  });

  it('an inventory URL with hostile path segments still writes under the ID only', async () => {
    const hostile = recordedResponse('hostile-names');
    const json = inventoryJson();
    (json.scripts as Record<string, unknown>[])[0] = {
      ...(json.scripts as Record<string, unknown>[])[0],
      url: hostile.url,
    };
    inv = parseInventory(new TextEncoder().encode(JSON.stringify(json)));
    web.cdn.set(new URL(hostile.url).href, hostile);
    const r = await run();
    expect(item(r, 'analytics')?.state).toBe('first-copy');
    const pr = web.forge.pulls.find((p) => p.title.startsWith('Unverified script change: analytics'));
    expect(web.forge.changedPaths(pr?.number as number)).toEqual([
      scriptBaselinePath('analytics'),
      scriptCopyPath('analytics'),
    ]);
  });
});
