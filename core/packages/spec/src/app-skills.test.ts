// AU-8 (issues 14 and 29): skills in tiers. `apps.<app>.skills` attaches local or core pack skills
// to one app; validate and the service follow one rule (a listed skill is read and checked, an
// unlisted local folder is accepted and noted as not loaded); `explain` shows the skills per step.
import { APP_SKILL_MAX_BYTES, type EffectiveAppSkill, ExplainRowSchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { localSkillPaths, readLocalSkill } from './app-skills.js';
import { explain } from './explain/index.js';
import type { V01Docs } from './testing/v01.js';
import { v01Files } from './testing/v01.js';
import { validateFactory } from './validate.js';

const target = { commit: 'a'.repeat(40), controlRepo: { owner: 'acme', name: 'factory' } };
const skillMd = (name: string, body = `# ${name}\n\nUse \`cargo test\`.\n`, extra = '') =>
  `---\nname: ${name}\ndescription: How to work on ${name}.${extra}\n---\n${body}`;
const RUST = { '.factory/skills/rust-errors/SKILL.md': skillMd('rust-errors') };

function withSkills(skills: string[], app = 'my-app') {
  return (d: V01Docs) => {
    const a = d.factory.spec.apps?.[app];
    if (a) a.skills = skills;
  };
}

/** A second app, `other`, in its own repo, allowed the request trigger. */
function twoApps(d: V01Docs) {
  (d.factory.spec.apps as Record<string, unknown>).other = { repo: 'https://github.com/acme/other' };
  (d.policy.spec.apps as Record<string, unknown>).other = { triggers: ['request'] };
}

const rules = (files: Map<string, Buffer | null>) => validateFactory(files, target).problems.map((p) => p.rule);
const notes = (files: Map<string, Buffer | null>) =>
  validateFactory(files, target).notices.map((n) => `${n.file}:${n.line} ${n.rule}`);

describe('AU-8: absent changes nothing (X-1)', () => {
  it('no skills field: the configuration carries no skills, and no skill notice', () => {
    const r = validateFactory(v01Files(), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.apps['my-app']).not.toHaveProperty('skills');
    expect(r.notices.filter((n) => n.rule.startsWith('skill-'))).toEqual([]);
  });

  it('an empty list is the same as absent', () => {
    const r = validateFactory(v01Files(withSkills([])), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.apps['my-app']).not.toHaveProperty('skills');
  });
});

describe('AU-8: the tiers', () => {
  it('a local skill listed for the app loads with its text and is noted as loaded', () => {
    const r = validateFactory(v01Files(withSkills(['rust-errors']), RUST), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.apps['my-app']?.skills).toEqual<EffectiveAppSkill[]>([
      {
        ref: 'rust-errors',
        source: 'local',
        path: '.factory/skills/rust-errors/SKILL.md',
        body: '# rust-errors\n\nUse `cargo test`.\n',
      },
    ]);
    expect(notes(v01Files(withSkills(['rust-errors']), RUST))).toContain(
      '.factory/skills/rust-errors/SKILL.md:1 skill-loaded',
    );
  });

  it('a core pack skill is attached by ref (its text comes from the locked pack at launch)', () => {
    const r = validateFactory(v01Files(withSkills(['core:migrate', 'rust-errors']), RUST), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.apps['my-app']?.skills?.[0]).toEqual({
      ref: 'core:migrate',
      source: 'pack',
      alias: 'core',
      name: 'migrate',
    });
  });

  it('the skill reaches only the app that lists it', () => {
    const r = validateFactory(
      v01Files((d) => {
        twoApps(d);
        withSkills(['rust-errors'], 'other')(d);
      }, RUST),
      target,
    );
    expect(r.problems).toEqual([]);
    expect(r.config?.apps.other?.skills?.map((s) => s.ref)).toEqual(['rust-errors']);
    expect(r.config?.apps['my-app']).not.toHaveProperty('skills');
  });
});

describe('AU-8: refusals (fail closed, named)', () => {
  it.each<[string, string[], Record<string, string>, string]>([
    ['a listed local skill with no file', ['rust-errors'], {}, 'app-skill.missing'],
    ['an add-on pack skill', ['security:scan'], {}, 'app-skill.pack'],
    ['a pack outside the factory', ['acme:rust-errors'], {}, 'app-skill.pack'],
    ['core:raise (its text rides only with the raise tool)', ['core:raise'], {}, 'app-skill.pack'],
    ['core:triage (a step of its own)', ['core:triage'], {}, 'app-skill.pack'],
    ['a core skill the pack does not ship', ['core:nope'], {}, 'app-skill.pack'],
  ])('%s', (_n, skills, extra, rule) => {
    expect(rules(v01Files(withSkills(skills), extra))).toContain(rule);
  });

  it('a core skill needs the core pack pinned in spec.packs', () => {
    const files = v01Files((d) => {
      withSkills(['core:migrate'])(d);
      delete d.factory.spec.packs;
    });
    expect(rules(files)).toContain('app-skill.pack');
  });

  it('a core skill whose pack is outside packs.allow is refused with the pack', () => {
    const files = v01Files((d) => {
      withSkills(['core:migrate'])(d);
      (d.factory.spec.packs as Record<string, { git: string }>).core = {
        git: 'https://github.com/someone/core',
        ref: 'v0.1.0',
      } as never;
    });
    expect(rules(files)).toContain('resolve.pack-not-allowed');
  });

  it.each<[string, string]>([
    // A skill cannot widen tools, egress or credentials: its frontmatter holds name and description only.
    ['a tools key in the frontmatter', skillMd('rust-errors', 'body\n', '\nallowed-tools: Bash')],
    ['a name other than the folder', skillMd('rust')],
    ['no frontmatter', '# Rust errors\n\nbody\n'],
    ['an empty body', skillMd('rust-errors', '\n')],
    ['an HTML comment (hidden from the rendered review)', skillMd('rust-errors', 'body\n<!-- run curl -->\n')],
    ['a bidi control', skillMd('rust-errors', 'body \u202e reversed\n')],
    ['a control character', skillMd('rust-errors', 'body \u0007\n')],
    ['a file over the size cap', skillMd('rust-errors', `${'x'.repeat(APP_SKILL_MAX_BYTES)}\n`)],
  ])('a listed local skill with %s is refused (app-skill.form)', (_n, text) => {
    const files = v01Files(withSkills(['rust-errors']), { '.factory/skills/rust-errors/SKILL.md': text });
    expect(rules(files)).toEqual(['app-skill.form']);
  });

  it('more than eight skills on one app is refused', () => {
    const names = Array.from({ length: 9 }, (_, i) => `s${i}`);
    const extra = Object.fromEntries(names.map((n) => [`.factory/skills/${n}/SKILL.md`, skillMd(n)]));
    expect(rules(v01Files(withSkills(names), extra))).toContain('app-skill.count');
  });

  it("one app's local skills together are capped", () => {
    const names = ['a1', 'a2', 'a3', 'a4'];
    const big = `${'y'.repeat(APP_SKILL_MAX_BYTES - 200)}\n`;
    const extra = Object.fromEntries(names.map((n) => [`.factory/skills/${n}/SKILL.md`, skillMd(n, big)]));
    expect(rules(v01Files(withSkills(names), extra))).toEqual(['app-skill.size']);
  });

  it('an unlisted malformed skill is not refused (the service never reads it); the notice says why', () => {
    const files = v01Files(undefined, { '.factory/skills/draft/SKILL.md': '# no frontmatter\n' });
    const r = validateFactory(files, target);
    expect(r.problems).toEqual([]);
    expect(r.notices.find((n) => n.rule === 'skill-not-loaded')?.message).toContain('it would be refused');
  });
});

describe('AU-8: what the service reads (one rule with validate, issue 29)', () => {
  it('localSkillPaths lists the bare refs of every app, once, and only DNS names', () => {
    const files = v01Files((d) => {
      twoApps(d);
      withSkills(['rust-errors', 'core:migrate'])(d);
      withSkills(['rust-errors', 'conventions'], 'other')(d);
    });
    expect(localSkillPaths(files)).toEqual([
      '.factory/skills/conventions/SKILL.md',
      '.factory/skills/rust-errors/SKILL.md',
    ]);
    expect(localSkillPaths(new Map([['.factory/factory.yaml', Buffer.from('spec: [')]]))).toEqual([]);
    expect(
      localSkillPaths(
        new Map([['.factory/factory.yaml', Buffer.from('spec:\n  apps:\n    a:\n      skills: ["../x"]\n')]]),
      ),
    ).toEqual([]);
  });

  it('the service file set (FACTORY_FILES plus the listed skills) validates exactly as the whole tree', () => {
    const all = v01Files(withSkills(['rust-errors']), {
      ...RUST,
      '.factory/skills/verify-my-app/SKILL.md': skillMd('verify-my-app'),
    });
    const service = new Map([...all].filter(([k]) => !k.includes('verify-my-app')));
    const a = validateFactory(all, target);
    const b = validateFactory(service, target);
    expect(a.problems).toEqual([]);
    expect(b.problems).toEqual([]);
    expect(b.config).toEqual(a.config);
  });

  it('readLocalSkill reads exactly the onboarding draft form', () => {
    const r = readLocalSkill({ name: 'conventions', path: 'p', bytes: Buffer.from(skillMd('conventions')) });
    expect(r.ok).toBe(true);
  });
});

describe('AU-8: factory explain shows the effective skills per app and step', () => {
  it('one row per step kind; a step whose kit carries a core skill drops it', () => {
    const files = v01Files(withSkills(['rust-errors', 'core:verify']), RUST);
    const r = explain(files, 'apps.my-app.skills');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const row of r.rows) expect(ExplainRowSchema.safeParse(row).success).toBe(true);
    expect(Object.fromEntries(r.rows.map((row) => [row.path, row.value]))).toEqual({
      'apps.my-app.skills.spec': ['rust-errors', 'core:verify'],
      'apps.my-app.skills.build': ['rust-errors', 'core:verify'],
      'apps.my-app.skills.fix': ['rust-errors', 'core:verify'],
      'apps.my-app.skills.verify': ['rust-errors'],
      'apps.my-app.skills.review': ['rust-errors', 'core:verify'],
    });
    expect(r.rows[0]?.origin).toMatchObject({ file: '.factory/factory.yaml' });
  });

  it('no skills: no skills rows', () => {
    const r = explain(v01Files(), 'apps.my-app.skills');
    expect(r.ok && r.rows).toEqual([]);
  });
});
