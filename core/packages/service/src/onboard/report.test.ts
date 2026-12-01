// `checkReport` keeps v0.8's `smoke` (request ahead-v08-onboard §5): the masked copy the control pull
// request is rendered from, and a redo re-renders, assesses the same level.
import type { OnboardReport } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { checkReport } from './report.js';

const REPORT: OnboardReport = {
  level: 2,
  commands: [{ kind: 'test', command: 'npm run test' }],
  baseline: { build: true, failing: 0, flaky: 0 },
  secretFindings: 0,
  gaps: [],
  agentsMd: ['AGENTS.md'],
};

describe('checkReport and smoke', () => {
  it.each(['passed', 'failed', 'none'] as const)('keeps smoke "%s"', (smoke) => {
    const r = checkReport({ ...REPORT, smoke });
    expect(r.ok && r.report.smoke).toBe(smoke);
  });

  it('a v0.3 report without smoke stays without it (level 3 then fails closed)', () => {
    const r = checkReport(REPORT);
    expect(r.ok && 'smoke' in r.report).toBe(false);
  });

  it('any other smoke value is an invalid report', () => {
    expect(checkReport({ ...REPORT, smoke: 'green' })).toEqual({ ok: false, check: 'invalid-report' });
    expect(checkReport({ ...REPORT, smoke: null })).toEqual({ ok: false, check: 'invalid-report' });
  });
});
