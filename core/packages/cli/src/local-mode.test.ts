// Decision 80: `factory status` and the digest show local mode first (absent in cloud mode).
import { type ActionOutput, DigestViewSchema, localModeView } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { renderFactoryStatus } from './render.js';
import { renderDigest } from './render-digest.js';
import { factoryStatus } from './testing/fixtures.js';

type Digest = ActionOutput<'digest'>;
const digest = (over: Partial<Digest> = {}): Digest => ({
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
});

describe('decision 80: local mode in the CLI', () => {
  it('status: the first line says local mode and what is off', () => {
    const base = factoryStatus();
    const out = renderFactoryStatus({ ...base, health: { ...base.health, localMode: localModeView() } });
    const first = out.split('\n')[0] ?? '';
    expect(first).toMatch(/^mode +LOCAL MODE \(seat route; owner's own repos only; off: /);
    expect(first).toContain('no microVM: every run shares one Lima VM (poc-vm)');
    expect(first).toContain('open egress: no run proxy');
    expect(first).toContain('the claude login is in the same VM as agent commands');
    expect(renderFactoryStatus(base)).not.toContain('LOCAL MODE');
  });

  it('digest: local mode under the heading', () => {
    const d = digest({ localMode: localModeView() });
    expect(DigestViewSchema.safeParse(d).success).toBe(true);
    expect(renderDigest(d).split('\n')[1]).toMatch(/^LOCAL MODE \(seat route/);
    expect(renderDigest(digest())).not.toContain('LOCAL MODE');
  });
});

describe('decision 93: one status line per slot VM', () => {
  it('shows each slot, a failed VM with its rule, and a broken login with its fallback command', () => {
    const base = factoryStatus();
    const out = renderFactoryStatus({
      ...base,
      slots: [
        { slot: 1, vm: 'ok', toolchains: ['node 24.11.0'], login: 'ok', liveStep: { key: 'GH-12', kind: 'build' } },
        { slot: 2, vm: 'fail', rule: 'host-reachable', toolchains: null, login: 'broken', liveStep: null },
      ],
    }).split('\n');
    expect(out).toContain('slot 1       vm ok; toolchains node 24.11.0; login ok; live step GH-12 build');
    expect(out).toContain(
      'slot 2       vm FAIL (host-reachable); toolchains unread; login BROKEN: sign in again with scripts/poc.sh login 2; live step none',
    );
    // One slot (the default): no slot lines, as before.
    expect(renderFactoryStatus(base)).not.toMatch(/^slot /m);
  });
});
