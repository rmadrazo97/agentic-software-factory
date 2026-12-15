// The offer of `learned` to a build step (medium memory, DESIGN §4b): only when the locked pack's own
// text explains the field. Offered, the agent's schema has it and the publish is handed the lines;
// not offered, the schema is today's and lines the agent sends anyway are dropped, never failing the
// report. An app's attached skill that quotes the line does not offer it. Real executor and worker, the stub publisher.
import { type EffectiveAppSkill, FIELD_LABELS, stepOutputJsonSchema } from '@asf/api';
import { corePack } from '@asf/pack-core';
import type { LaunchInput } from '@asf/seams';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasDatabase, makeWorld, queuedRun, type World } from './testing/env.js';

const LEARNED = ['Tests run with go test ./... from the repo root.'];
const REPORT = { summary: 'Added the flag.', testsRun: [{ command: 'go test ./...', passed: true }], learned: LEARNED };

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

const without = (t: string) => t.replace(FIELD_LABELS.learned, 'An older line.');

describe.skipIf(!hasDatabase)('build: the offer of learned', () => {
  /** One build; `kit`: how the locked pack's build and fix texts are changed; `skills`: the app's. */
  async function build(tag: string, kit: (text: string) => string, skills: EffectiveAppSkill[] = []) {
    w = await makeWorld(tag);
    const world = w;
    const load = world.packSource.load.bind(world.packSource);
    vi.spyOn(world.packSource, 'load').mockImplementation(async (l) => {
      const pack = await load(l);
      return {
        ...pack,
        kitText: { ...pack.kitText, build: kit(pack.kitText.build), fix: kit(pack.kitText.fix) },
      } as typeof pack;
    });
    const cfg = world.applied.config;
    if (!cfg) throw new Error('no config');
    const app = (cfg.apps as Record<string, { skills?: EffectiveAppSkill[] }>)['my-app'];
    if (app && skills.length > 0) app.skills = skills;
    const launches: LaunchInput[] = [];
    const launch = world.harness.launch.bind(world.harness);
    vi.spyOn(world.harness, 'launch').mockImplementation((i) => {
      launches.push(i);
      return launch(i);
    });
    world.harness.setScript({ behaviour: 'edit', outputs: { build: REPORT } });
    const { run } = await queuedRun(world);
    await world.run.worker.tick();
    const launched = launches.find((l) => l.kind === 'build');
    if (!launched) throw new Error('no build launch');
    return { run: await world.store.getRun(run.id), launched, published: world.publisher.published };
  }

  it('the shipped core pack explains it: the schema has the field and the publish gets the lines', async () => {
    expect(corePack.kitText.build).toContain(FIELD_LABELS.learned);
    expect(corePack.kitText.fix).toContain(FIELD_LABELS.learned);
    const b = await build('learned_on', (t) => t);
    expect(b.launched.outputSchema).toEqual(stepOutputJsonSchema('build', { learned: true }));
    expect(b.published[0]?.extras?.report?.learned).toEqual(LEARNED);
    expect(b.run).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  });

  it('a locked pack without the line: today’s schema, and lines sent anyway are dropped, not the report', async () => {
    const b = await build('learned_off', without);
    expect(b.launched.kitText).not.toContain(FIELD_LABELS.learned);
    expect(b.launched.outputSchema).toEqual(stepOutputJsonSchema('build'));
    expect(b.published[0]?.extras?.report).toMatchObject({ summary: REPORT.summary });
    expect(b.published[0]?.extras?.report).not.toHaveProperty('learned');
    expect(b.run).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  });

  it('an app’s attached skill that quotes the line does not offer it', async () => {
    const skill: EffectiveAppSkill = {
      ref: 'notes-please',
      source: 'local',
      path: '.factory/skills/notes-please/SKILL.md',
      body: `# Notes\n\n- ${FIELD_LABELS.learned}\n`,
    };
    const b = await build('learned_skill', without, [skill]);
    expect(b.launched.kitText).toContain(FIELD_LABELS.learned);
    expect(b.launched.outputSchema).toEqual(stepOutputJsonSchema('build'));
    expect(b.published[0]?.extras?.report).not.toHaveProperty('learned');
  });
});
