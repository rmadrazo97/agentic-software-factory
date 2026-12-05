// Autonomy AU-4 and AU-6 in the executor, on the real store and the seams fakes:
// - AU-6: every build and fix step's kit text ends with the pack's never-weaken-a-check rule
//   (`CorePack.autonomy.checksRule`); the pack's own kit text is unchanged (the X-1 snapshot).
// - AU-4: the review agent's step is of the verify kind, with the locked pack's review kit, verify's
//   stdin sentence and the review verdict's output schema. A locked pack without the review kit, or
//   any other kind, is refused before a sandbox is asked for (`preflight: no-kit-text`).
import { type EffectiveAppSkill, reviewAgentOutputJsonSchema, type VerifyInput, VerifyInputSchema } from '@asf/api';
import { corePack } from '@asf/pack-core';
import type { LaunchInput } from '@asf/seams';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StartRefused } from '../context.js';
import { briefInput } from '../review/steps.js';
import { APP_SKILLS_HEADING } from '../skills/app-skills.js';
import { withChecksRule } from './raise-launch.js';
import { BRIEF, hasDatabase, makeWorld, queuedRun, type World } from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

describe.skipIf(!hasDatabase)('autonomy: the kit text of a run’s steps', () => {
  let launches: LaunchInput[] = [];

  async function built(opts: { stripAutonomy?: boolean } = {}) {
    w = await makeWorld('au_kit');
    const world = w;
    if (opts.stripAutonomy) {
      const load = world.packSource.load.bind(world.packSource);
      vi.spyOn(world.packSource, 'load').mockImplementation(async (l) => {
        const { autonomy: _drop, ...rest } = await load(l);
        return rest;
      });
    }
    const launch = world.harness.launch.bind(world.harness);
    launches = [];
    vi.spyOn(world.harness, 'launch').mockImplementation((i) => {
      launches.push(i);
      return launch(i);
    });
    const { item, run } = await queuedRun(world);
    await world.run.worker.tick();
    const after = await world.store.getRun(run.id);
    expect(after).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    return { item, run: after ?? run };
  }

  function reviewInput(key: string, base: string, head: string): VerifyInput {
    return VerifyInputSchema.parse({
      kind: 'verify',
      key,
      brief: briefInput(BRIEF),
      baseSha: base,
      headSha: head,
      diff: '',
      diffTruncated: false,
      checks: [],
    });
  }

  it('AU-6: the build step’s kit text ends with the never-weaken-a-check rule', async () => {
    await built();
    const rule = corePack.autonomy?.checksRule;
    expect(rule).toContain('Never weaken a check');
    const build = launches.find((l) => l.kind === 'build');
    expect(build?.kitText.endsWith(rule as string)).toBe(true);
    // Appended by the service, never in the pack's own kit text (X-1 snapshot unchanged).
    expect(corePack.kitText.build).not.toContain('Never weaken a check');
    expect(corePack.kitText.fix).not.toContain('Never weaken a check');
  });

  it('AU-6: a locked pack without the rule adds nothing', async () => {
    await built({ stripAutonomy: true });
    const build = launches.find((l) => l.kind === 'build');
    expect(build?.kitText).not.toContain('Never weaken a check');
  });

  it('AU-4: the review agent’s step: verify kind, the review kit, verify’s stdin, the verdict schema', async () => {
    const { item, run } = await built();
    const world = w as World;
    const head = run.headSha as string;
    await world.ctx.steps
      .runStep({
        kind: 'verify',
        reviewAgent: true,
        runId: run.id,
        workItemId: item.id,
        stdinText: 'ignored for a run',
        input: reviewInput(item.key, run.appCommit, head),
        checkout: { repo: world.repo, commit: head },
        budgetMs: 600_000,
      })
      .catch(() => undefined);
    const review = launches.at(-1);
    expect(review?.kind).toBe('verify');
    expect(review?.kitText).toBe(corePack.autonomy?.review?.kitText);
    expect(review?.kitText).toContain('You are an independent code reviewer.');
    expect(review?.kitText).not.toContain('Never weaken a check');
    expect(review?.stdinText).toBe(corePack.stdin.verify);
    expect(review?.outputSchema).toEqual(reviewAgentOutputJsonSchema());
  });

  it('AU-4: refused (preflight no-kit-text) without the review kit', async () => {
    const { item, run } = await built({ stripAutonomy: true });
    const world = w as World;
    const head = run.headSha as string;
    const before = launches.length;
    const err = await world.ctx.steps
      .runStep({
        kind: 'verify',
        reviewAgent: true,
        runId: run.id,
        workItemId: item.id,
        stdinText: 'x',
        input: reviewInput(item.key, run.appCommit, head),
        checkout: { repo: world.repo, commit: head },
        budgetMs: 600_000,
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StartRefused);
    expect(err).toMatchObject({ check: 'preflight', rules: ['no-kit-text'] });
    expect(launches.length).toBe(before);
  });

  it('AU-4: a review agent step of another kind is refused before any launch', async () => {
    const { item, run } = await built();
    const world = w as World;
    const before = launches.length;
    const err = await world.ctx.steps
      .runStep({
        kind: 'fix',
        reviewAgent: true,
        runId: run.id,
        workItemId: item.id,
        stdinText: 'x',
        input: reviewInput(item.key, run.appCommit, run.headSha as string),
        checkout: { repo: world.repo, commit: run.headSha as string },
        budgetMs: 600_000,
      })
      .catch((e: unknown) => e);
    // The step input check refuses it first; the executor's own check (`no-kit-text`) is behind it.
    expect(err).toBeInstanceOf(Error);
    expect(launches.length).toBe(before);
  });
});

describe('AU-6: withChecksRule (build and fix kit text)', () => {
  it('appends the pack’s rule after the kit text; a pack without it adds nothing', () => {
    expect(withChecksRule('kit', { autonomy: { checksRule: '## Never weaken a check\n' } })).toBe(
      'kit\n\n## Never weaken a check\n',
    );
    expect(withChecksRule('kit\n', { autonomy: { checksRule: 'R\n' } })).toBe('kit\n\nR\n');
    expect(withChecksRule('kit', {})).toBe('kit');
    expect(withChecksRule('kit', { autonomy: {} })).toBe('kit');
  });
});

describe.skipIf(!hasDatabase)('AU-4 with AU-8: the app’s skills reach the review agent', () => {
  const BODY = '# Rust errors\n\nReturn thiserror enums; never unwrap in library code.\n';
  const LOCAL: EffectiveAppSkill = {
    ref: 'rust-errors',
    source: 'local',
    path: '.factory/skills/rust-errors/SKILL.md',
    body: BODY,
  };

  async function reviewLaunch(skills: EffectiveAppSkill[]): Promise<LaunchInput | undefined> {
    w = await makeWorld('au_kit_skills');
    const world = w;
    const launches: LaunchInput[] = [];
    const launch = world.harness.launch.bind(world.harness);
    vi.spyOn(world.harness, 'launch').mockImplementation((i) => {
      launches.push(i);
      return launch(i);
    });
    const cfg = world.applied.config;
    if (!cfg) throw new Error('no config');
    const app = (cfg.apps as Record<string, { skills?: EffectiveAppSkill[] }>)['my-app'];
    if (app) app.skills = skills;
    const { item, run } = await queuedRun(world);
    await world.run.worker.tick();
    const after = (await world.store.getRun(run.id)) ?? run;
    const head = after.headSha as string;
    await world.ctx.steps
      .runStep({
        kind: 'verify',
        reviewAgent: true,
        runId: run.id,
        workItemId: item.id,
        stdinText: 'x',
        input: VerifyInputSchema.parse({
          kind: 'verify',
          key: item.key,
          brief: briefInput(BRIEF),
          baseSha: after.appCommit,
          headSha: head,
          diff: '',
          diffTruncated: false,
          checks: [],
        }),
        checkout: { repo: world.repo, commit: head },
        budgetMs: 600_000,
      })
      .catch(() => undefined);
    const last = launches.at(-1);
    return last?.kind === 'verify' ? last : undefined;
  }

  it('a local skill the app attaches follows the review kit', async () => {
    const review = await reviewLaunch([LOCAL]);
    expect(review?.kitText.startsWith(corePack.autonomy?.review?.kitText as string)).toBe(true);
    expect(review?.kitText).toContain(APP_SKILLS_HEADING);
    expect(review?.kitText).toContain(BODY.trim());
  });

  it('core:review attached to the app adds nothing (the review kit carries it)', async () => {
    const review = await reviewLaunch([{ ref: 'core:review', source: 'pack', alias: 'core', name: 'review' }]);
    expect(review?.kitText).toBe(corePack.autonomy?.review?.kitText);
  });
});
