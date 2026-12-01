import { describe, expect, it } from 'vitest';
import type { AppHeartbeat, HeartbeatRow } from './proposed-contract.js';
import { FOOTER, NO_OWNER_LINES, renderHeartbeat, rowLine, visibleBlocks } from './render.js';
import { seriesFromCsv } from './series.js';
import { fixtureText, loadFixtureInput } from './testing/fixtures.js';
import { weekHeartbeat } from './week.js';

const blocks = weekHeartbeat(loadFixtureInput(), {
  week: '2026-W50',
  asOf: new Date('2026-12-16T00:00:00Z'),
  size: 'startup',
  baseline: seriesFromCsv(fixtureText('baseline.csv')),
});

describe('renderHeartbeat', () => {
  it('renders the fixture week exactly as hand-checked in expected-week.txt', () => {
    const lines = renderHeartbeat(blocks, {
      readableApps: new Set(['web', 'api']),
      owner: { noOwner: true, reason: 'inactive', lastActivityAt: null },
    });
    expect(`${lines.join('\n')}\n`).toBe(fixtureText('expected-week.txt'));
  });

  it('shows only apps the reader can read on the forge', () => {
    const lines = renderHeartbeat(blocks, { readableApps: new Set(['web']) });
    expect(lines.some((l) => l.includes('api'))).toBe(false);
    expect(lines[0]).toBe('Heartbeat 2026-W50: web');
    expect(renderHeartbeat(blocks, { readableApps: new Set() })).toEqual([FOOTER]);
    expect(visibleBlocks(blocks, new Set(['api'])).map((b) => b.app)).toEqual(['api']);
  });

  it('always ends with the footer; the no-owner line only when the rule holds', () => {
    const plain = renderHeartbeat(blocks, { readableApps: new Set(['web']) });
    expect(plain.at(-1)).toBe(FOOTER);
    expect(plain.some((l) => l.startsWith('No owner'))).toBe(false);
    const nobody = renderHeartbeat(blocks, {
      readableApps: new Set(['web']),
      owner: { noOwner: true, reason: 'nobody-named', lastActivityAt: null },
    });
    expect(nobody.at(-2)).toBe(NO_OWNER_LINES['nobody-named']);
    const fine = renderHeartbeat(blocks, {
      readableApps: new Set(['web']),
      owner: { noOwner: false, reason: null, lastActivityAt: new Date() },
    });
    expect(fine).toEqual(plain);
  });

  it('drops a block whose app name is not a well-formed name, and masks every line', () => {
    const web = blocks.find((b) => b.app === 'web') as AppHeartbeat;
    const hostile: AppHeartbeat[] = [
      { ...web, app: 'evil‮noisserpmi' },
      { ...web, app: 'ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }, // a well-formed name that looks like a token
    ];
    const lines = renderHeartbeat(hostile, {
      readableApps: new Set(hostile.map((b) => b.app)),
    });
    expect(lines.join('\n')).not.toContain('‮');
    expect(lines.join('\n')).not.toContain('ghp_aaaa');
    expect(lines.join('\n')).toContain('Heartbeat 2026-W50: [github-token]');
  });

  it('formats long durations in days and short ones in hours', () => {
    const base: HeartbeatRow = {
      n: 2,
      label: 'Lead time, median',
      state: 'value',
      unit: 'hours',
      value: 47.94,
      count: 12,
      totals: null,
      window: 'week',
      before: null,
      notes: [],
    };
    expect(rowLine(base)).toBe('2. Lead time, median: 47.9 h (12 items)');
    expect(rowLine({ ...base, value: 72 })).toBe('2. Lead time, median: 3.0 d (12 items)');
  });
});
