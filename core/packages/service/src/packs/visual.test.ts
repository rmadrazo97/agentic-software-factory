// AU-19: the pinned visual pack as `triage` and `spec` steps read it. Off unless pinned AND attached
// to the item's app (`apps.<app>.skills: [visual:<name>]`, AU-8): nothing is read otherwise. While
// on, the attached skills follow the kit and the output schema gains `visuals`; a pinned pack that
// does not load, or lacks an attached skill, refuses the start (fail closed).
import { type AddOnPackContents, type EffectiveConfig, stepOutputJsonSchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { PackRefused, StartRefused } from '../context.js';
import { effectiveConfig } from '../review/testing/context.js';
import { STEP_VISUAL_SKILLS, visualKitFor, visualPackOf, visualSkillsFor, withVisualSkills } from './visual.js';

const PACK: AddOnPackContents = {
  alias: 'visual',
  version: '0.1.0',
  agents: {},
  skills: {
    flow: { name: 'visual:flow', body: '# Flow\n' },
    mock: { name: 'visual:mock', body: '# Mock\n' },
    status: { name: 'visual:status', body: '# Status\n' },
  },
  source: null,
};
const LOCK = {
  alias: 'visual' as const,
  git: 'https://github.com/asf-packs/visual',
  ref: 'v0.1.0',
  commit: 'a'.repeat(40),
  contentHash: `sha256:${'b'.repeat(64)}`,
};
const base = effectiveConfig({ owner: 'o', name: 'r' }, 'c'.repeat(40));
const APP = Object.keys(base.apps)[0] as string;
const config = (o: { pinned?: boolean; refs?: string[] }): EffectiveConfig => ({
  ...base,
  apps: {
    ...base.apps,
    [APP]: {
      ...(base.apps[APP] as EffectiveConfig['apps'][string]),
      ...(o.refs
        ? {
            skills: o.refs.map((ref) =>
              ref.includes(':')
                ? {
                    ref,
                    source: 'pack' as const,
                    alias: ref.split(':')[0] as string,
                    name: ref.split(':')[1] as string,
                  }
                : { ref, source: 'local' as const, path: `.factory/skills/${ref}/SKILL.md`, body: '# x\n' },
            ),
          }
        : {}),
    },
  },
  ...(o.pinned ? { addOnPacks: { visual: LOCK } } : {}),
});
const source = (calls: { n: number }, fail = false) => ({
  loadVisual: async () => {
    calls.n += 1;
    if (fail) throw new PackRefused('hash');
    return PACK;
  },
});

describe('attachment', () => {
  it('pinned but not listed by the app: nothing (pinning alone attaches nothing)', () => {
    expect(visualSkillsFor(config({ pinned: true }), APP)).toEqual([]);
    expect(visualSkillsFor(config({ pinned: true, refs: ['rust-errors'] }), APP)).toEqual([]);
  });

  it('listed but not pinned: nothing', () => {
    expect(visualSkillsFor(config({ refs: ['visual:flow'] }), APP)).toEqual([]);
  });

  it('pinned and listed: the listed skills, in the pack’s order; an unknown app gets none', () => {
    const c = config({ pinned: true, refs: ['visual:status', 'rust-errors', 'visual:flow'] });
    expect(visualSkillsFor(c, APP)).toEqual(['flow', 'status']);
    expect(visualSkillsFor(c, 'no-such-app')).toEqual([]);
  });
});

describe('the triage and spec kits', () => {
  it('off: not pinned or not attached, nothing is loaded and the step runs as before', async () => {
    const calls = { n: 0 };
    expect(await visualKitFor({ packSource: source(calls) }, config({}), APP, 'triage', 'kit\n')).toBeNull();
    expect(
      await visualKitFor({ packSource: source(calls) }, config({ pinned: true }), APP, 'spec', 'kit\n'),
    ).toBeNull();
    expect(
      await visualKitFor(
        { packSource: source(calls) },
        config({ pinned: true, refs: ['visual:status'] }),
        APP,
        'triage',
        'k',
      ),
    ).toBeNull(); // triage is offered flow and mock only
    expect(calls.n).toBe(0);
    expect(await visualPackOf({ packSource: source(calls) }, config({}))).toBeNull();
    expect(calls.n).toBe(0);
  });

  it('on: the attached skills follow the kit, and the schema gains an optional `visuals`', async () => {
    const calls = { n: 0 };
    const c = config({ pinned: true, refs: ['visual:flow', 'visual:mock', 'visual:status'] });
    const triage = await visualKitFor({ packSource: source(calls) }, c, APP, 'triage', 'core triage kit\n');
    expect(triage?.kitText).toMatch(/^core triage kit\n\n# Flow\n\n# Mock\n\nVisuals are optional\./);
    expect(triage?.kitText).not.toContain('# Status');
    const props = triage?.outputSchema.properties as Record<string, unknown>;
    expect(Object.keys(props).sort()).toEqual(
      [...Object.keys(stepOutputJsonSchema('triage').properties as object), 'visuals'].sort(),
    );
    // With the step's own offered field, beside `visuals`.
    const more = await visualKitFor({ packSource: source(calls) }, c, APP, 'triage', 'k', { assumptions: true });
    expect(Object.keys(more?.outputSchema.properties as object)).toEqual(
      expect.arrayContaining(['assumptions', 'visuals']),
    );
    const spec = await visualKitFor({ packSource: source(calls) }, c, APP, 'spec', 'spec kit\n');
    expect(spec?.kitText).toContain('# Status');
    expect(STEP_VISUAL_SKILLS.spec).toEqual(['flow', 'mock', 'status']);
  });

  it('a pinned pack that does not load, or lacks a skill, refuses the start (visual-pack)', async () => {
    const c = config({ pinned: true, refs: ['visual:flow'] });
    await expect(visualKitFor({ packSource: source({ n: 0 }, true) }, c, APP, 'triage', 'k')).rejects.toThrow(
      StartRefused,
    );
    await expect(visualKitFor({}, c, APP, 'triage', 'k')).rejects.toMatchObject({ rules: ['visual-pack'] });
    expect(withVisualSkills('k', { ...PACK, skills: {} }, ['flow'])).toBeNull();
    expect(await visualPackOf({ packSource: source({ n: 0 }, true) }, c)).toEqual({ rules: ['pack-hash'] });
  });
});
