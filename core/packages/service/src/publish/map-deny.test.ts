// Fix round `fix-map-cur`: the checkout and publish read `dataBoundaries.deny` as the docs and
// validate say once apps have roots (security review w23 finding 1), and a read that no publish
// follows (a reader mount) never replaces the saved deny list or app view of `repo@commit`
// (correctness review w23 finding 6; invariant 10: a path left out of the checkout is never read
// as deleted).
import type { EffectiveConfig } from '@asf/api';
import { readTar, type TarEntry, tarFromEntries } from '@asf/seams';
import { afterEach, describe, expect, it } from 'vitest';
import { loadMap } from '../mounts.js';
import { type Env, file, REPO, setup } from './testing/helpers.js';

// Apply loads the MAP module for a version that sets a MAP field (inv-X-2); these tests set one.
await loadMap();

let env: Env | null = null;
afterEach(async () => {
  await env?.cleanup();
  env = null;
});

/** `my-app` rooted at `apps/web`; `admin` at `apps/admin`, granting nobody the read. */
function rooted(c: EffectiveConfig, deny: string[]): EffectiveConfig {
  return {
    ...c,
    apps: { 'my-app': { repo: REPO, path: 'apps/web' }, admin: { repo: REPO, path: 'apps/admin' } },
    policy: {
      ...c.policy,
      apps: { 'my-app': { triggers: ['request'] }, admin: { triggers: ['request'] } },
      deny,
    },
  };
}

async function own(e: Env, extra: { remember?: boolean; apps?: string[]; deny?: string[] } = {}) {
  const r = e.run();
  const tar = await e.publisher.checkout({
    repo: REPO,
    commit: r.headSha ?? r.appCommit,
    deny: extra.deny ?? e.config.current?.policy.deny ?? [],
    apps: extra.apps ?? ['my-app'],
    ...(extra.remember === false ? { remember: false } : {}),
  });
  return new Map((await readTar(tar)).map((x): [string, TarEntry] => [x.path, x]));
}

const FILES = {
  'apps/web/src/a.ts': 'a\n',
  'apps/web/config/secrets/prod.env': 'TOKEN=web\n',
  'apps/web/config/app.yaml': 'x: 1\n',
  'config/secrets/root.env': 'TOKEN=root\n',
  'apps/admin/src/admin.ts': 'admin\n',
  'package.json': '{}\n',
};

describe('deny with app roots: app-relative, and still as written', () => {
  it('an app-relative deny entry is left out of the checkout, kept at export, refused as a change', async () => {
    const e = await setup({ files: FILES, deny: [] });
    env = e;
    e.config.current = rooted(e.config.current as EffectiveConfig, ['config/secrets/**']);
    const files = await own(e);
    expect(files.has('apps/web/config/secrets/prod.env')).toBe(false); // the docs' reading
    expect(files.has('config/secrets/root.env')).toBe(false); // the v0.1 reading still holds
    expect(files.has('apps/web/config/app.yaml')).toBe(true);
    expect(files.has('apps/admin/src/admin.ts')).toBe(false); // another app's root

    files.set('apps/web/src/a.ts', file('apps/web/src/a.ts', 'b\n'));
    const r = await e.publisher.publishStep(e.runId, e.newStep(), tarFromEntries([...files.values()]));
    expect(r.kind).toBe('published');
    expect(await e.headFile('apps/web/config/secrets/prod.env')).toBe('TOKEN=web\n');
    expect(await e.headFile('apps/web/src/a.ts')).toBe('b\n');

    const again = await own(e);
    again.set('apps/web/config/secrets/new.env', file('apps/web/config/secrets/new.env', 'X=1\n'));
    const refused = await e.publisher.publishStep(e.runId, e.newStep(), tarFromEntries([...again.values()]));
    expect(refused).toMatchObject({ kind: 'refused', check: 'forbidden-path' });
  });
});

describe('a read no publish follows leaves the saved view and deny list alone', () => {
  it('deny: a later remember:false checkout with a narrower list does not let export delete', async () => {
    const e = await setup({ files: { 'a.txt': 'a\n', 'private/x': 'x\n' }, deny: ['private/**'] });
    env = e;
    const files = await e.checkout();
    expect(files.has('private/x')).toBe(false);
    // A reader-mount style read of the same repo@commit under a narrower list (no publish follows).
    const read = await own(e, { deny: [], apps: [], remember: false });
    expect(read.has('private/x')).toBe(true);
    const cfg = e.config.current as EffectiveConfig;
    e.config.current = { ...cfg, policy: { ...cfg.policy, deny: [] } };
    files.set('a.txt', file('a.txt', 'b\n'));
    const r = await e.publisher.publishStep(e.runId, e.newStep(), tarFromEntries([...files.values()]));
    expect(r.kind).toBe('published');
    expect(await e.headFile('private/x')).toBe('x\n');
  });

  it('view: a reader-mount read of the run’s repo keeps the run’s app view for export', async () => {
    const e = await setup({ files: FILES, deny: [] });
    env = e;
    e.config.current = rooted(e.config.current as EffectiveConfig, []);
    const files = await own(e);
    expect(files.has('apps/admin/src/admin.ts')).toBe(false);
    // Another run's reader mount reads this repo at the same commit (no app view, not remembered).
    await own(e, { apps: [], remember: false });
    // The config moves on before the publish: admin grants the read now (today's view keeps less).
    const cfg = e.config.current as EffectiveConfig;
    e.config.current = {
      ...cfg,
      policy: { ...cfg.policy, apps: { ...cfg.policy.apps, admin: { triggers: ['request'], readers: ['my-app'] } } },
    };
    files.set('apps/web/src/a.ts', file('apps/web/src/a.ts', 'c\n'));
    const r = await e.publisher.publishStep(e.runId, e.newStep(), tarFromEntries([...files.values()]));
    expect(r.kind).toBe('published');
    expect(await e.headFile('apps/admin/src/admin.ts')).toBe('admin\n');
  });
});

describe('a write-scope step of one app in a two-app monorepo (the worker’s pre-check reads this view)', () => {
  async function onboarding(): Promise<Env> {
    const e = await setup({ files: FILES, deny: [], route: 'onboard', onboardRepo: REPO });
    env = e;
    e.config.current = rooted(e.config.current as EffectiveConfig, []);
    return e;
  }

  it('an onboard step of my-app publishes its AGENTS.md; admin’s root is kept, not read as deleted', async () => {
    const e = await onboarding();
    const files = await own(e);
    expect(files.has('apps/admin/src/admin.ts')).toBe(false);
    files.set('apps/web/AGENTS.md', file('apps/web/AGENTS.md', '# Web\n'));
    const r = await e.publisher.publishStep(e.runId, e.newStep('onboard'), tarFromEntries([...files.values()]));
    expect(r).toMatchObject({ kind: 'published', changedPaths: ['apps/web/AGENTS.md'] });
    expect(await e.headFile('apps/admin/src/admin.ts')).toBe('admin\n');
  });

  it('a real deletion outside the scope is still refused (forbidden-path), in the app’s own root', async () => {
    const e = await onboarding();
    const files = await own(e);
    files.set('apps/web/AGENTS.md', file('apps/web/AGENTS.md', '# Web\n'));
    files.delete('apps/web/src/a.ts');
    const r = await e.publisher.publishStep(e.runId, e.newStep('onboard'), tarFromEntries([...files.values()]));
    expect(r).toMatchObject({ kind: 'refused', check: 'forbidden-path', paths: ['apps/web/src/a.ts'] });
    expect(e.run().headSha).toBeNull();
  });
});
