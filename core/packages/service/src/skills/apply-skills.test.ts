// AU-8 (issues 14, 29): the service applies what `factory validate` accepts, by one rule. It reads
// the local skills `factory.yaml` lists at the protected head's commit (and only those); an
// unlisted skill folder (onboarding's drafts) neither loads nor refuses; a listed skill that is
// missing or malformed refuses the version, naming it, and the last valid version stays.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FactoryState, Repo, Store } from '@asf/api';
import { FakeForge } from '@asf/seams/fakes';
import { spec, validateFactory } from '@asf/spec';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAppliedConfig } from '../apply.js';
import type { ServiceLogger } from '../context.js';

const FIXTURE = fileURLToPath(new URL('../../../spec/src/testing/fixtures/v0.1/.factory/', import.meta.url));
const read = (p: string) => readFileSync(join(FIXTURE, p), 'utf8');
const FACTORY = read('factory.yaml');
const GOOD_FILES: Record<string, string> = {
  '.factory/factory.yaml': FACTORY,
  '.factory/policies/local.yaml': read('policies/local.yaml'),
  '.factory/models.yaml': read('models.yaml'),
};
const WITH_SKILLS = FACTORY.replace('my-app: { repo: . }', 'my-app: { repo: ., skills: [rust-errors] }');
const SKILL =
  '---\nname: rust-errors\ndescription: Rust error handling for this app.\n---\n# Rust errors\n\nUse thiserror.\n';
const DRAFT = '---\nname: verify-my-app\ndescription: How to check a change to app my-app.\n---\n# Verify my-app\n';

const OWNER = { login: 'owner', id: 1001 };
const REPO: Repo = { owner: 'owner', name: 'my-app' };
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };

function memoryStore(): Pick<Store, 'getFactoryState' | 'setApplied' | 'setLastFailed'> {
  let state: FactoryState = {
    controlRepo: null,
    appliedCommit: null,
    lastFailedCommit: null,
    paused: false,
    pauseReason: null,
    modelMap: {},
  };
  return {
    getFactoryState: async () => ({ ...state }),
    async setApplied(i) {
      state = { ...state, appliedCommit: i.commit, modelMap: { ...i.modelMap } };
      return state;
    },
    async setLastFailed(i) {
      state = { ...state, lastFailedCommit: i.commit };
      return state;
    },
  };
}

let forge: FakeForge;
beforeEach(() => {
  forge = new FakeForge({ owner: OWNER });
});
afterEach(async () => {
  await forge.cleanup();
});

const make = () => createAppliedConfig({ controlRepo: REPO, forge, spec, store: memoryStore(), log: quiet });
const push = (files: Record<string, string>) => forge.pushAs(REPO, 'main', { authorId: OWNER.id, files });

describe('AU-8: apply reads the listed local skills at the commit', () => {
  it('no skills listed: the version applies as before, with no skills', async () => {
    await forge.addRepo(REPO, { ...GOOD_FILES, '.factory/skills/verify-my-app/SKILL.md': DRAFT });
    const applied = make();
    expect((await applied.refresh()).applied).toBe(true);
    expect(applied.current()?.apps['my-app']).not.toHaveProperty('skills');
  });

  it('a listed skill loads with its text; an unlisted draft beside it is not read', async () => {
    const files = {
      ...GOOD_FILES,
      '.factory/factory.yaml': WITH_SKILLS,
      '.factory/skills/rust-errors/SKILL.md': SKILL,
      // Malformed and unlisted: never read by the service, so it cannot refuse the version.
      '.factory/skills/verify-my-app/SKILL.md': 'no frontmatter\n',
    };
    const commit = (await forge.addRepo(REPO, files)).sha;
    const applied = make();
    const r = await applied.refresh();
    expect(r).toEqual({ applied: true, commit, problems: [] });
    expect(applied.current()?.apps['my-app']?.skills).toEqual([
      {
        ref: 'rust-errors',
        source: 'local',
        path: '.factory/skills/rust-errors/SKILL.md',
        body: '# Rust errors\n\nUse thiserror.\n',
      },
    ]);
    // One rule (issue 29): validate over the whole tree accepts the same commit.
    const all = new Map(Object.entries(files).map(([k, v]) => [k, Buffer.from(v)] as [string, Buffer]));
    expect(validateFactory(all, { commit, controlRepo: REPO }).problems).toEqual([]);
  });

  it('a listed skill with no file refuses the version, naming it; the last valid version stays', async () => {
    const good = (await forge.addRepo(REPO, GOOD_FILES)).sha;
    const applied = make();
    await applied.refresh();
    const bad = await push({ '.factory/factory.yaml': WITH_SKILLS });
    const r = await applied.refresh();
    expect(r.applied).toBe(false);
    expect(r.commit).toBe(bad);
    expect(r.problems.map((p) => p.rule)).toEqual(['app-skill.missing']);
    expect(applied.current()?.commit).toBe(good);
  });

  it('a listed skill that names a tool in its frontmatter refuses the version', async () => {
    await forge.addRepo(REPO, {
      ...GOOD_FILES,
      '.factory/factory.yaml': WITH_SKILLS,
      '.factory/skills/rust-errors/SKILL.md': SKILL.replace('description:', 'allowed-tools: Bash\ndescription:'),
    });
    const r = await make().refresh();
    expect(r.applied).toBe(false);
    expect(r.problems.map((p) => p.rule)).toEqual(['app-skill.form']);
  });
});
