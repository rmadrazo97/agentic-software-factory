// Scenarios (ah), (ai), (am), plan-v0.3 §3.5 and §9, invariants 24 and 25: the pack that runs is
// the locked one, and a pack policy can only tighten.
// (ah) The pack changes under its tag and a lock names the changed tree: apply refuses it
//      (`pack.hash`; the tree itself, `pack.invalid`), the old version and its pack stay live, and
//      runs go on with them.
// (ai) A lock that disagrees with `factory.yaml`, and a pack URL outside `packs.allow`: each is
//      refused with `file:line rule fix`; the last valid version stays.
// (am) A pack policy with a lower `maxLines` tightens the tier; a looser one changes nothing.
import { formatSpecProblem, type LockedPack } from '@asf/api';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { lockFor, lockText, PACK_REPO, PACK_TAG, PACK_URL } from './support/pack.js';
import { factoryYaml, OWNER } from './support/repo.js';
import { World } from './support/world.js';

/** The owner merges a change to `.factory/` (here: a push to the protected head). */
async function pushFactory(w: World, files: Record<string, string>): Promise<string> {
  return w.forge.pushAs(w.repo, 'main', { authorId: OWNER.id, files, message: 'factory change' });
}

/** The lock the world applied. */
async function appliedLock(w: World): Promise<LockedPack> {
  const view = await w.client.config({});
  if (!view.pack) throw new Error('no pack applied');
  return {
    alias: 'core',
    git: PACK_URL,
    ref: view.pack.ref,
    commit: view.pack.commit,
    contentHash: view.pack.contentHash,
  };
}

/** A pack policy file (`policies/<name>.yaml`). */
function packPolicy(name: string, maxLines: number): Record<string, string> {
  return {
    [`policies/${name}.yaml`]: `apiVersion: asf.dev/v1alpha1
kind: Policy
metadata: { name: ${name} }
spec:
  mergeTiers: { approveMerge: { maxLines: ${maxLines} } }
`,
  };
}

/** A build that adds 12 lines: under the local policy's 200, over a pack's 5. */
const TWELVE_LINES = {
  'src/json.ts': `${Array.from({ length: 11 }, (_, i) => `export const a${i} = ${i};`).join('\n')}\n`,
};

describe.skipIf(!hasDatabase)('(ah), (ai), (am) the locked core pack', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('(ah) a tampered pack tree is refused at apply; the old version and pack stay live', async () => {
    w = await World.create('ah');
    const before = await w.client.config({});
    const old = await appliedLock(w);
    expect((await w.events()).filter((e) => e.event === 'pack.applied').map((e) => e.data)).toEqual([
      { commit: old.commit },
    ]);

    // The pack changes under its tag (one byte); a lock naming the new commit keeps the old hash.
    const { commit } = await w.forge.tamperPack(PACK_REPO, PACK_TAG);
    const head = await pushFactory(w, { '.factory/factory.lock': lockText({ ...old, commit }) });
    const view = await w.client.config({ refresh: true });
    expect(view.appliedCommit).toBe(before.appliedCommit);
    expect(view.lastFailedCommit).toBe(head);
    expect(view.problems.map((p) => p.rule)).toEqual(['pack.hash']);
    expect(view.pack).toEqual(before.pack);
    expect((await w.events()).filter((e) => e.event === 'pack.refused').map((e) => e.data)).toEqual([
      { check: 'hash' },
    ]);
    expect((await w.events()).filter((e) => e.event === 'pack.applied')).toHaveLength(1);

    // Even the honest lock of the changed tree fails: the changed byte breaks a file the loader
    // reads (`pack.invalid`). Nothing changes either way.
    const honest = await lockFor(w.forge, PACK_REPO, PACK_TAG, commit);
    await pushFactory(w, { '.factory/factory.lock': lockText(honest) });
    const again = await w.client.config({ refresh: true });
    expect(again.problems.map((p) => p.rule)).toEqual(['pack.invalid']);
    expect(again.appliedCommit).toBe(before.appliedCommit);
    expect(again.pack).toEqual(before.pack);

    // Runs go on with the applied pack.
    const { key } = await w.accepted();
    await w.tick();
    expect((await w.item(key)).run).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 120_000);

  it('(ai) a lock that disagrees with factory.yaml and a pack URL outside packs.allow are refused with file:line rule fix', async () => {
    w = await World.create('ai');
    const before = await w.client.config({});
    const old = await appliedLock(w);

    // The lock pins another ref than factory.yaml names.
    await pushFactory(w, { '.factory/factory.lock': lockText({ ...old, ref: 'v9.9.9' }) });
    const mismatch = await w.client.config({ refresh: true });
    expect(mismatch.appliedCommit).toBe(before.appliedCommit);
    const m = mismatch.problems.find((p) => p.rule === 'resolve.lock-mismatch');
    expect(m).toMatchObject({ layer: 'resolve' });
    expect(m?.file).toMatch(/^\.factory\/factory\.(yaml|lock)$/);
    expect(m?.fix.length).toBeGreaterThan(0);
    expect(formatSpecProblem(m as NonNullable<typeof m>)).toMatch(
      /^\.factory\/factory\.(yaml|lock):\d+ resolve\.lock-mismatch /,
    );

    // A pack from a repo outside packs.allow (the built-in default: the official prefix only).
    const elsewhere = 'https://github.com/someone/core';
    await pushFactory(w, {
      '.factory/factory.yaml': factoryYaml({ packUrl: elsewhere }),
      '.factory/factory.lock': lockText({ ...old, git: elsewhere }),
    });
    const outside = await w.client.config({ refresh: true });
    expect(outside.appliedCommit).toBe(before.appliedCommit);
    const n = outside.problems.find((p) => p.rule === 'resolve.pack-not-allowed');
    expect(n).toMatchObject({ file: '.factory/factory.yaml', layer: 'resolve' });
    expect(n?.line).toBeGreaterThan(0);
    expect(n?.fix.length).toBeGreaterThan(0);
    expect(outside.pack).toEqual(before.pack);
  }, 120_000);

  it('first start after v0.2: no lock, no built-in fallback; doors answer, every run stays queued on start check lock', async () => {
    w = await World.create('nolock', { noLock: true });
    const view = await w.client.config({});
    expect(view.appliedCommit).not.toBeNull();
    expect(view.pack).toBeNull();
    // Triage and the doors work; the run never starts.
    const { key } = await w.accepted();
    await w.tick();
    await w.tick();
    expect((await w.item(key)).run).toMatchObject({ state: 'queued' });
    expect(w.sandbox.of('build-or-fix')).toHaveLength(0);
    const refused = (await w.events()).filter((e) => e.event === 'run.start_refused').map((e) => e.data);
    expect(refused.length).toBeGreaterThan(0);
    expect(refused.every((d) => (d as { check: string }).check === 'lock')).toBe(true);
  }, 120_000);

  for (const [name, maxLines, tier] of [
    ['strict', 5, 'full-review'],
    ['loose', 5000, 'approve-merge'],
  ] as const) {
    it(`(am) a pack policy with maxLines ${maxLines} gives ${tier} (the local policy allows 200)`, async () => {
      w = await World.create(`am_${name}`, { packFiles: packPolicy(name, maxLines), packPolicies: [name] });
      const view = await w.client.config({});
      expect(view.problems).toEqual([]);
      expect(view.appliedCommit).not.toBeNull();
      w.sandbox.plantAfterNextEdit(TWELVE_LINES);
      const { key } = await w.accepted();
      await w.tick();
      await w.ci(key, 'success');
      await w.tick();
      expect((await w.item(key)).run).toMatchObject({ state: 'waiting', waitKind: 'review', tier });
    }, 120_000);
  }
});
