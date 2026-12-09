// AU-8 (issues 14, 29): the service applies what `factory validate` accepts, by one rule. It reads
// the local skills `factory.yaml` lists at the protected head's commit (and only those); an
// unlisted skill folder (onboarding's drafts) neither loads nor refuses; a listed skill that is
// missing or malformed refuses the version, naming it, and the last valid version stays.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddOnPackContents, CorePack, FactoryState, LockedPack, Repo, Store } from '@asf/api';
import { corePack } from '@asf/pack-core';
import { FakeForge } from '@asf/seams/fakes';
import { spec, validateFactory } from '@asf/spec';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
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

// ---- Issue 14: an add-on pack skill is checked at apply (a typo never reaches the runs) ----
describe('issue 14: apply loads the add-on packs a skills list names', () => {
  const CORE = {
    git: 'https://github.com/asf-packs/core',
    ref: 'v0.1.0',
    commit: 'a'.repeat(40),
    contentHash: `sha256:${'b'.repeat(64)}`,
  };
  const SECURITY = {
    git: 'https://github.com/asf-packs/security',
    ref: 'v0.1.0',
    commit: 'c'.repeat(40),
    contentHash: `sha256:${'d'.repeat(64)}`,
  };
  const LOCK = stringify({ lockVersion: 1, packs: { core: CORE, security: SECURITY } });
  const withSecurity = (skills: string) =>
    FACTORY.replace(
      'packs: { core: { git: https://github.com/asf-packs/core, ref: v0.1.0 } }',
      `packs:\n    core: { git: ${CORE.git}, ref: v0.1.0 }\n    security: { git: ${SECURITY.git}, ref: v0.1.0 }\n  skills: [${skills}]`,
    );
  const SECURITY_PACK: AddOnPackContents = {
    alias: 'security',
    version: '0.1.0',
    agents: {},
    skills: { 'script-audit': { name: 'security:script-audit', body: '# Script audit\n' } },
    source: { commit: SECURITY.commit, contentHash: SECURITY.contentHash },
  };
  const packSource = {
    load: async (l: LockedPack): Promise<CorePack> => ({
      ...corePack,
      source: { commit: l.commit, contentHash: l.contentHash },
    }),
    loadSecurity: vi.fn(async () => SECURITY_PACK),
  };
  const makeWithPacks = () =>
    createAppliedConfig({ controlRepo: REPO, forge, spec, store: memoryStore(), log: quiet, packSource });

  it('a skill the pinned pack ships applies; a typo refuses the version and the last valid one stays', async () => {
    const good = (
      await forge.addRepo(REPO, {
        ...GOOD_FILES,
        '.factory/factory.yaml': withSecurity('security:script-audit'),
        '.factory/factory.lock': LOCK,
      })
    ).sha;
    const applied = makeWithPacks();
    expect(await applied.refresh()).toEqual({ applied: true, commit: good, problems: [] });
    expect(applied.current()?.apps['my-app']?.skills?.map((s) => s.ref)).toEqual(['security:script-audit']);
    expect(packSource.loadSecurity).toHaveBeenCalled();

    const typo = await push({ '.factory/factory.yaml': withSecurity('security:scna') });
    const r = await applied.refresh();
    expect(r.applied).toBe(false);
    expect(r.commit).toBe(typo);
    expect(r.problems.map((p) => [p.rule, p.message])).toEqual([
      ['app-skill.pack', 'skill security:scna: the locked security pack ships no such skill'],
    ]);
    expect(applied.current()?.commit).toBe(good);
  });
});
