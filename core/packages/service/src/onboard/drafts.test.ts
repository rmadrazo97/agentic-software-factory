// Step 5's service-written drafts (onboarding §1, §7; delivery "Record"): fixed text, numbers,
// safe paths and masked commands as code spans; never a person; files present are not rewritten.
import { describe, expect, it } from 'vitest';
import { code, conventionsSection, draftFiles, EXIT_CHECKS, handoverMd, verifySkillMd } from './drafts.js';
import { assessLevel } from './levels.js';
import { CONVENTIONS_SKILL_PATH, HANDOVER_PATH, verifySkillPath } from './proposed-contract.js';
import { hasHiddenText } from './report.js';
import { report } from './testing/fixtures.js';

const assessment = (() => {
  const a = assessLevel({
    sandbox: { reportLevel: 2, build: true, failing: 0, smoke: null },
    secrets: { treeClean: true, history: 'clean' },
    repo: { ciOnEveryPr: true, codeowners: true, ciCredentialCheck: true, requiredContractCheck: false },
    denyCount: 0,
  });
  if (!a.ok) throw new Error('fixture');
  return a;
})();

describe('drafts', () => {
  it('code spans hold any backticks', () => {
    expect(code('npm test')).toBe('`npm test`');
    expect(code('echo `x`')).toBe('`` echo `x` ``');
    expect(code('a ``b`` c')).toBe('```a ``b`` c```');
    expect(code('`edge')).toBe('`` `edge ``');
  });

  it('HANDOVER.md lists delivery’s four exit checks, all open, per app where they are per app', () => {
    const md = handoverMd({ app: 'shop', key: 'ASF-7' });
    expect(EXIT_CHECKS).toHaveLength(4);
    for (const [check] of EXIT_CHECKS) expect(md).toContain(`| ${check} |`);
    expect(md).toContain('| Client-led change | `shop` | open |');
    expect(md).toContain('| Two owners | all apps | open |');
    expect(hasHiddenText(md)).toBe(false);
  });

  it('verify-<app> renders masked commands as code and says when there are none', () => {
    const md = verifySkillMd({
      app: 'shop',
      report: report({ commands: [{ kind: 'test', command: 'make `t`' }] }),
      level: 2,
    });
    expect(md).toContain('name: verify-shop');
    expect(md).toContain('- test: `` make `t` ``');
    const none = verifySkillMd({
      app: 'shop',
      report: report({ commands: [{ kind: 'run', command: 'node .' }] }),
      level: 1,
    });
    expect(none).toContain('No build, test, lint or format command was found');
  });

  it('conventions say so when history was not analysed', () => {
    expect(conventionsSection({ app: 'shop', history: null }).join('\n')).toContain('History was not analysed');
  });

  it('draftFiles adds only what the control repo lacks; no conventions skill without history', () => {
    const all = draftFiles({
      app: 'shop',
      key: 'ASF-7',
      report: report(),
      assessment,
      facts: { app: 'shop', history: null },
      present: new Set(),
    });
    expect(Object.keys(all).sort()).toEqual([HANDOVER_PATH, verifySkillPath('shop')].sort());
    const some = draftFiles({
      app: 'shop',
      key: 'ASF-7',
      report: report(),
      assessment,
      facts: { app: 'shop', history: null },
      present: new Set([HANDOVER_PATH, verifySkillPath('shop'), CONVENTIONS_SKILL_PATH]),
    });
    expect(some).toEqual({});
  });
});
