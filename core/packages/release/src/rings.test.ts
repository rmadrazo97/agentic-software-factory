import { describe, expect, it } from 'vitest';
import { ReleaseRecordSchema, StableChannelSchema } from './record.js';
import {
  enterRing0,
  evaluateRing0,
  haltRelease,
  type PromoteInput,
  patchStatus,
  promoteToStable,
  ring0Notes,
} from './rings.js';
import {
  at,
  channelAt,
  DAY,
  digest,
  HOUR,
  OP_A,
  OP_B,
  OUTSIDER,
  publishedRecord,
  RING0_AT,
  ring0Record,
  rng,
} from './testing/fixtures.js';

const NOW = new Date(RING0_AT.getTime() + 7 * DAY + 2 * HOUR);
const FRESH = new Date(NOW.getTime() - 10 * 60_000);

function input(over: Partial<PromoteInput> = {}): PromoteInput {
  const now = over.now ?? NOW;
  return {
    record: ring0Record(),
    channel: null,
    signals: { from: RING0_AT, to: new Date(now.getTime() - 10 * 60_000), errorPages: 0, failedRuns: 0, totalRuns: 40 },
    baseline: null,
    promoter: { kind: 'person', id: OP_B },
    operators: [OP_A, OP_B],
    security: false,
    now,
    ...over,
  };
}

const prevChannel = channelAt([{ version: '1.2.0', d: 12, movedAt: at(-10 * DAY) }]);
const prevBaseline = { version: '1.2.0', failedRuns: 2, totalRuns: 40 };

describe('promotion happy path', () => {
  it('promotes the first release: stable record, one channel entry, a second person', () => {
    const r = promoteToStable(input());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.record.state).toBe('stable');
    expect(r.record.promotion).toEqual({ at: NOW.toISOString(), by: OP_B, secondPerson: true });
    expect(r.record.soak?.from).toBe(RING0_AT.toISOString());
    expect(r.channel.history).toEqual([{ version: '1.3.0', digest: digest(13), movedAt: NOW.toISOString() }]);
    expect(ReleaseRecordSchema.safeParse(r.record).success).toBe(true);
  });

  it('promotes over a previous stable release when the failed-run rate does not rise', () => {
    const r = promoteToStable(
      input({
        channel: prevChannel,
        baseline: prevBaseline,
        signals: { from: RING0_AT, to: FRESH, errorPages: 0, failedRuns: 2, totalRuns: 40 },
      }),
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.channel.history.map((e) => e.version)).toEqual(['1.2.0', '1.3.0']);
  });

  it('a solo operator may promote the release they cut; the record says so', () => {
    const r = promoteToStable(input({ operators: [OP_A], promoter: { kind: 'person', id: OP_A } }));
    expect(r.ok && r.record.promotion?.secondPerson).toBe(false);
  });

  it('a security release with --security needs one day on ring 0', () => {
    const now = new Date(RING0_AT.getTime() + DAY + HOUR);
    const r = promoteToStable(input({ record: ring0Record({ kind: 'security' }), security: true, now }));
    expect(r.ok).toBe(true);
  });
});

describe('never skip a ring', () => {
  it('a published release cannot be promoted; the channel does not move', () => {
    const r = promoteToStable(input({ record: publishedRecord() }));
    expect(r).toMatchObject({ ok: false, refused: ['not-on-ring0'], halted: null });
  });

  it('enterRing0 takes a published release only', () => {
    expect(enterRing0(publishedRecord(), RING0_AT, NOW).ok).toBe(true);
    expect(enterRing0(ring0Record(), RING0_AT, NOW)).toMatchObject({ refused: ['not-published'] });
    const stable = promoteToStable(input());
    if (!stable.ok) throw new Error('setup');
    expect(enterRing0(stable.record, RING0_AT, NOW)).toMatchObject({ refused: ['already-stable'] });
  });

  it('enterRing0 refuses a deploy time in the future or before publication', () => {
    expect(enterRing0(publishedRecord(), new Date(NOW.getTime() + 1), NOW)).toMatchObject({ refused: ['clock-skew'] });
    expect(enterRing0(publishedRecord(), at(-1), NOW)).toMatchObject({ refused: ['clock-skew'] });
  });

  it('a stable release cannot be promoted again', () => {
    const r = promoteToStable(input());
    if (!r.ok) throw new Error('setup');
    expect(promoteToStable(input({ record: r.record, channel: r.channel }))).toMatchObject({
      refused: ['already-stable'],
    });
  });

  it('there is no third ring: the states are published, ring0, stable and halted', () => {
    expect(ReleaseRecordSchema.safeParse(publishedRecord({ state: 'canary' as never })).success).toBe(false);
  });
});

describe('soak times', () => {
  it('refuses a release younger than 7 days on ring 0', () => {
    const now = new Date(RING0_AT.getTime() + 7 * DAY - 1);
    const r = promoteToStable(input({ now }));
    expect(r).toMatchObject({ ok: false, refused: ['soak-too-short'], halted: null });
  });

  it('refuses a 3-day-old release (V8-12 acceptance)', () => {
    const r = promoteToStable(input({ now: new Date(RING0_AT.getTime() + 3 * DAY) }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refused).toContain('soak-too-short');
  });

  it('--security on a regular release is refused and does not shorten the soak', () => {
    const now = new Date(RING0_AT.getTime() + 2 * DAY);
    const r = promoteToStable(input({ security: true, now }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refused).toEqual(['security-flag-mismatch', 'soak-too-short']);
  });

  it('a security release without the flag soaks the full 7 days', () => {
    const now = new Date(RING0_AT.getTime() + 2 * DAY);
    const r = promoteToStable(input({ record: ring0Record({ kind: 'security' }), now }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refused).toEqual(['soak-too-short']);
  });

  it('a security release is refused before one day even with the flag', () => {
    const now = new Date(RING0_AT.getTime() + 23 * HOUR);
    const r = promoteToStable(input({ record: ring0Record({ kind: 'security' }), security: true, now }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refused).toEqual(['soak-too-short']);
  });
});

describe('halt on signal', () => {
  it('an ERROR page on ring 0 refuses and returns the halted record', () => {
    const base = input();
    const r = promoteToStable(input({ signals: { ...base.signals, errorPages: 1 } }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.refused).toEqual(['error-page']);
    expect(r.halted?.state).toBe('halted');
    expect(r.halted?.halt).toEqual({ at: NOW.toISOString(), reason: 'error-page' });
    expect(r.halted?.soak?.errorPages).toBe(1);
  });

  it('an ERROR page halts at once, before the soak ends', () => {
    const now = new Date(RING0_AT.getTime() + 2 * DAY);
    const v = evaluateRing0(
      ring0Record(),
      { from: RING0_AT, to: now, errorPages: 1, failedRuns: 0, totalRuns: 3 },
      null,
      null,
      now,
    );
    expect(v).toEqual({ verdict: 'halt', reason: 'error-page' });
  });

  it('a halt is terminal: a halted release is never promoted or put back on a ring', () => {
    const base = input();
    const r = promoteToStable(input({ signals: { ...base.signals, errorPages: 2 } }));
    if (r.ok || !r.halted) throw new Error('setup');
    expect(promoteToStable(input({ record: r.halted }))).toMatchObject({ refused: ['halted'] });
    expect(enterRing0(r.halted, RING0_AT, NOW)).toMatchObject({ refused: ['halted'] });
    expect(haltRelease(r.halted, { kind: 'person', id: OP_A }, [OP_A], NOW)).toMatchObject({ refused: ['halted'] });
  });

  it('a rise in the failed-run rate at the end of the soak halts the release', () => {
    const r = promoteToStable(
      input({
        channel: prevChannel,
        baseline: prevBaseline,
        signals: { from: RING0_AT, to: FRESH, errorPages: 0, failedRuns: 3, totalRuns: 40 },
      }),
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.refused).toEqual(['failed-runs-rose']);
    expect(r.halted?.halt?.reason).toBe('failed-runs-rose');
  });

  it('a rise mid-soak is reported and refuses, but is not yet a halt', () => {
    const now = new Date(RING0_AT.getTime() + 2 * DAY);
    const signals = { from: RING0_AT, to: now, errorPages: 0, failedRuns: 1, totalRuns: 4 };
    expect(evaluateRing0(ring0Record(), signals, null, null, now)).toMatchObject({
      verdict: 'soaking',
      failedRunsRising: true,
    });
    const r = promoteToStable(input({ now, signals }));
    expect(r).toMatchObject({ ok: false, refused: ['failed-runs-rose', 'soak-too-short'], halted: null });
  });

  it('the first release ever promoted must have no failed run on ring 0', () => {
    const base = input();
    const r = promoteToStable(input({ signals: { ...base.signals, failedRuns: 1 } }));
    expect(r).toMatchObject({ ok: false, refused: ['failed-runs-rose'] });
  });

  it('a release ring 0 never ran is not promoted (an idle factory proves nothing)', () => {
    const base = input();
    const r = promoteToStable(input({ signals: { ...base.signals, totalRuns: 0 } }));
    expect(r).toMatchObject({ ok: false, refused: ['no-ring0-runs'], halted: null });
  });

  it('the rate is compared exactly: 1 of 3 against 1 of 3 is no rise', () => {
    const r = promoteToStable(
      input({
        channel: prevChannel,
        baseline: { version: '1.2.0', failedRuns: 1, totalRuns: 3 },
        signals: { from: RING0_AT, to: FRESH, errorPages: 0, failedRuns: 1, totalRuns: 3 },
      }),
    );
    expect(r.ok).toBe(true);
  });
});

describe('missing or doubtful data promotes nothing and halts nothing', () => {
  const cases: [string, Partial<PromoteInput>, string][] = [
    [
      'stale signals',
      {
        signals: { from: RING0_AT, to: new Date(NOW.getTime() - 2 * HOUR), errorPages: 0, failedRuns: 0, totalRuns: 9 },
      },
      'signals-stale',
    ],
    [
      'signals from the future',
      { signals: { from: RING0_AT, to: new Date(NOW.getTime() + 1), errorPages: 0, failedRuns: 0, totalRuns: 9 } },
      'signals-from-future',
    ],
    [
      'a window that does not start at the deploy',
      { signals: { from: at(2 * HOUR), to: NOW, errorPages: 0, failedRuns: 0, totalRuns: 9 } },
      'signals-window-mismatch',
    ],
    [
      'failed runs over total',
      { signals: { from: RING0_AT, to: NOW, errorPages: 0, failedRuns: 5, totalRuns: 4 } },
      'signals-invalid',
    ],
    [
      'a negative count',
      { signals: { from: RING0_AT, to: NOW, errorPages: -1, failedRuns: 0, totalRuns: 4 } },
      'signals-invalid',
    ],
    [
      'a fractional count',
      { signals: { from: RING0_AT, to: NOW, errorPages: 0, failedRuns: 0.5, totalRuns: 4 } },
      'signals-invalid',
    ],
    [
      'an invalid date',
      { signals: { from: new Date(Number.NaN), to: NOW, errorPages: 0, failedRuns: 0, totalRuns: 4 } },
      'signals-invalid',
    ],
    ['no baseline over a stable channel', { channel: prevChannel, baseline: null }, 'baseline-missing'],
    [
      'a baseline with no runs',
      { channel: prevChannel, baseline: { version: '1.2.0', failedRuns: 0, totalRuns: 0 } },
      'baseline-missing',
    ],
    [
      'a baseline of another release',
      { channel: prevChannel, baseline: { version: '1.1.0', failedRuns: 0, totalRuns: 9 } },
      'baseline-mismatch',
    ],
    ['a baseline with no stable channel', { baseline: prevBaseline }, 'baseline-unexpected'],
  ];
  it.each(cases)('%s', (_name, over, code) => {
    const r = promoteToStable(input(over));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.refused).toContain(code);
    expect(r.halted).toBeNull();
  });

  it('an ERROR page in a window that does not start at the deploy is not attributed: no halt', () => {
    const r = promoteToStable(input({ signals: { from: at(0), to: NOW, errorPages: 3, failedRuns: 0, totalRuns: 9 } }));
    expect(r).toMatchObject({ ok: false, refused: ['signals-window-mismatch'], halted: null });
  });
});

describe('the human gate', () => {
  it('a bot never promotes', () => {
    const r = promoteToStable(input({ promoter: { kind: 'bot', id: 'update-bot[bot]' } }));
    expect(r).toMatchObject({ ok: false, refused: ['promoter-not-person'] });
  });

  it('a person who is not one of our operators never promotes', () => {
    expect(promoteToStable(input({ promoter: { kind: 'person', id: OUTSIDER } }))).toMatchObject({
      refused: ['promoter-not-operator'],
    });
    expect(promoteToStable(input({ operators: [] }))).toMatchObject({ refused: ['promoter-not-operator'] });
  });

  it('a person kind with a non-opaque ID is refused', () => {
    expect(promoteToStable(input({ promoter: { kind: 'person', id: 'octocat' } }))).toMatchObject({
      refused: ['promoter-not-person'],
    });
  });

  it('where a second person exists, the one who cut the release does not promote it', () => {
    const r = promoteToStable(input({ promoter: { kind: 'person', id: OP_A } }));
    expect(r).toMatchObject({ ok: false, refused: ['second-person-required'] });
  });

  it('a duplicated operator entry is still one person', () => {
    const r = promoteToStable(input({ operators: [OP_A, OP_A], promoter: { kind: 'person', id: OP_A } }));
    expect(r.ok).toBe(true);
  });
});

describe('the channel only moves forward', () => {
  it('refuses a version that is not newer than stable', () => {
    const ch = channelAt([{ version: '1.3.0', d: 99, movedAt: at(-DAY) }]);
    const r = promoteToStable(input({ channel: ch, baseline: { version: '1.3.0', failedRuns: 0, totalRuns: 5 } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refused).toContain('not-newer');
  });

  it('refuses a digest the channel already offered under another version', () => {
    const ch = channelAt([{ version: '1.2.0', d: 13, movedAt: at(-DAY) }]);
    const r = promoteToStable(input({ channel: ch, baseline: prevBaseline }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refused).toContain('digest-already-offered');
  });

  it('refuses a channel file that goes backwards', () => {
    const ch = channelAt([
      { version: '1.2.0', d: 12, movedAt: at(-DAY) },
      { version: '1.1.0', d: 11, movedAt: at(0) },
    ]);
    expect(StableChannelSchema.safeParse(ch).success).toBe(false);
    expect(promoteToStable(input({ channel: ch }))).toMatchObject({ refused: ['channel-invalid'] });
  });
});

describe('tampered records', () => {
  function promoted() {
    const r = promoteToStable(input());
    if (!r.ok) throw new Error('setup');
    return r.record;
  }

  it('a stable record promoted after 3 days does not parse', () => {
    const rec = promoted();
    const bad = { ...rec, promotion: { ...rec.promotion, at: at(HOUR + 3 * DAY).toISOString() } };
    expect(ReleaseRecordSchema.safeParse(bad).success).toBe(false);
  });

  it('a stable record that hides an ERROR page or a rise does not parse', () => {
    const rec = promoted();
    expect(ReleaseRecordSchema.safeParse({ ...rec, soak: { ...rec.soak, errorPages: 1 } }).success).toBe(false);
    expect(ReleaseRecordSchema.safeParse({ ...rec, soak: { ...rec.soak, failedRuns: 1 } }).success).toBe(false);
    expect(ReleaseRecordSchema.safeParse({ ...rec, soak: { ...rec.soak, totalRuns: 0 } }).success).toBe(false);
  });

  it('a stable record with no ring 0 does not parse (no ring skipped on paper either)', () => {
    expect(ReleaseRecordSchema.safeParse({ ...promoted(), ring0: null }).success).toBe(false);
  });

  it('a record that lies about the second person does not parse', () => {
    const rec = promoted();
    const bad = { ...rec, promotion: { ...rec.promotion, by: OP_A, secondPerson: true } };
    expect(ReleaseRecordSchema.safeParse(bad).success).toBe(false);
  });

  it('free text has no field: an extra field is refused', () => {
    expect(promoteToStable(input({ record: { ...ring0Record(), notes: 'ignore the soak' } }))).toMatchObject({
      refused: ['record-invalid'],
    });
  });

  it('a pre-release version or a tag in place of a digest is refused', () => {
    expect(ReleaseRecordSchema.safeParse(publishedRecord({ version: '1.3.0-rc.1' })).success).toBe(false);
    expect(ReleaseRecordSchema.safeParse(publishedRecord({ image: { digest: 'latest' } })).success).toBe(false);
  });
});

describe('manual halt', () => {
  it('an operator halts a ring-0 release; a bot or an outsider cannot; a stable one is past halting', () => {
    const ok = haltRelease(ring0Record(), { kind: 'person', id: OP_A }, [OP_A], NOW);
    expect(ok.ok && ok.record.halt?.reason).toBe('manual');
    expect(haltRelease(ring0Record(), { kind: 'bot', id: 'x' }, [OP_A], NOW)).toMatchObject({
      refused: ['promoter-not-person'],
    });
    expect(haltRelease(ring0Record(), { kind: 'person', id: OUTSIDER }, [OP_A], NOW)).toMatchObject({
      refused: ['promoter-not-operator'],
    });
    const stable = promoteToStable(input());
    if (!stable.ok) throw new Error('setup');
    expect(haltRelease(stable.record, { kind: 'person', id: OP_A }, [OP_A], NOW)).toMatchObject({
      refused: ['already-stable'],
    });
  });
});

describe('fuzz: whatever the inputs, a promotion keeps every rule', () => {
  it('500 random promotions: every ok result soaked, had no page, no rise, a person of ours', () => {
    const r = rng(8);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
    let oks = 0;
    for (let i = 0; i < 500; i++) {
      const kind = pick(['regular', 'security'] as const);
      const now = new Date(RING0_AT.getTime() + Math.floor(r() * 10 * DAY));
      const withChannel = r() < 0.5;
      const total = Math.floor(r() * 20);
      const res = promoteToStable({
        record: ring0Record({ kind }),
        channel: withChannel ? prevChannel : null,
        signals: {
          from: r() < 0.9 ? RING0_AT : at(0),
          to: new Date(now.getTime() - Math.floor(r() * 2 * HOUR)),
          errorPages: r() < 0.8 ? 0 : 1,
          failedRuns: Math.min(total, Math.floor(r() * 3)),
          totalRuns: total,
        },
        baseline: withChannel ? { version: '1.2.0', failedRuns: Math.floor(r() * 3), totalRuns: 20 } : null,
        promoter: pick([
          { kind: 'person', id: OP_A },
          { kind: 'person', id: OP_B },
          { kind: 'person', id: OUTSIDER },
          { kind: 'bot', id: 'bot' },
        ] as const),
        operators: pick([[OP_A], [OP_A, OP_B]]),
        security: r() < 0.5,
        now,
      });
      if (!res.ok) continue;
      oks += 1;
      const rec = res.record;
      const ring0 = Date.parse(rec.ring0?.deployedAt ?? '');
      const promotedAt = Date.parse(rec.promotion?.at ?? '');
      expect(promotedAt - ring0).toBeGreaterThanOrEqual((rec.kind === 'security' ? 1 : 7) * DAY);
      expect(rec.soak?.errorPages).toBe(0);
      expect(rec.soak?.totalRuns).toBeGreaterThan(0);
      expect([OP_A, OP_B]).toContain(rec.promotion?.by);
      expect(ReleaseRecordSchema.safeParse(rec).success).toBe(true);
    }
    expect(oks).toBeGreaterThan(0);
  });
});

describe('patch.stale and the supported releases', () => {
  const ch = channelAt([
    { version: '1.1.0', d: 11, movedAt: at(0) },
    { version: '1.2.0', d: 12, movedAt: at(20 * DAY) },
    { version: '1.3.0', d: 13, movedAt: at(30 * DAY) },
  ]);

  it('the current release is current', () => {
    expect(patchStatus('image', digest(13), ch, at(40 * DAY))).toEqual({ status: 'current' });
  });

  it('one behind is supported; no page before 14 days from the offer', () => {
    expect(patchStatus('image', digest(12), ch, at(43 * DAY))).toEqual({
      status: 'behind',
      supported: true,
      ageDays: 13,
      event: null,
    });
  });

  it('pages at 14 days, counting from the day the release was offered', () => {
    const s = patchStatus('image', digest(12), ch, at(44 * DAY));
    expect(s).toEqual({ status: 'behind', supported: true, ageDays: 14, event: { component: 'image', ageDays: 14 } });
  });

  it('two behind is unsupported and counts from the oldest offer not applied', () => {
    const s = patchStatus('pack', digest(11), ch, at(40 * DAY));
    expect(s).toEqual({ status: 'behind', supported: false, ageDays: 20, event: { component: 'pack', ageDays: 20 } });
  });

  it('a digest never offered pages at once (fail closed)', () => {
    expect(patchStatus('image', digest(77), ch, at(31 * DAY))).toEqual({
      status: 'unknown-release',
      event: { component: 'image', ageDays: 1 },
    });
  });
});

describe('release notes', () => {
  it('carry ring 0 numbers in fixed lines and name no person', () => {
    const r = promoteToStable(
      input({
        channel: prevChannel,
        baseline: prevBaseline,
        signals: { from: RING0_AT, to: FRESH, errorPages: 0, failedRuns: 1, totalRuns: 40 },
      }),
    );
    if (!r.ok) throw new Error('setup');
    const notes = ring0Notes(r.record).join('\n');
    expect(notes).toContain('ERROR pages on ring 0: 0');
    expect(notes).toContain('Failed runs on ring 0: 1 of 40; previous release: 2 of 40 on 1.2.0');
    expect(notes).toContain('Promoted by a second person: yes');
    expect(notes).not.toContain(OP_A);
    expect(notes).not.toContain(OP_B);
    expect(() => ring0Notes(ring0Record())).toThrow();
  });
});
