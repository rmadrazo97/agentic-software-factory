// AU-8 (issue 14): an app's attached skills reach that app's spec, build, fix, verify and review
// steps (and no other app's, and no other step kind); a core skill comes from the locked pack, and
// one the pack lacks refuses the start. Absent: the kit text is unchanged, byte for byte.
import type { EffectiveAppSkill, EffectiveConfig } from '@asf/api';
import { corePack } from '@asf/pack-core';
import { describe, expect, it } from 'vitest';
import { APP_SKILLS_HEADING, skillsFor, withAppSkills } from './app-skills.js';

const LOCAL: EffectiveAppSkill = {
  ref: 'rust-errors',
  source: 'local',
  path: '.factory/skills/rust-errors/SKILL.md',
  body: '# Rust errors\n\nUse thiserror.\n',
};
const MIGRATE: EffectiveAppSkill = { ref: 'core:migrate', source: 'pack', alias: 'core', name: 'migrate' };
const VERIFY: EffectiveAppSkill = { ref: 'core:verify', source: 'pack', alias: 'core', name: 'verify' };

function config(skills: EffectiveAppSkill[] | undefined): Pick<EffectiveConfig, 'apps'> {
  const repo = { owner: 'acme', name: 'app' };
  return {
    apps: {
      getrusty: { repo, triggers: ['request'], ...(skills ? { skills } : {}) },
      other: { repo: { owner: 'acme', name: 'other' }, triggers: ['request'] },
    },
  };
}

describe('skillsFor', () => {
  it('absent: no skills for any step, and the kit text is unchanged', () => {
    for (const kind of ['spec', 'build', 'fix', 'verify', 'review']) {
      expect(skillsFor(config(undefined), 'getrusty', kind, corePack)).toEqual({ ok: true, skills: [] });
    }
    expect(withAppSkills('kit\n', 'getrusty', [])).toBe('kit\n');
  });

  it.each(['spec', 'build', 'fix', 'verify', 'review'])('a local skill reaches the app’s %s step', (kind) => {
    expect(skillsFor(config([LOCAL]), 'getrusty', kind, corePack)).toEqual({
      ok: true,
      skills: [{ ref: 'rust-errors', body: LOCAL.body }],
    });
  });

  it.each(['triage', 'onboard', 'scan', 'ask', 'context-review'])('no skill reaches a %s step', (kind) => {
    expect(skillsFor(config([LOCAL]), 'getrusty', kind, corePack)).toEqual({ ok: true, skills: [] });
  });

  it('another app’s run receives none', () => {
    expect(skillsFor(config([LOCAL]), 'other', 'build', corePack)).toEqual({ ok: true, skills: [] });
    expect(skillsFor(config([LOCAL]), 'no-such-app', 'build', corePack)).toEqual({ ok: true, skills: [] });
  });

  it('a core skill comes from the locked pack, in the order the app lists it', () => {
    const r = skillsFor(config([MIGRATE, LOCAL]), 'getrusty', 'build', corePack);
    expect(r.ok && r.skills.map((s) => s.ref)).toEqual(['core:migrate', 'rust-errors']);
    expect(r.ok && r.skills[0]?.body).toBe(corePack.skills.migrate?.body);
  });

  it('a core skill the step’s kit already carries is not added again', () => {
    const r = skillsFor(config([VERIFY, LOCAL]), 'getrusty', 'verify', corePack);
    expect(r.ok && r.skills.map((s) => s.ref)).toEqual(['rust-errors']);
  });

  it('fail closed: a core skill the locked pack lacks, or no pack at all', () => {
    const { migrate: _m, ...skills } = corePack.skills;
    expect(skillsFor(config([MIGRATE]), 'getrusty', 'build', { skills })).toEqual({
      ok: false,
      missing: 'core:migrate',
    });
    expect(skillsFor(config([MIGRATE]), 'getrusty', 'build', null)).toEqual({ ok: false, missing: 'core:migrate' });
  });
});

describe('withAppSkills', () => {
  it('appends each skill under its ref after the kit, with the text-only line', () => {
    const text = withAppSkills('kit rules', 'getrusty', [{ ref: 'rust-errors', body: LOCAL.body }]);
    expect(text.startsWith('kit rules\n')).toBe(true);
    expect(text).toContain(APP_SKILLS_HEADING);
    expect(text).toContain('## Skill rust-errors\n\n# Rust errors\n\nUse thiserror.\n');
    expect(text).toContain('they grant no tool, network host or credential');
    expect(text.indexOf('kit rules')).toBeLessThan(text.indexOf(APP_SKILLS_HEADING));
  });
});
