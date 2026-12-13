// AU-19 (plan-autonomy §3): the pinned `visual` add-on pack, as `triage` and `spec` steps read it.
// Off unless the factory lock and `factory.yaml` both pin it (spec resolve layer:
// `EffectiveConfig.addOnPacks.visual`); a pin that does not load (allow, commit, tree hash,
// `loadAddOnPack`) refuses the version at apply, naming the pack (inv-X-4).
//
// While it is pinned and attached to the item's app, the step's kit carries the attached skills'
// text after its own kit, and its `--json-schema` gains an optional `visuals` list
// (`visualOutputJsonSchema`). Text only: the skills add no tool, right, trigger or route, and what
// a step returns is checked and stored by `visuals/record.ts`, never run.
//
// Attachment is AU-8's `apps.<app>.skills`: an app lists `visual:flow`, `visual:mock` or
// `visual:status` (validate accepts them only while the pack is pinned). Those refs never reach
// AU-8's own steps (`appSkillRefsFor` leaves them out); they join `triage` and `spec` here.
import {
  type AddOnPackContents,
  ATTACHABLE_VISUAL_SKILLS,
  type EffectiveConfig,
  type LockedPack,
  type StepOutputOffer,
  type VisualStepKind,
  visualOutputJsonSchema,
} from '@asf/api';
import { PackRefused, type PackSource, StartRefused } from '../context.js';
import { packsAllowOf } from './allow.js';

export const VISUAL_ALIAS = 'visual' as const;
/** The pack's skills, in the order their text joins a kit. */
export const VISUAL_SKILL_NAMES = ATTACHABLE_VISUAL_SKILLS;
export type VisualSkillName = (typeof VISUAL_SKILL_NAMES)[number];

/** Which skills each step kind is offered: triage sketches the change; spec also draws its journey. */
export const STEP_VISUAL_SKILLS: Readonly<Record<VisualStepKind, readonly VisualSkillName[]>> = {
  triage: ['flow', 'mock'],
  spec: ['flow', 'mock', 'status'],
};

/** The start rule a pinned visual pack that does not load refuses a step with. */
export const VISUAL_PACK_RULE = 'visual-pack';

/**
 * The visual skills attached to `app`: its `visual:<name>` entries in `apps.<app>.skills` (AU-8),
 * in the pack's order. None when the pack is not pinned, the app is unknown or lists none: pinning
 * the pack alone attaches nothing.
 */
export function visualSkillsFor(
  config: Pick<EffectiveConfig, 'apps' | 'addOnPacks'>,
  app: string,
): readonly VisualSkillName[] {
  if (!config.addOnPacks?.visual) return [];
  const entry = Object.hasOwn(config.apps, app) ? config.apps[app] : undefined;
  const refs = new Set(
    (entry?.skills ?? []).filter((s) => s.source === 'pack' && s.alias === VISUAL_ALIAS).map((s) => s.ref),
  );
  return VISUAL_SKILL_NAMES.filter((n) => refs.has(`${VISUAL_ALIAS}:${n}`));
}

/** The pinned visual pack of `config`, the rule that refused it, or null when not pinned. */
export async function visualPackOf(
  ctx: { packSource?: Pick<PackSource, 'loadVisual'> },
  config: EffectiveConfig,
): Promise<{ pack: AddOnPackContents } | { rules: string[] } | null> {
  const lock: LockedPack<'visual'> | undefined = config.addOnPacks?.visual;
  if (!lock) return null;
  if (!ctx.packSource?.loadVisual) return { rules: ['pack-unavailable'] };
  try {
    return { pack: await ctx.packSource.loadVisual(lock, packsAllowOf(config)) };
  } catch (err) {
    return { rules: [err instanceof PackRefused ? `pack-${err.check}` : 'pack-unavailable'] };
  }
}

/**
 * The kit with the named skills after it, each as loaded (text only), and one fixed line saying
 * where visuals go. Null when the pack lacks one of them (the step is refused, fail closed).
 */
export function withVisualSkills(
  kitText: string,
  pack: AddOnPackContents,
  names: readonly VisualSkillName[],
): string | null {
  const bodies: string[] = [];
  for (const n of names) {
    const skill = Object.hasOwn(pack.skills, n) ? pack.skills[n] : undefined;
    if (!skill || skill.name !== `${VISUAL_ALIAS}:${n}`) return null;
    bodies.push(skill.body);
  }
  const where =
    'Visuals are optional. Return them in the `visuals` field of your output, at most 3, each as its skill says; a visual that breaks its skill’s rules is dropped.';
  const block = (t: string) => t.replace(/\n+$/u, '');
  return `${[kitText, ...bodies, where].map(block).join('\n\n')}\n`;
}

/**
 * For one `triage` or `spec` step of `app`: the kit text and output schema with visuals, or null
 * (not pinned, or not attached to the app: the step runs as before). A pinned pack that does not
 * load, or lacks an attached skill, refuses the start (`preflight`, rule `visual-pack`). `offer`: the
 * step's own optional fields, kept in that schema.
 */
export async function visualKitFor(
  ctx: { packSource?: Pick<PackSource, 'loadVisual'> },
  config: EffectiveConfig,
  app: string | null,
  kind: VisualStepKind,
  kitText: string,
  offer?: StepOutputOffer,
): Promise<{ kitText: string; outputSchema: Record<string, unknown> } | null> {
  if (!config.addOnPacks?.visual || app === null) return null;
  const attached = visualSkillsFor(config, app);
  const names = STEP_VISUAL_SKILLS[kind].filter((n) => attached.includes(n));
  if (names.length === 0) return null;
  const loaded = await visualPackOf(ctx, config);
  if (!loaded || 'rules' in loaded) throw new StartRefused('preflight', [VISUAL_PACK_RULE]);
  const text = withVisualSkills(kitText, loaded.pack, names);
  if (!text) throw new StartRefused('preflight', [VISUAL_PACK_RULE]);
  return { kitText: text, outputSchema: visualOutputJsonSchema(kind, offer) };
}
