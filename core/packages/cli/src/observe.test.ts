// v0.4 (V4-4): `factory digest` and the export line of `factory status`.
import { type ActionOutput, ApiError, DIGEST_FOOTER, DigestViewSchema } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLI_COMMAND_OF } from './program.js';
import { formatAge, renderExportHealth } from './render.js';
import { formatHeartbeatValue, renderDigest } from './render-digest.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';
import { factoryStatus } from './testing/fixtures.js';

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

type Digest = ActionOutput<'digest'>;

function digest(over: Partial<Digest> = {}): Digest {
  return {
    window: {
      week: '2026-W49',
      start: '2026-11-30T00:00:00.000Z',
      end: '2026-12-07T00:00:00.000Z',
      weeks: 1,
      countsOnly: false,
      early: false,
    },
    heartbeat: [
      { n: 1, label: 'changes released', value: 5, count: 5, note: 'merged, not released' },
      { n: 2, label: 'lead time, median', value: 3.25, count: 5, note: 'merged, not released' },
      { n: 3, label: 'change fail rate', value: 0.2, count: 5, note: 'reverts only' },
      { n: 5, label: 'merge rate', value: 0.8333, count: 6 },
      {
        n: 6,
        label: 'model cost per accepted change',
        value: 1.234,
        count: 6,
        note: 'harness-reported, at list price, not a bill',
      },
      { n: 8, label: 'health-gate trips', value: null, count: 0, note: 'not measured' },
    ],
    needsYou: [
      { key: 'ASF-4', app: 'my-app', kind: 'brief', ageDays: 2 },
      { key: 'ASF-5', app: 'my-app', kind: 'run-pr', ageDays: 1 },
      { key: null, app: 'other', kind: 'session-branch', ageDays: 0 },
    ],
    needsYouMore: 1,
    limitFailures: [{ key: 'ASF-3', app: 'my-app', branch: 'factory/ASF-3-0b0d7a52' }],
    refusals: [
      { check: 'forbidden-path', count: 2 },
      { check: 'door-auth', count: 1 },
    ],
    unverified: 0,
    export: { on: true, backlog: 0, oldestAgeSeconds: null },
    ...over,
  };
}

describe('factory digest', () => {
  it('the fixture is a valid DigestView (strict: no title, no person field)', () => {
    expect(DigestViewSchema.safeParse(digest()).success).toBe(true);
  });

  it('prints the heartbeat block with every count, needs-you, limits, refusals, unverified and the footer', async () => {
    t.server.on('digest', () => digest());
    expect(await t.run('digest')).toBe(0);
    expect(t.server.callsOf('digest')[0]?.body).toEqual({});
    expect(t.server.callsOf('digest')[0]?.door).toBe('cli');
    const out = t.stdout();
    expect(out).toContain('Digest 2026-W49 (2026-11-30 to 2026-12-06)');
    expect(out).toMatch(/1 {2}changes released\s+5 {2}\(5 events\) {2}merged, not released/);
    expect(out).toMatch(/2 {2}lead time, median\s+3\.3 h {2}\(5 events\)/);
    expect(out).toMatch(/3 {2}change fail rate\s+20% {2}\(5 events\) {2}reverts only/);
    expect(out).toMatch(/5 {2}merge rate\s+83% {2}\(6 events\)/);
    expect(out).toMatch(/6 {2}model cost per accepted change\s+\$1\.23 {2}\(6 events\) {2}harness-reported/);
    expect(out).toMatch(/8 {2}health-gate trips\s+- {2}\(0 events\) {2}not measured/);
    expect(out).toContain('ASF-4     my-app  brief  2 days');
    expect(out).toContain('-         other  session-branch  0 days');
    expect(out).toContain('1 more: factory needs-you');
    expect(out).toContain('ASF-3     my-app  branch factory/ASF-3-0b0d7a52');
    expect(out).toMatch(/forbidden-path {2}2/);
    expect(out).toMatch(/door-auth\s+1/);
    expect(out).toContain('unverified: 0');
    expect(out).not.toContain('export backlog');
    expect(out.trimEnd().endsWith(DIGEST_FOOTER)).toBe(true);
  });

  it('--week is sent as given; the CLI never sends claimPost (the Slack door claims the post)', async () => {
    t.server.on('digest', (i) => digest({ window: { ...digest().window, week: i.week ?? '2026-W49' } }));
    expect(await t.run('digest', '--week', '2026-w49')).toBe(0);
    expect(t.server.callsOf('digest')[0]?.body).toEqual({ week: '2026-W49' });
    expect(t.server.calls.some((c) => JSON.stringify(c.body).includes('claimPost'))).toBe(false);
    expect(CLI_COMMAND_OF.digest).toBe('digest');
  });

  it('a malformed week, or a W53 its year lacks, is refused before any call', async () => {
    expect(await t.run('digest', '--week', '2026-50')).toBe(2);
    expect(await t.run('digest', '--week', '2025-W53')).toBe(2);
    expect(t.server.callsOf('digest')).toHaveLength(0);
    expect(t.stderr()).toContain('an ISO week that exists');
    // 2026 has 53 ISO weeks.
    t.server.on('digest', () => digest());
    expect(await t.run('digest', '--week', '2026-W53')).toBe(0);
  });

  it('the service’s bad-week refusal exits 1 with a hint', async () => {
    t.server.on('digest', () => {
      throw new ApiError('invalid-input', 'no such week', 'bad-week');
    });
    expect(await t.run('digest')).toBe(1);
    expect(t.stderr()).toContain('refused (invalid-input/bad-week)');
    expect(t.stderr()).toContain('no such ISO week');
  });

  it('an empty week renders counts of 0 and "nothing"', () => {
    const out = renderDigest(
      digest({
        window: { ...digest().window, weeks: 4, countsOnly: true, early: true },
        heartbeat: digest().heartbeat.map((r) => ({ ...r, value: null, count: 0 })),
        needsYou: [],
        needsYouMore: 0,
        limitFailures: [],
        refusals: [],
      }),
    );
    expect(out).toContain('heartbeat over 4 weeks (few events this week); counts only; early weeks');
    expect(out).toMatch(/1 {2}changes released\s+- {2}\(0 events\)/);
    expect(out).toContain('Needs you\n  nothing');
    expect(out).not.toContain('Runs failed at a limit');
    expect(out).not.toContain('Refusals by check');
    expect(out).toContain('unverified: 0');
  });

  it('shows the export backlog only when it is not zero', () => {
    const out = renderDigest(digest({ export: { on: true, backlog: 12, oldestAgeSeconds: 3 * 86_400 + 4 * 3600 } }));
    expect(out).toContain('export backlog: 12 rows, oldest unsent 3d04h');
  });

  it('--json prints the view as served', async () => {
    t.server.on('digest', () => digest());
    expect(await t.run('digest', '--json')).toBe(0);
    expect(JSON.parse(t.stdout())).toEqual(digest());
  });

  it('cleans terminal control characters from served strings', () => {
    // The schema refuses such an app name; the renderer still never passes one through.
    const d = digest({ needsYou: [{ key: 'ASF-4', app: 'my\u001b[2Japp', kind: 'brief', ageDays: 1 }] });
    expect(renderDigest(d)).not.toContain('\u001b');
  });
});

describe('heartbeat values by unit', () => {
  it.each([
    [{ n: 1, label: 'changes released', value: 4, count: 4 }, '4'],
    [{ n: 2, label: 'lead time, median', value: 0.04, count: 1 }, '0.0 h'],
    [{ n: 3, label: 'change fail rate', value: 0, count: 3 }, '0%'],
    [{ n: 5, label: 'merge rate', value: 1, count: 3 }, '100%'],
    [{ n: 6, label: 'model cost per accepted change', value: 0.5, count: 2 }, '$0.50'],
    [{ n: 8, label: 'health-gate trips', value: null, count: 0 }, '-'],
  ] as const)('%o → %s', (row, text) => {
    expect(formatHeartbeatValue(row)).toBe(text);
  });
});

describe('factory status: the export line (v0.4 §3.1 step 8)', () => {
  it('on, with the backlog and the oldest unsent row’s age', async () => {
    t.server.on('status', () =>
      factoryStatus({
        health: { ...factoryStatus().health, export: { on: true, backlog: 3, oldestAgeSeconds: 7500 } },
      }),
    );
    expect(await t.run('status')).toBe(0);
    expect(t.stdout()).toMatch(/^export {7}on, backlog 3 rows, oldest unsent 2h05m$/m);
  });

  it('off with no endpoint; unknown from a service that does not report it', async () => {
    t.server.on('status', (_i, n) =>
      n === 1
        ? factoryStatus({
            health: { ...factoryStatus().health, export: { on: false, backlog: 0, oldestAgeSeconds: null } },
          })
        : factoryStatus(),
    );
    expect(await t.run('status')).toBe(0);
    expect(t.stdout()).toMatch(/^export {7}off$/m);
    t.out.length = 0;
    expect(await t.run('status')).toBe(0);
    expect(t.stdout()).toMatch(/^export {7}unknown$/m);
  });

  it('renders an empty backlog without an age', () => {
    expect(renderExportHealth({ on: true, backlog: 0, oldestAgeSeconds: null })).toBe('on, backlog 0 rows');
    expect(renderExportHealth({ on: true, backlog: 1, oldestAgeSeconds: 40 })).toBe(
      'on, backlog 1 row, oldest unsent 40s',
    );
    expect(formatAge(86_400)).toBe('1d00h');
  });
});
