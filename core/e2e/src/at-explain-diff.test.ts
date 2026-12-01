// v0.4 scenario (at), plan-v0.4 §3.3: `factory explain --diff` on a `.factory/` pull request that
// lowers a lane's `maxOpenPRs`. The owner's clone of the control repo the service applies; the real
// CLI bin, local (no API call), on the person's checkout. One changed row, with both origins. The
// rows at the base equal what the service applied from the same commit.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ensureCliBuilt, factory } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { World } from './support/world.js';

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'owner',
  GIT_AUTHOR_EMAIL: 'owner@example.test',
  GIT_COMMITTER_NAME: 'owner',
  GIT_COMMITTER_EMAIL: 'owner@example.test',
};

interface Row {
  path: string;
  value: unknown;
  origin: unknown;
}

describe.skipIf(!hasDatabase)('(at) explain --diff', () => {
  let w: World;
  let clone = '';
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => {
    await w?.close();
    if (clone) await rm(clone, { recursive: true, force: true });
  });
  afterAll(dropTemplates);

  it('a pull request lowering maxOpenPRs shows one changed row with both origins', async () => {
    w = await World.create('at');
    clone = await mkdtemp(join(tmpdir(), 'asf-e2e-at-'));
    const git = (...args: string[]) => execFileSync('git', args, { cwd: clone, env: GIT_ENV, encoding: 'utf8' });
    execFileSync('git', ['clone', '--quiet', w.forge.originDir(w.repo), clone], { env: GIT_ENV });

    // At the protected head: every row, and the values equal the configuration the service applied.
    const base = await factory(w, ['explain', '--json'], '', undefined, { cwd: clone });
    expect(base.code, base.stderr).toBe(0);
    const rows = (JSON.parse(base.stdout) as { rows: Row[] }).rows;
    const applied = w.svc.ctx.factory.current();
    expect(applied).not.toBeNull();
    const row = (p: string) => rows.find((r) => r.path === p);
    expect(row('lane.maxOpenPRs')?.value).toBe(applied?.lane.maxOpenPRs);
    expect(row('runner.maxTurns')?.value).toBe(applied?.runner.maxTurns);
    expect(row('lane.maxOpenPRs')?.origin).toMatchObject({ file: '.factory/factory.yaml' });
    for (const r of rows) expect(r.origin, r.path).toBeDefined();

    // The pull request's branch lowers the lane's maxOpenPRs.
    git('checkout', '--quiet', '-b', 'factory-lower-prs');
    const file = join(clone, '.factory/factory.yaml');
    const yaml = await readFile(file, 'utf8');
    const lowered = yaml.replace('intake: core:triage, maxOpenPRs: 2', 'intake: core:triage, maxOpenPRs: 1');
    expect(lowered).not.toBe(yaml);
    await writeFile(file, lowered);
    git('commit', '--quiet', '-am', 'Lower maxOpenPRs to 1');

    const diff = await factory(w, ['explain', '--diff', 'main', '--json'], '', undefined, { cwd: clone });
    expect(diff.code, diff.stderr).toBe(0);
    const changes = (JSON.parse(diff.stdout) as { changes: { path: string; before: Row | null; after: Row | null }[] })
      .changes;
    expect(changes).toHaveLength(1);
    const line = yaml.split('\n').findIndex((l) => l.includes('intake: core:triage, maxOpenPRs: 2')) + 1;
    expect(changes[0]).toMatchObject({
      path: 'lane.maxOpenPRs',
      before: { value: 2, origin: { file: '.factory/factory.yaml', line } },
      after: { value: 1, origin: { file: '.factory/factory.yaml', line } },
    });
    // The human-readable form names both sides.
    const text = await factory(w, ['explain', '--diff', 'main'], '', undefined, { cwd: clone });
    expect(text.code).toBe(0);
    expect(text.stdout).toContain('lane.maxOpenPRs');
    expect(text.stdout).toContain(`.factory/factory.yaml:${line}`);
  }, 120_000);
});
