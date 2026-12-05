// AU-16 (plan-autonomy §3 "Autopilot", §4.7): the CLI's side. `factory explain --would-accept`
// takes an optional `:<kind>:<risk>` and reads a rule's `kinds` and `maxRisk` back from the rows;
// `factory status` shows the classification and a one-tap merge approval in fixed words.
import type { ExplainRow } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { parseWouldAccept, rulesFromRows, wouldAcceptLine } from './commands/explain.js';
import { riskLines } from './commands/status.js';

const F = { file: '.factory/policies/local.yaml', line: 3 };
const ROWS: ExplainRow[] = [
  { path: 'lane.triggers', value: ['request'], origin: F },
  { path: 'policy.apps.my-app.triggers', value: ['request'], origin: F },
  { path: 'policy.autoAccept[0].app', value: 'my-app', origin: F },
  { path: 'policy.autoAccept[0].routes', value: ['direct', 'brief', 'spec'], origin: F },
  { path: 'policy.autoAccept[0].requesters', value: ['owner'], origin: F },
  { path: 'policy.autoAccept[0].expires', value: '9999-12-31', origin: F },
  { path: 'policy.autoAccept[0].kinds', value: ['maintenance', 'bugfix'], origin: F },
  { path: 'policy.autoAccept[0].maxRisk', value: 'low', origin: F },
];
const NOW = new Date('2026-12-05T12:00:00Z');

describe('AU-16 factory explain --would-accept with kind and risk', () => {
  it('parses an optional :<kind>:<risk> tail; without it, as AU-1', () => {
    expect(parseWouldAccept('my-app:direct:owner')).toEqual({ app: 'my-app', route: 'direct', requester: 'owner' });
    expect(parseWouldAccept('my-app:direct:owner:bugfix:low')).toEqual({
      app: 'my-app',
      route: 'direct',
      requester: 'owner',
      kind: 'bugfix',
      risk: 'low',
    });
    expect(parseWouldAccept('my-app:direct:level:build:feature:high')).toMatchObject({
      requester: 'level:build',
      kind: 'feature',
      risk: 'high',
    });
    for (const bad of ['my-app:direct:owner:chore:low', 'my-app:direct:owner:bugfix:none']) {
      expect(() => parseWouldAccept(bad), bad).toThrow();
    }
  });

  it('reads a rule’s filters back from the rows', () => {
    expect(rulesFromRows(ROWS)[0]?.rule).toMatchObject({ kinds: ['maintenance', 'bugfix'], maxRisk: 'low' });
  });

  it('a filtered rule accepts only a classified brief within it', () => {
    const at = (w: string) => wouldAcceptLine(ROWS, parseWouldAccept(w), NOW);
    expect(at('my-app:direct:owner:bugfix:low')).toMatchObject({ ok: true });
    expect(at('my-app:direct:owner:bugfix:low').text).toContain('(bugfix, risk low)');
    expect(at('my-app:direct:owner:bugfix:high').text).toMatch(/\(no-matching-rule\)$/);
    expect(at('my-app:direct:owner:feature:low').text).toMatch(/\(no-matching-rule\)$/);
    expect(at('my-app:direct:owner').text).toMatch(/\(no-matching-rule\)$/);
  });
});

describe('AU-16 factory status risk lines', () => {
  const ev = (event: string, data: Record<string, unknown>) =>
    ({ event, data }) as unknown as Parameters<typeof riskLines>[0][number];

  it('none when unclassified and not approved (X-1)', () => {
    expect(riskLines([])).toEqual([]);
    expect(riskLines([ev('brief.accepted', {})])).toEqual([]);
  });

  it('the latest classification, with why it was raised', () => {
    expect(
      riskLines([
        ev('brief.classified', { kind: 'bugfix', modelRisk: 'low', floor: 'low', risk: 'low', classes: [] }),
        ev('brief.classified', { kind: 'bugfix', modelRisk: 'low', floor: 'high', risk: 'high', classes: ['auth'] }),
      ]),
    ).toEqual(['risk: bugfix, high (triage said low; sensitive: auth)']);
  });

  it('a merge approval names where and which head; malformed rows show nothing', () => {
    expect(riskLines([ev('merge.approval', { source: 'issue', headSha: 'a'.repeat(40) })])).toEqual([
      `merge approved: /approve on the issue for head ${'a'.repeat(12)}`,
    ]);
    expect(riskLines([ev('merge.approval', { source: 'chat', headSha: 'a'.repeat(40) })])).toEqual([]);
    expect(riskLines([ev('brief.classified', { kind: 'chore', risk: 'low' })])).toEqual([]);
  });
});
