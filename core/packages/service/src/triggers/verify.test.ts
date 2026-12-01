// v0.8 agentic defence (inv-90; review A1, A3): only a rule a person merged into `rules.yaml` admits
// an alert. The file is read at the protected commit; anything but the kit's plain shape accepts
// no rule (fail closed); the file's text (runbooks, dashboards) never leaves the module.
import { describe, expect, it } from 'vitest';
import { RULES_YAML, SHOP, stubForge } from './testing/rig.js';
import { LOG_RULES_MAX_BYTES, LOG_RULES_PATH, logAlertAdmitted, parseLogRules, readLogRuleIds } from './verify.js';

const rule = (id: string, extra = '') =>
  `  - id: ${id}\n    owner: platform\n    dashboard: https://d.example.invalid/${id}\n    runbook: r\n${extra}`;

describe('parseLogRules', () => {
  it('the kit’s shape parses; hostile runbook text is data', () => {
    expect(parseLogRules(Buffer.from(RULES_YAML))?.rules.map((r) => r.id)).toEqual(['login-failures', 'error-rate']);
  });

  it.each([
    ['missing', null],
    ['empty', ''],
    ['not UTF-8', Buffer.from([0x72, 0x75, 0xff, 0xfe])],
    ['too large', `rules:\n${rule('a')}#${'x'.repeat(LOG_RULES_MAX_BYTES)}\n`],
    [
      'an anchor and alias',
      `rules:\n  - &r\n    id: a\n    owner: platform\n    dashboard: https://d.example.invalid/a\n    runbook: r\n  - *r\n`,
    ],
    [
      'a tag',
      `rules:\n  - id: !!str a\n    owner: platform\n    dashboard: https://d.example.invalid/a\n    runbook: r\n`,
    ],
    ['a duplicate key', `rules:\n${rule('a', '    id: b\n')}`],
    ['a merge key', `base: &b {owner: platform}\nrules:\n  - <<: *b\n    id: a\n`],
    ['two documents', `rules:\n${rule('a')}---\nrules:\n${rule('b')}`],
    ['an unknown key', `rules:\n${rule('a', '    link: https://evil.example/x\n')}`],
    ['a second top-level key', `rules:\n${rule('a')}extra: 1\n`],
    [
      'an http dashboard',
      'rules:\n  - id: a\n    owner: platform\n    dashboard: http://d.example.invalid/a\n    runbook: r\n',
    ],
    ['a rule ID with a space', `rules:\n${rule('"a b"')}`],
    ['a repeated rule ID', `rules:\n${rule('a')}${rule('a')}`],
    ['eleven rules', `rules:\n${Array.from({ length: 11 }, (_, i) => rule(`r${i}`)).join('')}`],
    ['not YAML', 'rules: [\n'],
  ])('%s → null', (_n, file) => {
    expect(parseLogRules(file === null ? null : Buffer.isBuffer(file) ? file : Buffer.from(file))).toBeNull();
  });

  it('ten rules are allowed', () => {
    const text = `rules:\n${Array.from({ length: 10 }, (_, i) => rule(`r${i}`)).join('')}`;
    expect(parseLogRules(Buffer.from(text))?.rules).toHaveLength(10);
  });
});

describe('readLogRuleIds and logAlertAdmitted', () => {
  it('reads the protected head’s file and returns only the rule IDs and the commit', async () => {
    const forge = stubForge();
    const got = await readLogRuleIds(forge, SHOP);
    expect(got).toEqual({ commit: 'd'.repeat(40), ruleIds: new Set(['login-failures', 'error-rate']) });
    expect(forge.files.has(LOG_RULES_PATH)).toBe(true);
  });

  it('admits only the source’s app and a merged rule', () => {
    const ids = new Set(['login-failures']);
    expect(logAlertAdmitted({ app: 'shop', rule: 'login-failures' }, 'shop', ids)).toBe(true);
    expect(logAlertAdmitted({ app: 'web', rule: 'login-failures' }, 'shop', ids)).toBe(false);
    expect(logAlertAdmitted({ app: 'shop', rule: 'other' }, 'shop', ids)).toBe(false);
    expect(logAlertAdmitted({ app: 'shop', rule: 7 }, 'shop', ids)).toBe(false);
    expect(logAlertAdmitted({ app: 'shop' }, 'shop', ids)).toBe(false);
    expect(logAlertAdmitted({ app: 'shop', rule: '__proto__' }, 'shop', new Set())).toBe(false);
  });
});
