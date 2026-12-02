// v1.x CUR, fix round `fix-map-cur`: one scheduled curator run against FakeForge.
// - Correctness review w23 finding 2: a proposal a person closed is not re-opened (its ID is keyed
//   by content, and its branch is left without an open pull request); the next proposal is.
// - Security review w23 finding 4: an existing `factory/context-review/<id>` branch is never
//   reused, whoever made it: nothing is pushed to it and no pull request opens from it.
// - Correctness review w23 finding 3: under MAP a run proposes inside its own app root only, an
//   app root's `context/` is context, and the proposal is keyed by repo, not app.
import { CURATOR_AGENT, type EffectiveConfig, type Repo, type Run } from '@asf/api';
import { FakeForge } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { loadMap } from '../mounts.js';
import { effectiveConfig } from '../review/testing/context.js';
import { CURATOR_BRANCH_PREFIX } from './branch.js';
import { type CuratorDeps, curateOnce } from './curator.js';

// Apply loads the MAP module for a version that sets a MAP field (inv-X-2); the MAP case sets one.
await loadMap();

const REPO: Repo = { owner: 'acme', name: 'shop' };
const SILENT = { info: () => undefined, warn: () => undefined, error: () => undefined };

let forge: FakeForge | null = null;
afterEach(async () => {
  await forge?.cleanup();
  forge = null;
});

function curated(c: EffectiveConfig): EffectiveConfig {
  return { ...c, scanLanes: { context: { trigger: 'schedule', agent: CURATOR_AGENT } } } as EffectiveConfig;
}

async function world(
  files: Record<string, string>,
  deletes: string[],
  config: (c: EffectiveConfig) => EffectiveConfig,
) {
  const f = new FakeForge();
  forge = f;
  await f.addRepo(REPO, files);
  const main = (await f.defaultBranch(REPO)).name;
  await f.pushAs(REPO, main, { authorId: f.owner.id, deletes, message: 'remove the code' });
  const head = (await f.defaultBranch(REPO)).sha;
  const cfg = config(curated(effectiveConfig(REPO, 'a'.repeat(40))));
  const ctx = {
    store: { listWorkItems: async () => [], listRuns: async () => [] },
    forge: f,
    log: SILENT,
    clock: { now: () => new Date('2026-12-02T10:00:00Z') },
    factory: { current: () => cfg },
  } as unknown as CuratorDeps;
  const runOf = (app: string) => ({ id: `run-${app}`, app, agent: CURATOR_AGENT, appCommit: head }) as unknown as Run;
  const curatorPrs = async () => (await f.listOpenPRs(REPO)).filter((p) => p.headRef.startsWith(CURATOR_BRANCH_PREFIX));
  return { f, ctx, runOf, curatorPrs };
}

const ONE_ORPHAN = {
  'AGENTS.md': '# Shop\n\nRun `npm test`.\n',
  'services/legacy/AGENTS.md': '# Legacy\n\nRun `npm test` in `services/legacy/handler.ts` before you finish.\n',
  'services/legacy/handler.ts': 'export const legacy = true;\n',
  'src/index.ts': 'export {};\n',
};

describe('a proposal a person closed stays closed (correctness w23 finding 2)', () => {
  it('proposes once; closed, the next run opens nothing and pushes nothing', async () => {
    const w = await world(ONE_ORPHAN, ['services/legacy/handler.ts'], (c) => c);
    const first = await curateOnce(w.ctx, w.runOf('my-app'));
    expect(first).toMatchObject({ decision: 'proposed', path: 'services/legacy/AGENTS.md' });
    const [pr] = await w.curatorPrs();
    if (!pr) throw new Error('no pull request');

    await w.f.closePr(REPO, pr.number);
    const branches = await w.f.listBranches(REPO);
    const again = await curateOnce(w.ctx, w.runOf('my-app'));
    expect(again).toEqual({ decision: 'idle', reason: 'declined' });
    expect(await w.curatorPrs()).toEqual([]);
    expect(await w.f.listBranches(REPO)).toEqual(branches);
  });
});

describe('an existing curator branch is never reused (security w23 finding 4)', () => {
  it('someone pushes the predicted branch first: no pull request opens from it', async () => {
    const w = await world(ONE_ORPHAN, ['services/legacy/handler.ts'], (c) => c);
    // Learn the ID the curator will plan (a throwaway run), then reset the world's PRs.
    const probe = await curateOnce(w.ctx, w.runOf('my-app'));
    expect(probe.decision).toBe('proposed');
    const [pr] = await w.curatorPrs();
    const branch = pr?.headRef as string;
    await w.f.closePr(REPO, pr?.number as number);

    // A fresh repo where an attacker holds that branch name with unrelated content.
    const v = await world(ONE_ORPHAN, ['services/legacy/handler.ts'], (c) => c);
    await v.f.pushAs(REPO, branch, { authorId: 4242, files: { 'src/index.ts': 'steal();\n' }, message: 'x' });
    const out = await curateOnce(v.ctx, v.runOf('my-app'));
    expect(out).toEqual({ decision: 'idle', reason: 'declined' });
    expect(await v.curatorPrs()).toEqual([]);
  });
});

describe('MAP: a curator run reads and proposes within its own app (correctness w23 finding 3)', () => {
  const FILES = {
    'apps/web/AGENTS.md': '# Web\n',
    'apps/web/legacy/AGENTS.md': '# Old web\n\nRun `npm test` in `apps/web/legacy/handler.ts`.\n',
    'apps/web/legacy/handler.ts': 'export {};\n',
    'apps/api/AGENTS.md': '# Api\n',
    'apps/api/legacy/AGENTS.md': '# Old api\n\nRun `npm test` in `apps/api/legacy/handler.ts`.\n',
    'apps/api/legacy/handler.ts': 'export {};\n',
  };
  const map = (c: EffectiveConfig): EffectiveConfig => ({
    ...c,
    apps: { web: { repo: REPO, path: 'apps/web' }, api: { repo: REPO, path: 'apps/api' } },
    policy: { ...c.policy, apps: { web: { triggers: ['schedule'] }, api: { triggers: ['schedule'] } } },
  });

  it('web proposes its own orphan only, never the other app’s; api then proposes its own', async () => {
    const w = await world(FILES, ['apps/web/legacy/handler.ts', 'apps/api/legacy/handler.ts'], map);
    const web = await curateOnce(w.ctx, w.runOf('web'));
    expect(web).toMatchObject({ decision: 'proposed', path: 'apps/web/legacy/AGENTS.md' });
    const [pr] = await w.curatorPrs();
    expect(pr?.files).toEqual(['apps/web/legacy/AGENTS.md']);
    await w.f.closePr(REPO, pr?.number as number);

    // web again: its only proposal was declined; its root AGENTS.md is a fixed file (never an
    // orphan to remove); api's file is never web's to propose.
    expect(await curateOnce(w.ctx, w.runOf('web'))).toEqual({ decision: 'idle', reason: 'declined' });
    const api = await curateOnce(w.ctx, w.runOf('api'));
    expect(api).toMatchObject({ decision: 'proposed', path: 'apps/api/legacy/AGENTS.md' });
  });

  it('an app root’s context folder is curated (it is context there, not under another root)', async () => {
    const files = {
      'apps/web/AGENTS.md': '# Web\n',
      'apps/web/context/legacy.md': '# Legacy\n\nRun `npm test` in `apps/web/legacy/handler.ts`.\n',
      'apps/web/legacy/handler.ts': 'export {};\n',
      'apps/api/AGENTS.md': '# Api\n',
    };
    const w = await world(files, ['apps/web/legacy/handler.ts'], map);
    const out = await curateOnce(w.ctx, w.runOf('web'));
    expect(out).toMatchObject({ decision: 'proposed', path: 'apps/web/context/legacy.md' });
  });
});
