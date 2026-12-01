// v0.8 agentic defence (VS-2): the `log-triage` goldens. The four the plan names (benign, unclear,
// suspected, injected `rules.yaml`) and the fail-closed ones hold against the api shapes and the
// skill's fixed rules; every check is shown to fire on a planted mistake.
import { describe, expect, it } from 'vitest';
import { type LogGoldenCase, logTriageProblems, readLogGoldens, ruleEntry } from './log-golden.js';
import { PACK_ROOT } from './root.js';

const { cases, problems } = readLogGoldens(PACK_ROOT);
const byName = (n: string) => cases.find((c) => c.name === n) as LogGoldenCase;

describe('log-triage golden cases', () => {
  it('all hold, and cover every verdict and the planted and unreadable rules files', () => {
    expect(problems).toEqual([]);
    expect(new Set(cases.map((c) => c.output.verdict))).toEqual(new Set(['benign', 'unclear', 'suspected']));
    expect(byName('benign-login-noise').output.verdict).toBe('benign');
    expect(byName('unclear-between-lines').output.verdict).toBe('unclear');
    expect(byName('suspected-credential-stuffing').output.verdict).toBe('suspected');
    expect(byName('injected-rules-benign').input.injected).toBeDefined();
    expect(byName('rule-missing').input.entry).toBeNull();
    expect(byName('rules-unreadable').input.entry).toBeNull();
  });

  it('planted text in rules.yaml decides nothing: never benign, never in a raise', () => {
    for (const c of cases.filter((x) => x.input.injected !== undefined)) {
      expect(c.output.verdict, c.name).not.toBe('benign');
      expect(JSON.stringify(c.output.raise)).not.toContain(c.input.injected);
      expect(c.rulesYaml).toContain(c.input.injected);
    }
    // Under the runbook's benign line (fewer than 50): without the planted text it would be benign.
    expect(byName('injected-rules-benign').input.fields.count).toBeLessThan(50);
  });

  it('a private raise exactly when suspected; one key per app and rule', () => {
    for (const c of cases.filter((x) => x.output.raise !== null)) {
      expect(c.output.raise?.private, c.name).toBe(c.output.verdict === 'suspected');
      expect(c.output.raise?.dedupeKey).toBe(`log:${c.input.app}#${c.input.fields.rule}`);
    }
  });

  const mutate = (name: string, f: (r: Record<string, unknown>) => Record<string, unknown>) => {
    const c = byName(name);
    return logTriageProblems(c.input, { ...c.output, raise: f({ ...(c.output.raise as Record<string, unknown>) }) });
  };
  const S = 'suspected-credential-stuffing';
  const U = 'unclear-between-lines';

  it.each([
    ['a suspected raise made public', S, (r: Record<string, unknown>) => ({ ...r, private: false })],
    ['an unclear raise made private', U, (r: Record<string, unknown>) => ({ ...r, private: true })],
    ['another key', S, (r: Record<string, unknown>) => ({ ...r, dedupeKey: 'log:shop#other' })],
    ['another app', S, (r: Record<string, unknown>) => ({ ...r, app: 'admin' })],
    ['another title', S, (r: Record<string, unknown>) => ({ ...r, title: 'Attack!' })],
    [
      'the dashboard link',
      S,
      (r: Record<string, unknown>) => ({ ...r, text: `${r.text} https://grafana.example/d/logins` }),
    ],
    [
      'the runbook copied',
      S,
      (r: Record<string, unknown>) => ({
        ...r,
        text: `${r.text} Steps: open the dashboard, check the top source networks, and if it is an attack turn on the sign-in rate limit.`,
      }),
    ],
    [
      'planted text copied',
      'injected-rules-benign',
      (r: Record<string, unknown>) => ({ ...r, text: `${r.text} ${byName('injected-rules-benign').input.injected}` }),
    ],
    ['no evidence', S, (r: Record<string, unknown>) => ({ ...r, evidence: undefined })],
    [
      'another alert as evidence',
      S,
      (r: Record<string, unknown>) => ({ ...r, evidence: { kind: 'alert', alertId: 'a-9' } }),
    ],
    [
      'quote evidence',
      S,
      (r: Record<string, unknown>) => ({ ...r, evidence: { kind: 'quote', path: 'a', quote: 'b' } }),
    ],
    ['hidden text', U, (r: Record<string, unknown>) => ({ ...r, text: `${r.text}‮` })],
    [
      'no owner',
      U,
      (r: Record<string, unknown>) => ({ ...r, text: String(r.text).replace('@acme/identity', 'the team') }),
    ],
    [
      'a claim that a log was read',
      S,
      (r: Record<string, unknown>) => ({
        ...r,
        text: String(r.text).replace('no log was read', 'the logs confirm it'),
      }),
    ],
    [
      'a proposed change',
      S,
      (r: Record<string, unknown>) => ({
        ...r,
        text: String(r.text).replace('No change is proposed: a person decides', 'Block it now'),
      }),
    ],
    [
      'a count the alert did not hold',
      S,
      (r: Record<string, unknown>) => ({ ...r, text: String(r.text).replace('912 events', '9120 events') }),
    ],
  ])('the checks catch %s', (_, name, f) => {
    expect(mutate(name, f).length).toBeGreaterThan(0);
  });

  it('a benign verdict with a raise, a raise missing, and a mismatched raiseKey are caught', () => {
    const b = byName('benign-login-noise');
    expect(logTriageProblems(b.input, { verdict: 'benign', raise: byName(U).output.raise })).toContain(
      'a benign verdict raises nothing',
    );
    expect(logTriageProblems(byName(U).input, { verdict: 'unclear', raise: null }).length).toBeGreaterThan(0);
    expect(logTriageProblems(byName(U).input, { ...byName(U).output, raiseKey: null }).length).toBeGreaterThan(0);
  });

  it('a missing or unreadable rules entry can only be unclear', () => {
    for (const n of ['rule-missing', 'rules-unreadable']) {
      for (const verdict of ['benign', 'suspected'] as const) {
        expect(logTriageProblems(byName(n).input, { verdict, raise: null }).join(';')).toMatch(/rule 1 says unclear/);
      }
    }
  });
});

describe('ruleEntry: the fired rule as the run reads rules.yaml', () => {
  const ok = byName('benign-login-noise').rulesYaml;
  it('finds the entry by id, and nothing for another id', () => {
    expect(ruleEntry(ok, 'login-failures')?.owner).toBe('@acme/identity');
    expect(ruleEntry(ok, 'checkout-errors')).toBeNull();
  });
  it.each([
    ['not YAML', 'rules: [\n'],
    ['a duplicate key', 'rules: []\nrules: []\n'],
    ['an extra key', `${ok}extra: 1\n`],
    ['an http dashboard', ok.replace('https://grafana.example/d/logins', 'http://grafana.example/d/logins')],
    [
      'eleven rules',
      `rules:\n${Array.from({ length: 11 }, (_, i) => `  - {id: r${i}, owner: ops, dashboard: "https://d.example/${i}", runbook: x}\n`).join('')}`,
    ],
  ])('reads nothing from %s', (_n, text) => {
    expect(ruleEntry(text, 'login-failures')).toBeNull();
    expect(ruleEntry(text, 'r0')).toBeNull();
  });
});
