// The offer of `assumptions` to a triage step: only when the pack text the step starts with explains
// the field, whatever else joins the kit, and the result says what was offered, so the draft is read
// the same way even when the pack changes while the step runs. Real executor, made-up pack texts.
import {
  type AddOnPackContents,
  type CorePack,
  type DraftBrief,
  FIELD_LABELS,
  stepOutputJsonSchema,
  withClassification,
} from '@asf/api';
import type { LaunchInput } from '@asf/seams';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { triageOutcome } from '../intake/triage.js';
import { doorItem } from '../items/testing/door-item.js';
import { hasDatabase, makeWorld, OWNER_ACTOR, type World } from './testing/env.js';

const PLAIN = '# Triage\nWrite the brief.\n';
const EXPLAINED = `${PLAIN}${FIELD_LABELS.assumptions}\n`;
const DRAFT: DraftBrief = {
  route: 'direct',
  title: 'Export amounts',
  intent: 'The export lists the amounts.',
  acceptance: ['The export has an amount column'],
  questions: [],
};
const ASSUMING: DraftBrief = { ...DRAFT, assumptions: ['Amounts are in euros.'] };
const LOCK = {
  alias: 'visual' as const,
  git: 'https://github.com/asf-packs/visual',
  ref: 'v0.1.0',
  commit: 'e'.repeat(40),
  contentHash: `sha256:${'f'.repeat(64)}`,
};
/** A visual pack; `flow` is the text of its flow skill. */
const visual = (flow: string): AddOnPackContents => ({
  alias: 'visual',
  version: '0.1.0',
  agents: {},
  skills: {
    flow: { name: 'visual:flow', body: flow },
    explain: { name: 'visual:explain', body: '# Explain\n' },
  },
  source: null,
});

describe.skipIf(!hasDatabase)('triage: the offer of assumptions', () => {
  let w: World | undefined;
  afterEach(async () => {
    await w?.close();
    w = undefined;
  });

  function usePack(world: World, triage: string): void {
    const pack = world.ctx.pack;
    (world.ctx as { pack: CorePack }).pack = { ...pack, kitText: { ...pack.kitText, triage } };
  }

  /** One triage step whose agent answers `output`; `during` runs once the step is launched. */
  async function step(world: World, output: unknown, during: () => void = () => undefined) {
    const launches: LaunchInput[] = [];
    const launch = world.harness.launch.bind(world.harness);
    const spy = vi.spyOn(world.harness, 'launch').mockImplementation((i) => {
      launches.push(i);
      during();
      return launch(i);
    });
    world.harness.setScript({ behaviour: 'edit', outputs: { triage: output } });
    const item = await doorItem(world.store, {
      app: 'my-app',
      requesterId: world.config.owner.id,
      actor: OWNER_ACTOR,
    });
    const result = await world.run.steps.runStep({
      kind: 'triage',
      workItemId: item.id,
      stdinText: 'The request quotes the line. '.concat(FIELD_LABELS.assumptions),
      budgetMs: 60_000,
    });
    spy.mockRestore();
    const [launched] = launches;
    if (!launched) throw new Error('no launch');
    return { result, launched, outcome: triageOutcome(result, (s) => s) };
  }

  it('a pack text without the line: today’s schema, no flag, and the field is refused', async () => {
    w = await makeWorld('tri_as_off');
    usePack(w, PLAIN);
    const s = await step(w, ASSUMING);
    expect(s.launched.outputSchema).toEqual(stepOutputJsonSchema('triage'));
    expect(s.result).not.toHaveProperty('assumptionsOffered');
    expect(s.result.result).toMatchObject({ ok: true, structured: ASSUMING });
    expect(s.outcome).toEqual({ kind: 'failed', reason: 'harness' });
  });

  it('a pack text with the line: the schema has the field and the draft keeps it', async () => {
    w = await makeWorld('tri_as_on');
    usePack(w, EXPLAINED);
    const s = await step(w, ASSUMING);
    expect(s.launched.outputSchema).toEqual(stepOutputJsonSchema('triage', { assumptions: true }));
    expect(s.result.assumptionsOffered).toBe(true);
    expect(s.outcome).toMatchObject({ kind: 'draft', body: ASSUMING });
  });

  it('the pack changes while the step runs: the draft is read as it was offered, both ways', async () => {
    w = await makeWorld('tri_as_moved');
    const world = w;
    usePack(world, EXPLAINED);
    const back = await step(world, ASSUMING, () => usePack(world, PLAIN));
    expect(back.outcome).toMatchObject({ kind: 'draft', body: ASSUMING });
    const forward = await step(world, ASSUMING, () => usePack(world, EXPLAINED));
    expect(forward.launched.outputSchema).toEqual(stepOutputJsonSchema('triage'));
    expect(forward.outcome).toEqual({ kind: 'failed', reason: 'harness' });
  });

  it('with visuals, the classification and the explainer: every field is offered together', async () => {
    w = await makeWorld('tri_as_all');
    const cfg = w.applied.config;
    if (!cfg) throw new Error('no config');
    w.applied.config = {
      ...cfg,
      policy: { ...cfg.policy, autoMergeMaxRisk: 'low' },
      addOnPacks: { ...(cfg.addOnPacks ?? {}), visual: LOCK },
    };
    const app = w.applied.config.apps['my-app'];
    if (app) {
      app.skills = ['flow', 'explain'].map((name) => ({
        ref: `visual:${name}`,
        source: 'pack' as const,
        alias: 'visual',
        name,
      }));
    }
    const source = w.packSource as typeof w.packSource & { loadVisual?: () => Promise<AddOnPackContents> };
    source.loadVisual = async () => visual('# Flow\n');
    const fields = (s: object) => Object.keys((s as { properties: object }).properties).sort();
    const usual = fields(withClassification(stepOutputJsonSchema('triage')));

    usePack(w, EXPLAINED);
    const on = await step(w, DRAFT);
    expect(fields(on.launched.outputSchema)).toEqual([...usual, 'assumptions', 'explain', 'visuals'].sort());
    expect(on.result).toMatchObject({
      assumptionsOffered: true,
      visualsOffered: true,
      classificationOffered: true,
      explainOffered: true,
    });

    // The line in an add-on's skill is not the pack's: nothing is offered.
    usePack(w, PLAIN);
    source.loadVisual = async () => visual(`# Flow\n${FIELD_LABELS.assumptions}\n`);
    const off = await step(w, DRAFT);
    expect(off.launched.kitText).toContain(FIELD_LABELS.assumptions);
    expect(fields(off.launched.outputSchema)).toEqual([...usual, 'explain', 'visuals'].sort());
    expect(off.result).not.toHaveProperty('assumptionsOffered');
  });
});
