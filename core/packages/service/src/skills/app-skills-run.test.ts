// AU-8 (issue 14): a run on an app with attached skills receives their text in its step's kit text
// (the real store, the seams fakes); a run on another app does not; a core skill the locked pack
// lacks refuses the start. Absent: the build kit text is the pack's own, unchanged.
// Issue 14: a `security:<skill>` reaches the build step through the real `LockedPackSource` (a
// FakeForge pack repo, the real loader); one the pinned pack lacks refuses the start.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EffectiveAppSkill, LockedPack } from '@asf/api';
import type { LaunchInput } from '@asf/seams';
import { loadAddOnPack, spec } from '@asf/spec';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPackSource, readPackTree } from '../packs/index.js';
import { hasDatabase, makeWorld, queuedRun, type World } from '../run/testing/env.js';
import { APP_SKILL_START_RULE, APP_SKILLS_HEADING } from './app-skills.js';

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

// ---- Issue 14: an add-on pack skill through the real executor and the real `LockedPackSource` ----

const SECURITY_DIR = fileURLToPath(new URL('../../../../../packs/security/', import.meta.url));
/** The shipped security pack's `pack.yaml`, agents and skills (what `loadAddOnPack` reads). */
function securityPackFiles(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const rel = relative(SECURITY_DIR, p).split('\\').join('/');
        if (rel === 'pack.yaml' || rel.startsWith('agents/') || rel.startsWith('skills/'))
          out[rel] = readFileSync(p, 'utf8');
      }
    }
  };
  walk(SECURITY_DIR);
  return out;
}

describe.skipIf(!hasDatabase)('issue 14: a security pack skill reaches the build step (real pack source)', () => {
  const PACK_REPO = { owner: 'asf-packs', name: 'security' };

  /** Pins the security pack (a FakeForge pack repo, the real loader) and attaches `ref` to my-app. */
  async function securityLaunch(
    ref: string,
  ): Promise<{ build: LaunchInput | undefined; world: World; runId: string; loads: unknown[][] }> {
    const world = await makeWorld('appskills_sec');
    w = world;
    const { commit } = await world.forge.addPackRepo(PACK_REPO, securityPackFiles(), 'v0.1.0');
    const { gitDir } = await world.forge.mirror(PACK_REPO);
    const tree = await readPackTree(gitDir, commit);
    const lock: LockedPack<'security'> = {
      alias: 'security',
      git: 'https://github.com/asf-packs/security',
      ref: 'v0.1.0',
      commit,
      contentHash: spec.treeHash(tree.entries),
    };
    const real = createPackSource({
      forge: world.forge,
      treeHash: (e) => spec.treeHash(e),
      loadPack: () => {
        throw new Error('the core pack comes from the world');
      },
      loadAddOn: (i) => loadAddOnPack('security', { files: i.files, lock: i.lock }),
      packsAllow: () => undefined,
    });
    const loads: unknown[][] = [];
    Object.assign(world.packSource, {
      loadSecurity: (l: LockedPack<'security'>, allow?: readonly string[]) => {
        loads.push([l, allow]);
        return real.loadSecurity(l, allow);
      },
    });
    const launches: LaunchInput[] = [];
    const launch = world.harness.launch.bind(world.harness);
    vi.spyOn(world.harness, 'launch').mockImplementation((i) => {
      launches.push(i);
      return launch(i);
    });
    const cfg = world.applied.config;
    if (!cfg) throw new Error('no config');
    world.applied.config = { ...cfg, addOnPacks: { security: lock } };
    const app = world.applied.config.apps['my-app'];
    const name = ref.slice('security:'.length);
    if (app) app.skills = [LOCAL, { ref, source: 'pack', alias: 'security', name }];
    const { run } = await queuedRun(world);
    await world.run.worker.tick();
    return { build: launches.find((l) => l.kind === 'build'), world, runId: run.id, loads };
  }

  it('pinned and shipped: its text follows the kit, after the local skill', async () => {
    const { build, loads } = await securityLaunch('security:script-audit');
    // Loaded through the real pack source: its lock entry, the configuration's packs.allow.
    expect(loads.length).toBeGreaterThan(0);
    expect(loads[0]?.[0]).toMatchObject({ alias: 'security', ref: 'v0.1.0' });
    const body = securityPackFiles()['skills/script-audit/SKILL.md']?.split('\n---\n')[1]?.trim() ?? '';
    expect(body.length).toBeGreaterThan(0);
    expect(build?.kitText).toContain('## Skill security:script-audit');
    expect(build?.kitText).toContain(body.split('\n')[0]);
    expect(build?.kitText?.indexOf(BODY.trim())).toBeLessThan(
      build?.kitText?.indexOf('## Skill security:script-audit') ?? -1,
    );
  });

  it('pinned but the pack lacks the skill: no build step, the run refused with preflight: app-skill', async () => {
    const { build, world, runId, loads } = await securityLaunch('security:scna');
    expect(build).toBeUndefined();
    expect(loads.length).toBeGreaterThan(0);
    expect(await world.store.getRun(runId)).toMatchObject({ state: 'failed', reason: 'preflight' });
    const refused = (await world.store.listLog({ runId, limit: 1000 }))
      .filter((e) => e.event === 'run.start_refused')
      .map((e) => e.data);
    expect(refused).toEqual([{ check: 'preflight', rules: [APP_SKILL_START_RULE] }]);
  });
});
