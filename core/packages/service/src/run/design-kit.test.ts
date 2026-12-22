// NP-D3 (new-product spec §2.2 "Steps", acceptance 11) on the fakes and the real store: a run's
// `build` step gets the requester's design read-only in its kit folder beside the worktree (never
// in the worktree), with the fixed data line in its kit text; with no design, nothing changes.
import type { DraftBrief, StoredVisual, VisualStore } from '@asf/api';
import { readTar, tarFromEntries } from '@asf/seams';
import { FAKE_CLAUDE_CRITERION } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { DESIGN_DATA_LINE } from '../visuals/design.js';
import { hasDatabase, makeWorld, queuedRun, type World } from './testing/env.js';

const PAGE = '<!doctype html><html><body><p>My invoice page</p></body></html>';
const VISUAL_PIN = {
  alias: 'visual' as const,
  git: 'https://github.com/asf-packs/visual',
  ref: 'v0.1.0',
  commit: 'e'.repeat(40),
  contentHash: `sha256:${'f'.repeat(64)}`,
};
const SPEC_BRIEF: DraftBrief = {
  route: 'spec',
  title: 'Design the invoice page',
  intent: 'Settle the invoice page first.',
  acceptance: [FAKE_CLAUDE_CRITERION],
  questions: [],
};

/** The world's applied configuration with the visual pack pinned (the design's switch). */
function pinVisual(world: World): void {
  const c = world.applied.config;
  if (c) world.applied.config = { ...c, addOnPacks: { ...c.addOnPacks, visual: VISUAL_PIN } };
}

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

/** Every `putFiles` into the microVM: its folder, and each file's path, mode and text. */
function recordPuts(world: World): { destRel: string; files: { path: string; mode: number; text: string }[] }[] {
  const puts: { destRel: string; files: { path: string; mode: number; text: string }[] }[] = [];
  const put = world.sandbox.putFiles.bind(world.sandbox);
  world.sandbox.putFiles = async (h, tar, destRel) => {
    const entries = await readTar(tar);
    puts.push({
      destRel,
      files: entries.map((e) => ({
        path: e.path,
        mode: e.type === 'file' ? (e.mode ?? 0) : 0,
        text: e.type === 'file' ? e.content.toString('utf8') : '',
      })),
    });
    return put(h, tarFromEntries(entries), destRel);
  };
  return puts;
}

/** The kit text of every launch. */
function recordKits(world: World): string[] {
  const kits: string[] = [];
  const launch = world.harness.launch.bind(world.harness);
  world.harness.launch = (i) => {
    kits.push(i.kitText);
    return launch(i);
  };
  return kits;
}

function designStore(workItemId: () => string, body = PAGE): VisualStore {
  return {
    put: async () => undefined,
    list: async (id: string): Promise<StoredVisual[]> =>
      id === workItemId()
        ? [{ name: 'design', kind: 'html', stepKind: 'triage', bytes: body.length, createdAt: 'x', body }]
        : [],
  };
}

describe.skipIf(!hasDatabase)('NP-D3: a build step reads the design', () => {
  it('the design is a read-only file in kit/, never in the worktree; the kit names it as data', async () => {
    w = await makeWorld('npd3kit');
    pinVisual(w);
    let itemId = '';
    (w.ctx as { visuals?: VisualStore }).visuals = designStore(() => itemId);
    const puts = recordPuts(w);
    const kits = recordKits(w);
    const { item } = await queuedRun(w);
    itemId = item.id;
    await w.run.worker.tick();

    const kit = puts.filter((p) => p.destRel === 'kit');
    expect(kit.flatMap((p) => p.files.map((f) => [f.path, f.mode, f.text]))).toEqual([
      ['design/design.html', 0o444, PAGE],
    ]);
    for (const p of puts.filter((x) => x.destRel !== 'kit')) {
      expect(p.files.map((f) => f.path)).not.toContain('design/design.html');
      expect(p.files.some((f) => f.text.includes('My invoice page'))).toBe(false);
    }
    expect(kits).toHaveLength(1);
    expect(kits[0]).toContain(`${DESIGN_DATA_LINE} It is read-only in ../kit/design/design.html.`);
    expect(kits[0]).not.toContain('My invoice page');
    expect(JSON.stringify(w.log.lines)).not.toContain('My invoice page');
  }, 30_000);

  it('no design (or no visual store): no kit file and the kit text as before', async () => {
    w = await makeWorld('npd3none');
    pinVisual(w);
    const puts = recordPuts(w);
    const kits = recordKits(w);
    await queuedRun(w);
    await w.run.worker.tick();
    expect(puts.filter((p) => p.destRel === 'kit')).toEqual([]);
    expect(kits[0]).not.toContain(DESIGN_DATA_LINE);
  }, 30_000);

  it('a design that breaks a rule on the way back is left out; the step runs as before', async () => {
    w = await makeWorld('npd3bad');
    pinVisual(w);
    let itemId = '';
    (w.ctx as { visuals?: VisualStore }).visuals = designStore(() => itemId, '<p>x</p><script>alert(1)</script>');
    const puts = recordPuts(w);
    const kits = recordKits(w);
    const { item, run } = await queuedRun(w);
    itemId = item.id;
    await w.run.worker.tick();
    expect(puts.filter((p) => p.destRel === 'kit')).toEqual([]);
    expect(kits[0]).not.toContain(DESIGN_DATA_LINE);
    expect(w.log.lines.filter((l) => l.event === 'design.left_out').map((l) => l.fields)).toEqual([
      { run: run.id, why: 'design-html-script' },
    ]);
  }, 30_000);

  it('a spec step gets the same file and line', async () => {
    w = await makeWorld('npd3spec');
    pinVisual(w);
    let itemId = '';
    (w.ctx as { visuals?: VisualStore }).visuals = designStore(() => itemId);
    const puts = recordPuts(w);
    const kits = recordKits(w);
    const { item } = await queuedRun(w, SPEC_BRIEF);
    itemId = item.id;
    await w.run.worker.tick();
    const steps = await w.store.listSteps({ workItemId: item.id });
    expect(steps[0]?.kind).toBe('spec');
    expect(puts.filter((p) => p.destRel === 'kit').flatMap((p) => p.files.map((f) => [f.path, f.mode]))).toEqual([
      ['design/design.html', 0o444],
    ]);
    expect(kits[0]).toContain(`${DESIGN_DATA_LINE} It is read-only in ../kit/design/design.html.`);
  }, 30_000);

  it('with the visual pack unpinned, no step reads a design (the store is not asked)', async () => {
    w = await makeWorld('npd3off');
    let asked = 0;
    let itemId = '';
    const inner = designStore(() => itemId);
    (w.ctx as { visuals?: VisualStore }).visuals = {
      ...inner,
      list: async (id) => {
        asked++;
        return inner.list(id);
      },
    };
    const puts = recordPuts(w);
    const kits = recordKits(w);
    const { item } = await queuedRun(w);
    itemId = item.id;
    await w.run.worker.tick();
    expect(asked).toBe(0);
    expect(puts.filter((p) => p.destRel === 'kit')).toEqual([]);
    expect(kits[0]).not.toContain(DESIGN_DATA_LINE);
  }, 30_000);
});
