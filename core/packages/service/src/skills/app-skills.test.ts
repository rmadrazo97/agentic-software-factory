// AU-8 (issue 14): an app's attached skills reach that app's spec, build, fix, verify and review
// steps (and no other app's, and no other step kind); a core skill comes from the locked pack, and
// one the pack lacks refuses the start. Absent: the kit text is unchanged, byte for byte.
// Issue 14: the factory-wide tier (`spec.skills`) and add-on pack skills, from `factory.yaml` to
// the skills a step loads (`stepSkills`, what the executor calls).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type AddOnPackContents,
  APP_SKILLS_TOTAL_MAX_BYTES,
  type EffectiveAppSkill,
  type EffectiveConfig,
  type LockedPack,
  OFFICIAL_PACK_PREFIX,
} from '@asf/api';
import { corePack } from '@asf/pack-core';
import { validateFactory } from '@asf/spec';
import { describe, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { PackRefused } from '../context.js';
import { APP_SKILLS_HEADING, addOnSkillProblems, skillsFor, stepSkills, withAppSkills } from './app-skills.js';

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

// ---- Issue 14: the tiers end to end (validate, the effective config, what a step loads) ----

const FIXTURE = fileURLToPath(new URL('../../../spec/src/testing/fixtures/v0.1/.factory/', import.meta.url));
const fixture = (p: string) => readFileSync(join(FIXTURE, p), 'utf8');
const skillMd = (name: string) =>
  `---\nname: ${name}\ndescription: ${name} for this factory.\n---\n# ${name}\n\nText of ${name}.\n`;
const SECURITY_LOCK = {
  alias: 'security' as const,
  git: 'https://github.com/asf-packs/security',
  ref: 'v0.1.0',
  commit: 'c'.repeat(40),
  contentHash: `sha256:${'d'.repeat(64)}`,
};
const CORE_LOCK = {
  git: 'https://github.com/asf-packs/core',
  ref: 'v0.1.0',
  commit: 'a'.repeat(40),
  contentHash: `sha256:${'b'.repeat(64)}`,
};

/** The v0.1 fixture with a second app, `spec.skills` and `my-app`'s own list, pinned packs as `packs`. */
function tieredConfig(o: { factory: string[]; app: string[]; security?: boolean }): EffectiveConfig {
  const { alias: _a, ...security } = SECURITY_LOCK;
  const packs = o.security ? { core: CORE_LOCK, security } : { core: CORE_LOCK };
  const factory = fixture('factory.yaml')
    .replace(
      'packs: { core: { git: https://github.com/asf-packs/core, ref: v0.1.0 } }',
      `packs:\n    core: { git: ${CORE_LOCK.git}, ref: v0.1.0 }\n${o.security ? `    security: { git: ${SECURITY_LOCK.git}, ref: v0.1.0 }\n` : ''}  skills: [${o.factory.join(', ')}]`,
    )
    .replace(
      'my-app: { repo: . }',
      `my-app: { repo: ., skills: [${o.app.join(', ')}] }\n    other: { repo: https://github.com/acme/other }`,
    );
  const files = new Map<string, Buffer | null>(
    Object.entries({
      '.factory/factory.yaml': factory,
      '.factory/policies/local.yaml': fixture('policies/local.yaml').replace(
        'apps: { my-app: { triggers: [request] } }',
        'apps: { my-app: { triggers: [request] }, other: { triggers: [request] } }',
      ),
      '.factory/models.yaml': fixture('models.yaml'),
      '.factory/factory.lock': stringify({ lockVersion: 1, packs }),
      '.factory/skills/conventions/SKILL.md': skillMd('conventions'),
      '.factory/skills/rust-errors/SKILL.md': skillMd('rust-errors'),
    }).map(([k, v]) => [k, Buffer.from(v)]),
  );
  const r = validateFactory(files, { commit: 'e'.repeat(40), controlRepo: { owner: 'acme', name: 'control' } });
  if (!r.config) throw new Error(r.problems.map((p) => `${p.rule}: ${p.message}`).join('\n'));
  return r.config;
}

const SECURITY_PACK: AddOnPackContents = {
  alias: 'security',
  version: '0.1.0',
  agents: {},
  skills: { 'script-audit': { name: 'security:script-audit', body: '# Script audit\n\nRead scripts first.\n' } },
  source: { commit: SECURITY_LOCK.commit, contentHash: SECURITY_LOCK.contentHash },
};

function securitySource(pack: AddOnPackContents | Error = SECURITY_PACK) {
  const loadSecurity = vi.fn(async (_l: LockedPack<'security'>, _allow?: readonly string[]) => {
    if (pack instanceof Error) throw pack;
    return pack;
  });
  return { loadSecurity, packSource: { loadSecurity } };
}

describe('issue 14: each tier reaches the step (validate, the effective config, stepSkills)', () => {
  it('built-in, factory-wide, per-app and add-on skills, in that order of the lists, for the listing app only', async () => {
    const config = tieredConfig({
      factory: ['conventions', 'security:script-audit'],
      app: ['rust-errors', 'core:migrate', 'conventions'],
      security: true,
    });
    expect(config.skills).toEqual(['conventions', 'security:script-audit']);
    const { loadSecurity, packSource } = securitySource();
    const build = await stepSkills({ packSource }, config, 'my-app', 'build', corePack);
    expect(build.ok && build.skills.map((s) => s.ref)).toEqual([
      'conventions',
      'security:script-audit',
      'rust-errors',
      'core:migrate',
    ]);
    if (!build.ok) return;
    expect(build.skills[0]?.body).toBe('# conventions\n\nText of conventions.\n');
    expect(build.skills[1]?.body).toBe(SECURITY_PACK.skills['script-audit']?.body);
    expect(build.skills[3]?.body).toBe(corePack.skills.migrate?.body);
    // The add-on pack is loaded through the pack source's checks: its lock entry and packs.allow.
    expect(loadSecurity).toHaveBeenCalledWith({ ...SECURITY_LOCK }, config.policy.packsAllow ?? [OFFICIAL_PACK_PREFIX]);
    // Another app gets the factory-wide tier only.
    const other = await stepSkills({ packSource }, config, 'other', 'build', corePack);
    expect(other.ok && other.skills.map((s) => s.ref)).toEqual(['conventions', 'security:script-audit']);
    // A step kind skills never reach: nothing, and no pack is read for it.
    loadSecurity.mockClear();
    expect(await stepSkills({ packSource }, config, 'my-app', 'triage', corePack)).toEqual({ ok: true, skills: [] });
    expect(loadSecurity).not.toHaveBeenCalled();
  });

  it('no add-on skill listed: no add-on pack is read', async () => {
    const config = tieredConfig({ factory: ['conventions'], app: ['rust-errors'] });
    const { loadSecurity, packSource } = securitySource();
    const r = await stepSkills({ packSource }, config, 'my-app', 'fix', corePack);
    expect(r.ok && r.skills.map((s) => s.ref)).toEqual(['conventions', 'rust-errors']);
    expect(loadSecurity).not.toHaveBeenCalled();
  });

  it.each<[string, AddOnPackContents | Error]>([
    ['the pinned pack does not load (allow, commit, hash)', new PackRefused('hash')],
    ['the pack lacks the skill', { ...SECURITY_PACK, skills: {} }],
    [
      'the skill is named for another pack',
      { ...SECURITY_PACK, skills: { 'script-audit': { name: 'core:script-audit', body: 'x\n' } } },
    ],
  ])('fail closed: %s refuses the start, naming the ref', async (_n, pack) => {
    const config = tieredConfig({ factory: [], app: ['security:script-audit'], security: true });
    const { packSource } = securitySource(pack);
    expect(await stepSkills({ packSource }, config, 'my-app', 'build', corePack)).toEqual({
      ok: false,
      missing: 'security:script-audit',
    });
  });

  it('fail closed: no pack source, or the configuration does not lock the pack', async () => {
    const config = tieredConfig({ factory: [], app: ['security:script-audit'], security: true });
    expect(await stepSkills({}, config, 'my-app', 'build', corePack)).toEqual({
      ok: false,
      missing: 'security:script-audit',
    });
    const { addOnPacks: _off, ...unlocked } = config;
    const { packSource } = securitySource();
    expect(await stepSkills({ packSource }, unlocked, 'my-app', 'build', corePack)).toEqual({
      ok: false,
      missing: 'security:script-audit',
    });
  });

  it('a new-product skill comes from the loaded new-product pack; a spec step does not get it twice', async () => {
    const NP: AddOnPackContents = {
      ...SECURITY_PACK,
      alias: 'new-product',
      skills: { 'new-product': { name: 'new-product:new-product', body: '# New product\n' } },
    };
    const lock = { ...SECURITY_LOCK, alias: 'new-product' as const };
    const config: EffectiveConfig = {
      ...tieredConfig({ factory: [], app: ['rust-errors'] }),
      addOnPacks: { 'new-product': lock },
    };
    const skills = config.apps['my-app']?.skills ?? [];
    skills.push({ ref: 'new-product:new-product', source: 'pack', alias: 'new-product', name: 'new-product' });
    const loadNewProduct = vi.fn(async () => ({ pack: NP, files: {} }));
    const build = await stepSkills({ packSource: { loadNewProduct } }, config, 'my-app', 'build', corePack);
    expect(build.ok && build.skills.map((s) => s.ref)).toEqual(['rust-errors', 'new-product:new-product']);
    expect(loadNewProduct).toHaveBeenCalledTimes(1);
    loadNewProduct.mockClear();
    const spec = await stepSkills({ packSource: { loadNewProduct } }, config, 'my-app', 'spec', corePack);
    expect(spec.ok && spec.skills.map((s) => s.ref)).toEqual(['rust-errors']);
    expect(loadNewProduct).not.toHaveBeenCalled();
  });
});

describe('issue 14: apply checks every add-on skill a list names (addOnSkillProblems)', () => {
  const rules = (ps: { rule: string }[]) => ps.map((p) => p.rule);

  it('pinned, shipped and under the cap: no problem; the pack is loaded once', async () => {
    const config = tieredConfig({ factory: ['security:script-audit'], app: ['rust-errors'], security: true });
    const { loadSecurity, packSource } = securitySource();
    expect(await addOnSkillProblems(packSource, config)).toEqual([]);
    expect(loadSecurity).toHaveBeenCalledTimes(1);
  });

  it('no add-on skill listed: no pack is read', async () => {
    const config = tieredConfig({ factory: ['conventions'], app: ['core:migrate'], security: true });
    const { loadSecurity, packSource } = securitySource();
    expect(await addOnSkillProblems(packSource, config)).toEqual([]);
    expect(loadSecurity).not.toHaveBeenCalled();
  });

  it('a typo in spec.skills is refused once (not once per app), naming the ref', async () => {
    const config = tieredConfig({ factory: ['security:scna'], app: [], security: true });
    const { packSource } = securitySource();
    const problems = await addOnSkillProblems(packSource, config);
    expect(rules(problems)).toEqual(['app-skill.pack']);
    expect(problems[0]?.message).toBe('skill security:scna: the locked security pack ships no such skill');
  });

  it.each<[string, AddOnPackContents | Error]>([
    ['the pack does not load', new PackRefused('hash')],
    [
      'the pack names the skill for another pack',
      { ...SECURITY_PACK, skills: { 'script-audit': { name: 'core:x', body: 'x\n' } } },
    ],
  ])('refused: %s', async (_n, pack) => {
    const config = tieredConfig({ factory: [], app: ['security:script-audit'], security: true });
    const { packSource } = securitySource(pack);
    expect(rules(await addOnSkillProblems(packSource, config))).toEqual(['app-skill.pack']);
  });

  it('no loader for the pack: refused', async () => {
    const config = tieredConfig({ factory: [], app: ['security:script-audit'], security: true });
    const problems = await addOnSkillProblems({}, config);
    expect(problems[0]?.message).toContain('the security pack a skills list names did not load');
  });

  it("an app's local and add-on skill text together over the cap is refused", async () => {
    const config = tieredConfig({ factory: ['security:script-audit'], app: ['rust-errors'], security: true });
    // Under the cap alone (app other gets only it); over it with my-app's local skill.
    const big = 'z'.repeat(APP_SKILLS_TOTAL_MAX_BYTES - 10);
    const { packSource } = securitySource({
      ...SECURITY_PACK,
      skills: { 'script-audit': { name: 'security:script-audit', body: big } },
    });
    const problems = await addOnSkillProblems(packSource, config);
    expect(rules(problems)).toEqual(['app-skill.size']);
    expect(problems[0]?.message).toMatch(/^app my-app: its local and add-on pack skills hold \d+ bytes/);
  });

  it('visual: skills are left to their own path (no load, no count)', async () => {
    const config = tieredConfig({ factory: [], app: ['rust-errors'] });
    config.apps['my-app']?.skills?.push({ ref: 'visual:mock', source: 'pack', alias: 'visual', name: 'mock' });
    expect(await addOnSkillProblems({}, config)).toEqual([]);
  });
});
