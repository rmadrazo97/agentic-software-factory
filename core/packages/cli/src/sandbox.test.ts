// v0.6 (V6-10): the sandbox fields of `status` (isolation and egress delivered, containment, the
// denied count), the `config` sandbox block and the digest's denied egress. Views hold codes and
// counts only; a denied host is read one by one in the run's events, cleaned for the terminal.
import { type ActionOutput, ConfigViewSchema, DigestViewSchema, INJECTION_MODE } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { renderConfig, renderFactoryStatus, renderItemHeader } from './render.js';
import { renderDigest } from './render-digest.js';
import { deniedMarker, renderDeniedDigest, renderSandbox, renderSandboxConfig } from './render-sandbox.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';
import { configView, factoryStatus, itemStatus, RUN_ID, run, T0 } from './testing/fixtures.js';

type Digest = ActionOutput<'digest'>;
type Sandbox = NonNullable<ActionOutput<'config'>['sandbox']>;

const NOW = new Date('2026-11-30T10:05:00.000Z');

const SANDBOX: Sandbox = {
  adapter: 'e2b',
  delivers: { isolation: 'vm', egress: 'package-mirrors' },
  containment: 'candidate-a',
  lane: { isolation: 'vm', egress: 'package-mirrors', allowHosts: ['api.example.com'] },
  mirrors: [
    { host: 'registry.npmjs.org', readOnly: true },
    { host: 'pypi.org', readOnly: false },
  ],
  injection: INJECTION_MODE,
};

describe('renderSandbox: the status line of plan-v0.6 §1', () => {
  it('isolation, egress, containment and the denied count', () => {
    expect(
      renderSandbox({ isolation: 'vm', egress: 'package-mirrors', containment: 'candidate-a', deniedEgress: 3 }),
    ).toBe('isolation vm · egress package-mirrors · containment candidate-a · denied egress: 3');
  });

  it('nothing from an older service or a run before v0.6', () => {
    expect(renderSandbox({})).toBe('');
    expect(renderSandbox({ isolation: null, egress: null, containment: null, deniedEgress: null })).toBe('');
  });

  it('a run whose sandbox is not created yet: isolation not delivered, the count 0', () => {
    expect(renderSandbox({ isolation: null, egress: null, containment: 'candidate-a', deniedEgress: 0 })).toBe(
      'isolation not delivered yet · containment candidate-a · denied egress: 0',
    );
  });

  it('the open-items marker is a count, and only when there is one', () => {
    expect(deniedMarker(3)).toBe(' [denied egress 3]');
    expect(deniedMarker(0)).toBe('');
    expect(deniedMarker(null)).toBe('');
    expect(deniedMarker(undefined)).toBe('');
  });
});

describe('factory status: the sandbox fields', () => {
  it('scenario (bc): the item header shows the run line with denied egress: 3', () => {
    const s = itemStatus({
      state: 'merged',
      run: run({
        state: 'done',
        isolation: 'vm',
        egress: 'package-mirrors',
        containment: 'candidate-a',
        deniedEgress: 3,
      }),
    });
    expect(renderItemHeader(s, NOW)).toContain(
      '\nisolation vm · egress package-mirrors · containment candidate-a · denied egress: 3',
    );
  });

  it("the item's copy when the run object does not carry the fields", () => {
    const s = itemStatus({ run: run() });
    s.item = { ...s.item, isolation: 'vm', egress: 'none', containment: 'candidate-a', deniedEgress: 0 };
    expect(renderItemHeader(s, NOW)).toContain(
      'isolation vm · egress none · containment candidate-a · denied egress: 0',
    );
  });

  it('no sandbox line from an older service', () => {
    expect(renderItemHeader(itemStatus({ run: run() }), NOW)).not.toContain('egress');
  });

  it('isolation-unavailable and proxy-lost carry a fixed note', () => {
    const noKvm = renderItemHeader(
      itemStatus({ state: 'failed', reason: 'isolation-unavailable', run: run({ state: 'failed' }) }),
      NOW,
    );
    expect(noKvm).toContain('state: failed (isolation-unavailable)');
    expect(noKvm).toContain('no microVM isolation on this host');
    const lost = renderItemHeader(
      itemStatus({ state: 'failed', run: run({ state: 'failed', reason: 'proxy-lost' }) }),
      NOW,
    );
    expect(lost).toContain("the run's egress proxy stopped");
  });

  it('the open-items list marks a run with denials by its count', () => {
    const out = renderFactoryStatus(
      factoryStatus({
        items: [
          {
            key: 'ASF-41',
            app: 'my-app',
            state: 'running',
            reason: null,
            title: 'Add a flag',
            runState: 'running',
            waitKind: null,
            tier: null,
            prNumber: null,
            prUrl: null,
            updatedAt: T0,
            isolation: 'vm',
            egress: 'package-mirrors',
            containment: 'candidate-a',
            deniedEgress: 3,
          },
        ],
      }),
    );
    expect(out).toContain('  ASF-41    my-app  running run running [denied egress 3]  Add a flag');
  });

  it('end to end: `factory status ASF-41` prints the line; the denied hosts only as cleaned events', async () => {
    const t: TestEnv = await makeTestEnv();
    try {
      t.server.on('status', () =>
        itemStatus({
          key: 'ASF-41',
          state: 'running',
          run: run({ isolation: 'vm', egress: 'package-mirrors', containment: 'candidate-a', deniedEgress: 3 }),
          events: [
            {
              id: 7,
              at: T0,
              event: 'egress.denied',
              decision: 'refused',
              reason: null,
              actor: 'service',
              runId: RUN_ID,
              stepId: null,
              data: { host: 'unlisted.example.net', port: 443, internal: false },
            },
          ],
          lastLogId: 7,
        }),
      );
      expect(await t.run('status', 'ASF-41')).toBe(0);
      const out = t.stdout();
      expect(out).toContain('isolation vm · egress package-mirrors · containment candidate-a · denied egress: 3');
      expect(out).toContain('egress.denied  refused  host=unlisted.example.net port=443 internal=false');
    } finally {
      await t.cleanup();
    }
  });

  it('--watch reprints the header when the denied count grows, not when nothing changed', async () => {
    const t: TestEnv = await makeTestEnv();
    try {
      const sb = (n: number) => run({ isolation: 'vm', egress: 'none', containment: 'candidate-a', deniedEgress: n });
      const answers = [
        itemStatus({ state: 'running', run: sb(0), lastLogId: 1 }),
        itemStatus({ state: 'running', run: sb(0), lastLogId: 1 }),
        itemStatus({ state: 'running', run: sb(2), lastLogId: 1 }),
        itemStatus({ state: 'merged', run: sb(2), lastLogId: 1 }),
      ];
      t.server.on('status', (_i, n) => answers[Math.min(n, answers.length) - 1] as (typeof answers)[number]);
      expect(await t.run('status', 'ASF-1', '--watch')).toBe(0);
      const out = t.stdout();
      expect(out.match(/denied egress: 0/g)).toHaveLength(1);
      expect(out.match(/denied egress: 2/g)).toHaveLength(2);
    } finally {
      await t.cleanup();
    }
  });
});

describe('factory config: the sandbox block', () => {
  it('the fixture is a valid ConfigView', () => {
    expect(ConfigViewSchema.safeParse(configView({ sandbox: SANDBOX })).success).toBe(true);
  });

  it('adapter, delivered, containment, injection off, the lane and each mirror', () => {
    expect(renderSandboxConfig(SANDBOX)).toEqual([
      'sandbox        e2b delivers isolation vm, egress package-mirrors; containment candidate-a; injection off',
      'lane sandbox   isolation vm, egress package-mirrors, allow hosts: api.example.com',
      'mirror         registry.npmjs.org (read-only)',
      'mirror         pypi.org (NOT read-only)',
    ]);
    expect(renderConfig(configView({ sandbox: SANDBOX }))).toContain('injection off');
  });

  it('no lane, no mirror, no adapter, and an older service', () => {
    expect(renderSandboxConfig({ ...SANDBOX, lane: null, mirrors: [] })).toEqual([
      'sandbox        e2b delivers isolation vm, egress package-mirrors; containment candidate-a; injection off',
      'lane sandbox   none applied',
      'mirrors        none',
    ]);
    expect(renderSandboxConfig(null)).toEqual([
      'sandbox        none configured: no run starts (isolation-unavailable)',
    ]);
    expect(renderSandboxConfig(undefined)).toEqual([]);
    expect(renderConfig(configView())).not.toContain('sandbox');
  });
});

describe('factory digest: denied egress as counts', () => {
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

  it('requests, of them internal, runs; none; absent from an older service', () => {
    const d = digest({ deniedEgress: { total: 5, internal: 2, runs: 1 } });
    expect(DigestViewSchema.safeParse(d).success).toBe(true);
    expect(renderDigest(d)).toContain('\nDenied egress: 5 requests (2 to an internal address) in 1 run\n');
    expect(renderDeniedDigest({ total: 1, internal: 0, runs: 1 })).toBe(
      'Denied egress: 1 request (0 to an internal address) in 1 run',
    );
    expect(renderDigest(digest({ deniedEgress: { total: 0, internal: 0, runs: 0 } }))).toContain('Denied egress: none');
    expect(renderDigest(digest())).not.toContain('Denied egress');
  });
});
