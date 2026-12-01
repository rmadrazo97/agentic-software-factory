import { describe, expect, it } from 'vitest';
import {
  isIsoWeek,
  isoWeekOf,
  parseInstant,
  weekFromOrdinal,
  weekIndex,
  weekOrdinal,
  weeksInIsoYear,
} from './weeks.js';

describe('ISO weeks', () => {
  it('names the week a date falls in, across year ends', () => {
    expect(isoWeekOf('2026-01-01')).toBe('2026-W01'); // a Thursday
    expect(isoWeekOf('2026-12-31')).toBe('2026-W53');
    expect(isoWeekOf('2027-01-01')).toBe('2026-W53'); // a Friday: still 2026's last week
    expect(isoWeekOf('2027-01-04')).toBe('2027-W01');
    expect(isoWeekOf('2024-12-30')).toBe('2025-W01'); // a Monday: already 2025's first week
    expect(isoWeekOf('2026-03-04T10:00:00Z')).toBe('2026-W10');
    expect(isoWeekOf('2026-03-08T23:59:59Z')).toBe('2026-W10'); // Sunday
    expect(isoWeekOf('2026-03-09T00:00:00Z')).toBe('2026-W11'); // Monday
  });

  it('knows 52- and 53-week years', () => {
    expect(weeksInIsoYear(2020)).toBe(53);
    expect(weeksInIsoYear(2025)).toBe(52);
    expect(weeksInIsoYear(2026)).toBe(53);
    expect(isIsoWeek('2026-W53')).toBe(true);
    expect(isIsoWeek('2025-W53')).toBe(false);
    expect(isIsoWeek('2026-W00')).toBe(false);
    expect(isIsoWeek('2026-5')).toBe(false);
  });

  it('ordinals are consecutive and round-trip over twenty years', () => {
    const start = weekOrdinal('2015-W01');
    for (let o = start; o < start + 1100; o += 1) {
      const w = weekFromOrdinal(o);
      expect(weekOrdinal(w)).toBe(o);
    }
    expect(weekOrdinal('2027-W01') - weekOrdinal('2026-W53')).toBe(1);
  });

  it('counts weeks since week 0', () => {
    expect(weekIndex('2026-W10', '2026-W10')).toBe(0);
    expect(weekIndex('2026-W22', '2026-W10')).toBe(12);
    expect(weekIndex('2025-W50', '2026-W10')).toBe(-12); // 2025 has 52 weeks
  });

  it('parses dates strictly', () => {
    expect(Number.isNaN(parseInstant('2026-02-30').getTime())).toBe(true);
    expect(Number.isNaN(parseInstant('yesterday').getTime())).toBe(true);
    expect(parseInstant('2026-02-28').toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(parseInstant('2026-02-28T12:00:00+02:00').toISOString()).toBe('2026-02-28T10:00:00.000Z');
    expect(() => weekOrdinal('2026-W54')).toThrow(RangeError);
    expect(() => isoWeekOf('not a date')).toThrow(RangeError);
  });
});
