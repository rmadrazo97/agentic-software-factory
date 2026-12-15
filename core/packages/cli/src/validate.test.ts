import { mkdir, readdirSync, readFileSync, symlink, writeFile } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { validateFactory } from '@asf/spec';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SpecValidate } from './deps.js';
import { makeTestEnv, type TestEnv, type TestEnvOptions } from './testing/env.js';

const mkdirP = promisify(mkdir);
const write = promisify(writeFile);
const link = promisify(symlink);
// The legacy examples, frozen in @asf/spec when the docs examples became OFS trees (plan-ofs WP8c).
const examples = fileURLToPath(new URL('../../spec/src/testing/fixtures/examples-legacy/', import.meta.url));

let t: TestEnv;
async function env(o: TestEnvOptions = {}) {
  await t?.cleanup();
  t = await makeTestEnv(o);
}
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

type Seen = { files: ReadonlyMap<string, Buffer | null>; target: Parameters<SpecValidate>[1] };

function recording(report: ReturnType<SpecValidate>): SpecValidate & { seen: Seen[] } {
  const seen: Seen[] = [];
  const f = ((files, target) => {
    seen.push({ files, target });
    return report;
  }) as SpecValidate & { seen: Seen[] };
  f.seen = seen;
  return f;
}

const VALID = {
  problems: [],
  notices: [{ file: '.factory/factory.lock', line: null, rule: 'inert-in-v0.1' as const, message: 'not read' }],
  config: { apps: { web: {} }, runner: { harness: { version: '2.1.0' } } } as never,
};
const REFUSED = {
  problems: [
    {
      file: '.factory/agents/mine.md',
      line: 1,
      rule: 'subset.local-agent',
      layer: 'subset' as const,
      message: 'local agents are refused in v0.1',
      fix: 'remove the file',
    },
  ],
  notices: [],
  config: null,
};

async function repo(): Promise<string> {
  const dir = join(t.home, 'repo');
  await mkdirP(join(dir, '.factory/policies'), { recursive: true });
  await mkdirP(join(dir, '.factory/agents'), { recursive: true });
  await write(join(dir, '.factory/factory.yaml'), 'version: 1\n');
  await write(join(dir, '.factory/policies/local.yaml'), 'name: local\n');
  await write(join(dir, '.factory/agents/mine.md'), '# mine\n');
  await write(join(dir, 'README.md'), 'not read\n');
  return dir;
}

describe('factory validate', () => {
  it('passes the whole .factory/ tree with the commit and origin, prints notices, exits 0', async () => {
    const validate = recording(VALID);
    await env({ validate });
    const dir = await repo();
    expect(await t.run('validate', dir)).toBe(0);
    const [seen] = validate.seen;
    expect([...(seen?.files.keys() ?? [])].sort()).toEqual([
      '.factory/agents/mine.md',
      // v0.3: the lock is one of FACTORY_FILES (absent here, so passed as null).
      '.factory/factory.lock',
      '.factory/factory.yaml',
      '.factory/models.yaml',
      '.factory/policies/local.yaml',
    ]);
    expect(seen?.files.get('.factory/factory.yaml')?.toString()).toBe('version: 1\n');
    expect(seen?.files.get('.factory/models.yaml')).toBeNull();
    expect(seen?.target).toEqual({ commit: 'b'.repeat(40), controlRepo: { owner: 'owner', name: 'my-app' } });
    expect(t.stdout()).toContain('.factory/factory.lock:0 inert-in-v0.1 not read');
    expect(t.stdout()).toContain('valid (1 app: web; harness 2.1.0)');
  });

  it('takes the .factory folder itself; prints problems as file:line rule message fix and exits 1', async () => {
    const validate = recording(REFUSED);
    await env({ validate, origin: null, head: null });
    const dir = await repo();
    expect(await t.run('validate', join(dir, '.factory'))).toBe(1);
    expect(t.stdout()).toBe(
      '.factory/agents/mine.md:1 subset.local-agent local agents are refused in v0.1 remove the file',
    );
    expect(t.stderr()).toContain('refused, 1 problem');
    expect(validate.seen[0]?.target).toEqual({
      commit: '0'.repeat(40),
      controlRepo: { owner: 'local', name: 'local' },
    });
  });

  it('validates a pack folder by its pack.yaml and layout folders', async () => {
    const validate = recording({ problems: [], notices: [], config: null });
    await env({ validate });
    const dir = join(t.home, 'pack');
    await mkdirP(join(dir, 'skills/review'), { recursive: true });
    await write(join(dir, 'pack.yaml'), 'kind: Pack\n');
    await write(join(dir, 'skills/review/SKILL.md'), '---\nname: review\n---\n');
    await write(join(dir, 'notes.txt'), 'not read\n');
    expect(await t.run('validate', dir)).toBe(0);
    expect([...(validate.seen[0]?.files.keys() ?? [])].sort()).toEqual(['pack.yaml', 'skills/review/SKILL.md']);
    expect(t.stdout()).toContain('valid (pack)');
  });

  it('refuses a symbolic link inside .factory/ without following it', async () => {
    const validate = recording(VALID);
    await env({ validate });
    const dir = await repo();
    await write(join(t.home, 'outside.yaml'), 'secret: 1\n');
    await link(join(t.home, 'outside.yaml'), join(dir, '.factory/models.yaml'));
    expect(await t.run('validate', dir)).toBe(1);
    expect(t.stderr()).toContain('is a symbolic link');
    expect(validate.seen).toHaveLength(0);
  });

  it('exits 2 for a path that is not a folder', async () => {
    await env({ validate: recording(VALID) });
    expect(await t.run('validate', join(t.home, 'missing'))).toBe(2);
  });
});

describe('factory validate with @asf/spec on the spec examples', () => {
  beforeEach(async () => {
    await env({ validate: validateFactory, origin: null });
  });

  for (const name of readdirSync(examples)) {
    it(`${name}: reaches a verdict (exit 0 or 1) and prints a finding or "valid"`, async () => {
      const code = await t.run('validate', join(examples, name));
      expect([0, 1]).toContain(code);
      if (code === 0) expect(t.stdout()).toContain(': valid (');
      else expect(t.stdout()).toMatch(/^\S+:\d+ \S+ /m);
    });
  }

  // AU-8 (issue 29): onboarding's skill drafts no longer refuse `factory validate .`; it says
  // whether each is loaded. A listed skill loads; a listed one with no file is refused, named.
  it('a control repo with onboarding’s skill drafts is valid and says they are not loaded', async () => {
    const fixture = fileURLToPath(new URL('../../spec/src/testing/fixtures/v0.1/.factory/', import.meta.url));
    const dir = join(t.home, 'control');
    await mkdirP(join(dir, '.factory/policies'), { recursive: true });
    for (const f of ['factory.yaml', 'models.yaml', 'policies/local.yaml']) {
      await write(join(dir, '.factory', f), readFileSync(join(fixture, f)));
    }
    for (const name of ['conventions', 'verify-my-app']) {
      await mkdirP(join(dir, `.factory/skills/${name}`), { recursive: true });
      await write(
        join(dir, `.factory/skills/${name}/SKILL.md`),
        `---\nname: ${name}\ndescription: Proposed by onboarding; certified when a person merges it.\n---\n# ${name}\n\nText.\n`,
      );
    }
    const code = await t.run('validate', dir);
    expect(code, t.stderr()).toBe(0);
    expect(t.stdout()).toContain('.factory/skills/conventions/SKILL.md:1 skill-not-loaded local skill conventions');
    expect(t.stdout()).toContain('.factory/skills/verify-my-app/SKILL.md:1 skill-not-loaded');
    expect(t.stdout()).toContain(': valid (1 app: my-app;');

    const factory = readFileSync(join(fixture, 'factory.yaml'), 'utf8');
    await write(
      join(dir, '.factory/factory.yaml'),
      factory.replace('{ repo: . }', '{ repo: ., skills: [verify-my-app] }'),
    );
    // stdout accumulates across runs in one env; each check names its own line.
    expect(await t.run('validate', dir)).toBe(0);
    expect(t.stdout()).toContain(
      '.factory/skills/verify-my-app/SKILL.md:1 skill-loaded local skill verify-my-app is loaded for app my-app',
    );

    await write(
      join(dir, '.factory/factory.yaml'),
      factory.replace('{ repo: . }', '{ repo: ., skills: [rust-errors] }'),
    );
    // stdout accumulates across runs in one env; each check names its own line.
    expect(await t.run('validate', dir)).toBe(1);
    expect(t.stdout()).toContain('app-skill.missing');
  });

  it('an empty folder is refused: factory.yaml is missing', async () => {
    const dir = join(t.home, 'empty');
    await mkdirP(dir);
    expect(await t.run('validate', dir)).toBe(1);
  });
});
