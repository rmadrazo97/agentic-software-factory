// plan-ofs WP2b: the copied app-skills.ts over OFS trees (ported in meaning from S/app-skills.test.ts).
// Tiers: `x-asf.skills` for every app, then `App.skills`. A bare ref is a local skill
// `skills/<n>/SKILL.md`; a vendored pack skill (`skills/<pack>-<n>/`) is never reachable by a bare ref
// (§5.4, §6.7). Text only: frontmatter is exactly name and description.
import { APP_SKILL_MAX_BYTES, APP_SKILLS_MAX, APP_SKILLS_TOTAL_MAX_BYTES } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { checkAddOnSkillPins, checkAppSkills, localSkills } from './app-skills.js';
import { appOf, codes, configOf, edited, load, run, skillMd, type TreeSpec, xa } from './testing/tree.js';

const all = (...edits: ((s: TreeSpec) => void)[]) =>
  edited((s) => {
    for (const e of edits) e(s);
  });
const withSkill =
  (name: string, text = skillMd(name)) =>
  (s: TreeSpec) => {
    s.files[`skills/${name}/SKILL.md`] = text;
  };
const webSkills = (refs: string[]) => (s: TreeSpec) => {
  appOf(s, 'web').skills = refs;
};
const factorySkills = (refs: string[]) => (s: TreeSpec) => {
  xa(s).skills = refs;
};
const pin = (alias: string) => (s: TreeSpec) => {
  (xa(s).packs as Record<string, unknown>)[alias] = {
    git: 'https://github.com/asf-packs/core',
    ref: 'v0.9.0',
    path: `packs/${alias}`,
  };
};

describe('app skills: refs resolve', () => {
  it('a listed local skill and core:verify are accepted, and the folder is noted as loaded', () => {
    const r = run(all(withSkill('style'), webSkills(['style', 'core:verify'])));
    expect(r.ok).toBe(true);
    expect(r.notices.map((n) => [n.code, n.file])).toEqual([['skill-loaded', 'skills/style/SKILL.md']]);
  });

  it('a local skill no app lists is accepted and noted as not loaded (never a refusal)', () => {
    const r = run(all(withSkill('draft')));
    expect(r.ok).toBe(true);
    expect(r.notices.map((n) => n.code)).toEqual(['skill-not-loaded']);
  });

  it('a missing local skill is refused (app-skill.missing)', () => {
    expect(codes(run(all(webSkills(['ghost']))))).toEqual(['app-skill.missing']);
  });

  it('a vendored pack skill folder is not a local skill: a bare ref to it is missing', () => {
    const spec = all(withSkill('core-verify'), webSkills(['core-verify']));
    expect([...localSkills(load(spec).view).keys()]).toEqual([]);
    expect(codes(run(spec))).toEqual(['app-skill.missing']);
  });

  it.each([
    ['a tool key in the frontmatter', `---\n{"name": "style", "description": "d", "tools": ["Bash"]}\n---\nBody.\n`],
    ['another name', skillMd('other')],
    ['no body', `---\n{"name": "style", "description": "d"}\n---\n`],
    ['no frontmatter', 'Just text.\n'],
    ['an HTML comment', skillMd('style', 'Visible.\n<!-- hidden -->')],
  ])('a malformed SKILL.md is refused: %s', (_, text) => {
    const r = run(all(withSkill('style', text), webSkills(['style'])));
    expect(codes(r)).toEqual(['app-skill.form']);
    expect(r.ok ? null : r.problems[0]?.file).toBe('skills/style/SKILL.md');
  });

  it(`a skill over ${APP_SKILL_MAX_BYTES} bytes is refused`, () => {
    const big = skillMd('style', 'x'.repeat(APP_SKILL_MAX_BYTES));
    expect(codes(run(all(withSkill('style', big), webSkills(['style']))))).toEqual(['app-skill.form']);
  });
});

describe('app skills: pack refs', () => {
  it.each([
    ['core skill an app may not attach', ['core:triage'], []],
    ['add-on pack not pinned', ['security:scan'], []],
    ['pack the service does not load', ['acme:thing'], []],
    ['unknown visual skill', ['visual:nope'], ['visual']],
  ])('%s: refused (app-skill.pack)', (_, refs, pins) => {
    expect(codes(run(all(...pins.map(pin), webSkills(refs))))).toEqual(['app-skill.pack']);
  });

  it('core:<name> needs the core pack pinned', () => {
    const r = run(all((s) => void delete (xa(s).packs as Record<string, unknown>).core, webSkills(['core:verify'])));
    expect(codes(r)).toEqual(['app-skill.pack']);
  });

  it('a pinned add-on skill that did not resolve is refused once per list (checkAddOnSkillPins)', () => {
    const { view } = load(all(pin('security'), webSkills(['security:scan', 'security:log-triage'])));
    expect(checkAddOnSkillPins(view, {}).map((p) => p.code)).toEqual(['app-skill.pack']);
    expect(checkAddOnSkillPins(view, { security: {} })).toEqual([]);
  });
});

describe('app skills: caps', () => {
  it(`at most ${APP_SKILLS_MAX} per app, the factory tier included`, () => {
    const names = Array.from({ length: APP_SKILLS_MAX }, (_, i) => `s${i}`);
    const files = names.map((n) => withSkill(n));
    expect(codes(run(all(...files, factorySkills(names.slice(0, 4)), webSkills(names.slice(4)))))).toEqual([]);
    expect(
      codes(
        run(
          all(...files, withSkill('extra'), factorySkills(names.slice(0, 4)), webSkills([...names.slice(4), 'extra'])),
        ),
      ),
    ).toEqual(['app-skill.count']);
  });

  it(`at most ${APP_SKILLS_TOTAL_MAX_BYTES} bytes of local text per app`, () => {
    const body = 'x'.repeat(APP_SKILL_MAX_BYTES - 200);
    const names = ['a1', 'a2', 'a3', 'a4'];
    const r = run(all(...names.map((n) => withSkill(n, skillMd(n, body))), webSkills(names)));
    expect(codes(r)).toEqual(['app-skill.size']);
  });

  it('the factory tier reaches every app, loaded once when an app lists it too', () => {
    const c = configOf(run(all(withSkill('style'), factorySkills(['style']), webSkills(['style', 'core:verify']))));
    expect(c.apps.web?.skills?.map((s) => s.ref)).toEqual(['style', 'core:verify']);
    expect(c.apps.console?.skills?.map((s) => s.ref)).toEqual(['style']);
  });

  it('checkAppSkills reports the line of the listing ref', () => {
    const { view } = load(all(webSkills(['ghost'])));
    const p = checkAppSkills(view).problems[0];
    expect(p?.line).toBe(view.factory.locate(['repositories', 1, 'x-asf', 'apps', 'web', 'skills', 0]));
  });
});
