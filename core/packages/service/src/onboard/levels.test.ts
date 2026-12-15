// inv-77, first clause (plan-v0.8 §7): an app starts only the triggers a person merged. Level
// fixtures 1 to 4: the fixed checks give the level, the level gives the proposed triggers, and at
// run time only the merged list counts. A red baseline still onboards (at level 1).
import { EVENT_KINDS, LEVEL_CHECKS, LEVEL_TRIGGERS, ONBOARD_LEVELS_V08, type Repo } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { untestedKept } from './control.js';
import {
  appTriggers,
  assessLevel,
  type LevelInput,
  proposedTriggers,
  type RepoFacts,
  triggerAllowed,
  triggersKept,
} from './levels.js';
import { appliedConfig } from './testing/fixtures.js';

const READY: RepoFacts = {
  ciOnEveryPr: true,
  codeowners: true,
  ciCredentialCheck: true,
  requiredContractCheck: true,
};

/** The four level fixtures: what each level's app looks like to the checks. */
const LEVEL_FIXTURES: Readonly<Record<1 | 2 | 3 | 4, LevelInput>> = {
  // Level 1: listed; the build is red as found (a red baseline still onboards).
  1: {
    sandbox: { reportLevel: 1, build: false, failing: 3, smoke: null },
    secrets: { treeClean: true, history: 'clean' },
    repo: { ...READY, ciOnEveryPr: false, codeowners: false, requiredContractCheck: null },
    denyCount: 0,
  },
  // Level 2: builds and tests in the sandbox, but a test fails in every run and no CODEOWNERS.
  2: {
    sandbox: { reportLevel: 2, build: true, failing: 1, smoke: 'none' },
    secrets: { treeClean: true, history: 'acknowledged' },
    repo: { ...READY, codeowners: false, requiredContractCheck: false },
    denyCount: 0,
  },
  // Level 3: verifiable; no contract or end-to-end check is required yet.
  3: {
    sandbox: { reportLevel: 2, build: true, failing: 0, smoke: 'passed' },
    secrets: { treeClean: true, history: 'clean' },
    repo: { ...READY, requiredContractCheck: false },
    denyCount: 1,
  },
  // Level 4: trusted.
  4: {
    sandbox: { reportLevel: 2, build: true, failing: 0, smoke: 'passed' },
    secrets: { treeClean: true, history: 'clean' },
    repo: READY,
    denyCount: 0,
  },
};

const SHOP: Repo = { owner: 'owner', name: 'shop' };

/** An applied config whose Policy holds what a person merged for `shop` at `level`. */
function mergedAt(level: 1 | 2 | 3 | 4) {
  const c = appliedConfig({ owner: 'owner', name: 'control' }, { shop: SHOP });
  c.policy.apps.shop = { triggers: [...LEVEL_TRIGGERS[level]] };
  return c;
}

describe('assessLevel (onboarding §4)', () => {
  it.each(ONBOARD_LEVELS_V08)('level fixture %i assesses to that level', (level) => {
    const a = assessLevel(LEVEL_FIXTURES[level]);
    expect(a.ok && a.level).toBe(level);
  });

  it('a red baseline still onboards: level 1 with its checks listed, never refused', () => {
    const a = assessLevel(LEVEL_FIXTURES[1]);
    expect(a).toMatchObject({ ok: true, level: 1 });
    expect(a.ok && a.failed).toEqual(expect.arrayContaining(['sandbox', 'no-failing-tests', 'smoke-boot']));
  });

  it('a secret in the tree, or unacknowledged history, leaves no level', () => {
    expect(assessLevel({ ...LEVEL_FIXTURES[4], secrets: { treeClean: false, history: 'clean' } })).toEqual({
      ok: false,
      failed: ['secret-scan'],
    });
    expect(assessLevel({ ...LEVEL_FIXTURES[4], secrets: { treeClean: true, history: 'unacknowledged' } }).ok).toBe(
      false,
    );
    expect(assessLevel({ ...LEVEL_FIXTURES[4], secrets: { treeClean: true, history: 'acknowledged' } })).toMatchObject({
      ok: true,
      level: 4,
    });
  });

  it('the service’s facts never raise a sandbox level 1, and unknown facts fail closed', () => {
    const fooled = { ...LEVEL_FIXTURES[4], sandbox: { ...LEVEL_FIXTURES[4].sandbox, reportLevel: 1 as const } };
    expect(assessLevel(fooled)).toMatchObject({ ok: true, level: 1 });
    // An agent claiming level 2 with a red build: still level 1.
    const claim = { ...LEVEL_FIXTURES[4], sandbox: { ...LEVEL_FIXTURES[4].sandbox, build: false } };
    expect(assessLevel(claim)).toMatchObject({ ok: true, level: 1 });
    for (const k of Object.keys(READY) as (keyof RepoFacts)[]) {
      const a = assessLevel({ ...LEVEL_FIXTURES[4], repo: { ...READY, [k]: null } });
      expect(a.ok && a.level, k).toBe(k === 'requiredContractCheck' ? 3 : 2);
    }
    // No smoke result (a v0.3 report): level 2 at most.
    const noSmoke = { ...LEVEL_FIXTURES[4], sandbox: { ...LEVEL_FIXTURES[4].sandbox, smoke: null } };
    expect(assessLevel(noSmoke)).toMatchObject({ ok: true, level: 2, failed: ['smoke-boot'] });
  });

  it('onboarding §3: with denied paths and a failed build the app stays at level 1', () => {
    const a = assessLevel({ ...LEVEL_FIXTURES[1], denyCount: 2 });
    expect(a.ok && a.failed).toContain('deny-build');
    expect(a.ok && a.level).toBe(1);
  });

  it('lists failed checks in the fixed order', () => {
    const a = assessLevel(LEVEL_FIXTURES[1]);
    const failed = a.ok ? a.failed : [];
    expect(failed).toEqual(LEVEL_CHECKS.filter((c) => failed.includes(c)));
  });
});

describe('triggers (inv-77)', () => {
  it('proposes request from level 1 and the three event kinds from level 3; never backlog, schedule or alert', () => {
    // Level 1 takes requests too: an app on any stack (docs only, no test command found) is not
    // stuck; the owner still accepts each brief and approves each pull request.
    expect(proposedTriggers(1)).toEqual(['request']);
    expect(proposedTriggers(2)).toEqual(['request']);
    expect(proposedTriggers(3)).toEqual(['request', ...EVENT_KINDS]);
    expect(proposedTriggers(4)).toEqual(proposedTriggers(3));
    for (const l of ONBOARD_LEVELS_V08) {
      for (const refused of ['backlog', 'schedule', 'alert']) expect(proposedTriggers(l)).not.toContain(refused);
    }
  });

  const TRIGGERS = ['session', 'request', ...EVENT_KINDS, 'backlog', 'schedule', 'alert', 'retry'] as const;
  it.each(ONBOARD_LEVELS_V08)('at merged level %i an app starts exactly the merged triggers and session', (level) => {
    const config = mergedAt(level);
    for (const t of TRIGGERS) {
      const want = t === 'session' || (LEVEL_TRIGGERS[level] as readonly string[]).includes(t);
      expect(triggerAllowed(config, 'shop', t), `${t} at level ${level}`).toBe(want);
    }
  });

  it('a ci-failure event starts nothing at level 2 (scenario bu)', () => {
    expect(triggerAllowed(mergedAt(2), 'shop', 'ci-failure')).toBe(false);
  });

  it('a level-1 app takes requests and no event; an app merged before with [] still takes none', () => {
    expect(triggerAllowed(mergedAt(1), 'shop', 'request')).toBe(true);
    for (const t of EVENT_KINDS) expect(triggerAllowed(mergedAt(1), 'shop', t)).toBe(false);
    const legacy = mergedAt(1);
    legacy.policy.apps.shop = { triggers: [] };
    expect(triggerAllowed(legacy, 'shop', 'request')).toBe(false);
    expect(triggerAllowed(legacy, 'shop', 'session')).toBe(true);
  });

  it('a Policy that lists a refused trigger still starts nothing on it; an unlisted app starts only session', () => {
    const config = mergedAt(3);
    config.policy.apps.shop = { triggers: ['request', 'alert', 'backlog'] };
    expect(triggerAllowed(config, 'shop', 'alert')).toBe(false);
    expect(triggerAllowed(config, 'shop', 'backlog')).toBe(false);
    expect(triggerAllowed(config, 'shop', 'request')).toBe(true);
    expect(triggerAllowed(config, 'web', 'request')).toBe(false);
    expect(triggerAllowed(config, 'web', 'session')).toBe(true);
    expect(appTriggers(config, 'web')).toBeNull();
  });

  it('the per-app copy in `apps` wins over policy.apps (EffectiveConfig doc)', () => {
    const config = mergedAt(3);
    config.apps.shop = { repo: SHOP, triggers: [] };
    expect(triggerAllowed(config, 'shop', 'request')).toBe(false);
  });
});

describe('triggersKept', () => {
  const BASE = 'apiVersion: x\nkind: Policy\nspec:\n  apps:\n    core: { triggers: [request] }\n';
  const add = (triggers: string) => `${BASE}    shop: { triggers: ${triggers} }\n`;

  it('accepts exactly the level’s triggers, in any order', () => {
    expect(triggersKept(BASE, add('[request]'), 'shop', 1)).toBe(true);
    expect(triggersKept(BASE, add('[request]'), 'shop', 2)).toBe(true);
    expect(triggersKept(BASE, add('[security-update, request, ci-failure, dependency-update]'), 'shop', 3)).toBe(true);
  });

  it('refuses more or fewer triggers, duplicates, another app changed, or a listed app', () => {
    expect(triggersKept(BASE, add('[]'), 'shop', 1)).toBe(false);
    expect(triggersKept(BASE, add('[request, ci-failure]'), 'shop', 1)).toBe(false);
    expect(triggersKept(BASE, add('[request, alert]'), 'shop', 2)).toBe(false);
    expect(triggersKept(BASE, add('[request, request]'), 'shop', 2)).toBe(false);
    expect(triggersKept(BASE, add('[request]'), 'shop', 3)).toBe(false);
    expect(
      triggersKept(
        BASE,
        add('[request]').replace('core: { triggers: [request] }', 'core: { triggers: [request, ci-failure] }'),
        'shop',
        2,
      ),
    ).toBe(false);
    expect(triggersKept(add('[request]'), add('[request]'), 'shop', 2)).toBe(false);
    expect(triggersKept(BASE, 'spec: [', 'shop', 2)).toBe(false);
    expect(triggersKept(BASE, `${BASE}    shop: {}\n`, 'shop', 1)).toBe(false);
  });
});

describe('untestedKept', () => {
  const doc = (entry: string) => `apiVersion: x\nkind: Policy\nspec:\n  apps:\n    shop: ${entry}\n`;

  it('level 1 must mark the app untested; any other level must not', () => {
    expect(untestedKept(doc('{ triggers: [request], untested: true }'), 'shop', true)).toBe(true);
    expect(untestedKept(doc('{ triggers: [request] }'), 'shop', true)).toBe(false);
    expect(untestedKept(doc('{ triggers: [request] }'), 'shop', false)).toBe(true);
    expect(untestedKept(doc('{ triggers: [request], untested: true }'), 'shop', false)).toBe(false);
    expect(untestedKept('spec: [', 'shop', true)).toBe(false);
  });
});
