// AU-1 (plan-autonomy §4.2, §4.7): the CLI's side of standing accept rules. `factory explain
// --would-accept` names the rule from the rows (the same decision the service makes); `status`
// says when the service accepted for the owner; an agent session marks its calls.
import type { ExplainRow } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { parseWouldAccept, rulesFromRows, wouldAcceptLine } from './commands/explain.js';
import { acceptedLine } from './commands/status.js';
import { agentSession } from './connect.js';

const F = { file: '.factory/policies/local.yaml', line: 4 };
const ROWS: ExplainRow[] = [
  { path: 'lane.triggers', value: ['request'], origin: F },
  { path: 'policy.apps.my-app.triggers', value: ['request'], origin: F },
  { path: 'policy.apps.quiet.triggers', value: [], origin: F },
  { path: 'policy.autoAccept[0].app', value: 'my-app', origin: { ...F, line: 6 } },
  { path: 'policy.autoAccept[0].routes', value: ['direct'], origin: F },
  { path: 'policy.autoAccept[0].requesters', value: ['owner'], origin: F },
  { path: 'policy.autoAccept[0].expires', value: '2027-01-01', origin: F },
  { path: 'policy.autoAccept[1].app', value: 'quiet', origin: { ...F, line: 10 } },
  { path: 'policy.autoAccept[1].routes', value: ['direct'], origin: F },
  { path: 'policy.autoAccept[1].requesters', value: ['owner'], origin: F },
  { path: 'policy.autoAccept[1].expires', value: '2027-01-01', origin: F },
];
const NOW = new Date('2026-12-05T12:00:00Z');

describe('AU-1 factory explain --would-accept', () => {
  it('parses <app>:<route>:<requester> and refuses anything else', () => {
    expect(parseWouldAccept('my-app:direct:owner')).toEqual({ app: 'my-app', route: 'direct', requester: 'owner' });
    expect(parseWouldAccept('my-app:spec:owner-agent').requester).toBe('owner-agent');
    expect(parseWouldAccept('my-app:direct:level:build').requester).toBe('level:build');
    expect(parseWouldAccept('my-app:direct:level:propose').requester).toBe('level:propose');
    for (const bad of ['my-app:direct', 'my-app:fast:owner', 'my-app:direct:boss', 'My App:direct:owner']) {
      expect(() => parseWouldAccept(bad)).toThrow();
    }
  });

  it('reads the rules back from the rows, in order', () => {
    expect(rulesFromRows(ROWS).map((r) => r.rule)).toEqual([
      { app: 'my-app', routes: ['direct'], requesters: ['owner'], expires: '2027-01-01' },
      { app: 'quiet', routes: ['direct'], requesters: ['owner'], expires: '2027-01-01' },
    ]);
    expect(rulesFromRows([])).toEqual([]);
  });

  it('names the rule and its line when one accepts', () => {
    const v = wouldAcceptLine(ROWS, { app: 'my-app', route: 'direct', requester: 'owner' }, NOW);
    expect(v).toEqual({
      ok: true,
      text: 'would accept: policy.autoAccept[0] accepts a my-app direct brief from owner (.factory/policies/local.yaml:6, expires 2027-01-01)',
    });
  });

  it('says why not: out of scope, a non-owner, an app below level 2, a Program, expired, no rules', () => {
    const no = (w: Parameters<typeof wouldAcceptLine>[1], rows = ROWS, now = NOW) => wouldAcceptLine(rows, w, now).text;
    expect(no({ app: 'my-app', route: 'spec', requester: 'owner' })).toMatch(/\(no-matching-rule\)$/);
    expect(no({ app: 'my-app', route: 'direct', requester: 'other' })).toMatch(/\(non-owner\)$/);
    expect(no({ app: 'quiet', route: 'direct', requester: 'owner' })).toMatch(/\(app-level\)$/);
    // A level-1 app takes requests, but its Policy marks it `untested`: no rule accepts it.
    const untested = [...ROWS, { path: 'policy.apps.my-app.untested', value: true, origin: F }];
    expect(no({ app: 'my-app', route: 'direct', requester: 'owner' }, untested)).toMatch(/\(app-level\)$/);
    expect(no({ app: 'my-app', route: 'program', requester: 'owner' })).toMatch(/\(program\)$/);
    expect(no({ app: 'my-app', route: 'direct', requester: 'level:propose' })).toMatch(/\(propose-level\)$/);
    expect(no({ app: 'my-app', route: 'direct', requester: 'level:build' })).toMatch(/\(no-matching-rule\)$/);
    expect(no({ app: 'my-app', route: 'direct', requester: 'owner' }, ROWS, new Date('2027-01-01T00:00:00Z'))).toMatch(
      /\(no-matching-rule\)$/,
    );
    expect(no({ app: 'my-app', route: 'direct', requester: 'owner' }, ROWS.slice(0, 3))).toMatch(/\(no-rules\)$/);
  });
});

describe('AU-1 status and the agent marker', () => {
  const ev = (data: Record<string, unknown>) =>
    [{ event: 'brief.accepted', data, at: NOW.toISOString() }] as unknown as Parameters<typeof acceptedLine>[0];

  it('status says when a rule or the tracker accepted, and nothing for a person’s accept', () => {
    expect(acceptedLine(ev({ via: 'rule', rule: { index: 0, commit: 'a'.repeat(40) } }))).toBe(
      `accepted: accepted by standing rule 0 (policy.autoAccept[0]) at control commit ${'a'.repeat(12)}`,
    );
    expect(acceptedLine(ev({ via: 'tracker' }))).toBe(
      'accepted: accepted on the tracker by a forge-verified person allowed to accept',
    );
    expect(acceptedLine(ev({}))).toBeUndefined();
    expect(acceptedLine(ev({ via: 'page' }))).toBeUndefined();
  });

  it('an agent session is CLAUDECODE or CLAUDE_CODE_ENTRYPOINT set and not empty', () => {
    expect(agentSession({ env: {} })).toBe(false);
    expect(agentSession({ env: { CLAUDECODE: '1' } })).toBe(true);
    expect(agentSession({ env: { CLAUDE_CODE_ENTRYPOINT: 'cli' } })).toBe(true);
    expect(agentSession({ env: { CLAUDECODE: '' } })).toBe(false);
  });
});
