// AU-8 (issue 14): a run on an app with attached skills receives their text in its step's kit text
// (the real store, the seams fakes); a run on another app does not; a core skill the locked pack
// lacks refuses the start. Absent: the build kit text is the pack's own, unchanged.
import type { EffectiveAppSkill } from '@asf/api';
import type { LaunchInput } from '@asf/seams';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasDatabase, makeWorld, queuedRun, type World } from '../run/testing/env.js';
import { APP_SKILLS_HEADING } from './app-skills.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

const BODY = '# Rust errors\n\nReturn thiserror enums; never unwrap in library code.\n';
const LOCAL: EffectiveAppSkill = {
  ref: 'rust-errors',
  source: 'local',
  path: '.factory/skills/rust-errors/SKILL.md',
  body: BODY,
};

describe.skipIf(!hasDatabase)('AU-8: the build step’s kit text carries the app’s skills', () => {
  async function buildLaunch(
    edit: (apps: Record<string, { skills?: EffectiveAppSkill[] }>) => void,
    // Autonomy AU-4: the core pack now ships `core:review`; a locked pack without it is made here.
    withoutReview = false,
  ): Promise<LaunchInput | undefined> {
    w = await makeWorld('appskills');
    if (withoutReview) {
      const source = w.packSource;
      const load = source.load.bind(source);
      vi.spyOn(source, 'load').mockImplementation(async (l) => {
        const pack = await load(l);
        const { review: _review, ...skills } = pack.skills;
        return { ...pack, skills };
      });
    }
    const harness = w.harness;
    const launch = harness.launch.bind(harness);
    const launches: LaunchInput[] = [];
    vi.spyOn(harness, 'launch').mockImplementation((i) => {
      launches.push(i);
      return launch(i);
    });
    const cfg = w.applied.config;
    if (!cfg) throw new Error('no config');
    edit(cfg.apps as Record<string, { skills?: EffectiveAppSkill[] }>);
    await queuedRun(w);
    await w.run.worker.tick();
    return launches.find((l) => l.kind === 'build');
  }

  it('absent: no app skills in the kit text', async () => {
    const build = await buildLaunch(() => {});
    expect(build?.kitText).toBeTruthy();
    expect(build?.kitText).not.toContain(APP_SKILLS_HEADING);
  });

  it('the run’s app lists a local skill: its text follows the kit', async () => {
    const build = await buildLaunch((apps) => {
      const app = apps['my-app'];
      if (app) app.skills = [LOCAL];
    });
    expect(build?.kitText).toContain(APP_SKILLS_HEADING);
    expect(build?.kitText).toContain(BODY.trim());
  });

  it('fail closed: a core skill the locked pack does not ship starts no build step', async () => {
    const build = await buildLaunch((apps) => {
      const app = apps['my-app'];
      // `core:review` (AU-4) is not in this locked pack.
      if (app) app.skills = [{ ref: 'core:review', source: 'pack', alias: 'core', name: 'review' }];
    }, true);
    expect(build).toBeUndefined();
  });

  it('another app lists it: this run receives nothing', async () => {
    const build = await buildLaunch((apps) => {
      // A second app (no run of its own) listing the skill: only the run's own app counts.
      const mine = apps['my-app'] as Record<string, unknown>;
      (apps as Record<string, unknown>).other = { ...mine, triggers: [], skills: [LOCAL] };
    });
    expect(build?.kitText).toBeTruthy();
    expect(build?.kitText).not.toContain(BODY.trim());
  });
});
