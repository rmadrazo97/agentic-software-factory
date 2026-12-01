// V8-11's pure rules (plan-v0.8 3.1, inv-82; request ahead-v08-ops 5).
import { describe, expect, it } from 'vitest';
import { ageHours, compareRowCounts, installGate } from './rules.js';

describe('restore check, install gate, health ages', () => {
  it('compareRowCounts: exact per table, both ways; nothing counted proves nothing', () => {
    expect(compareRowCounts({ runs: 3, run_log: 10 }, { run_log: 10, runs: 3 })).toEqual({
      ok: true,
      tables: 2,
      mismatched: [],
    });
    expect(compareRowCounts({ runs: 3 }, { runs: 2 })).toMatchObject({ ok: false, mismatched: ['runs'] });
    expect(compareRowCounts({ runs: 3 }, {})).toMatchObject({ ok: false, mismatched: ['runs'] });
    expect(compareRowCounts({ runs: 3 }, { runs: 3, extra: 0 })).toMatchObject({ ok: false, mismatched: ['extra'] });
    expect(compareRowCounts({}, {})).toEqual({ ok: false, tables: 0, mismatched: [] });
  });

  it('installGate: before a passed restore check only `session` starts', () => {
    expect(installGate('session', null)).toBeNull();
    for (const lane of ['development', 'maintenance', 'triage', 'review']) {
      expect(installGate(lane, null)).toBe('install-incomplete');
      expect(installGate(lane, new Date())).toBeNull();
    }
  });

  it('ageHours: whole hours, null for never', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    expect(ageHours(null, now)).toBeNull();
    expect(ageHours(new Date('2026-12-01T02:30:00Z'), now)).toBe(9);
    expect(ageHours(new Date('2026-12-02T00:00:00Z'), now)).toBe(0);
  });
});
