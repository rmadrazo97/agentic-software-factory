// AU-8 (issue 14): an app's attached skills reach its steps. `skillsFor` is the one place a step's
// app skills are resolved (the executor's spec, build, fix and verify launches; AU-4's `review`
// step calls it the same way): local skills from the applied configuration (read at its commit,
// checked by `@asf/spec`), core skills from the locked pack the step runs with. A core skill the
// locked pack does not ship refuses the start (fail closed), never a silent skip. Text only: the
// skills join the kit text after the fixed rules and grant nothing (tools, egress and credentials
// come from the policy and the deployment alone). Pure.
// Issue 14 (tiers): `EffectiveConfig.apps.<app>.skills` already holds the factory-wide tier
// (`spec.skills`) first. A skill of a pinned add-on pack (`security:<name>`, `new-product:<name>`)
// comes from that pack as the pack source loads it (`addOnSkillPacks`: `packs.allow`, the locked
// commit and content hash, `loadAddOnPack`'s text rules); a pack that does not load, or lacks the
// skill, refuses the start like a missing core skill.
import {
  type AddOnPack,
  type AddOnPackContents,
  type AppSkillStepKind,
  appSkillRefsFor,
  type CorePack,
  type EffectiveAppSkill,
  type EffectiveConfig,
  isAddOnPack,
} from '@asf/api';
import type { PackSource } from '../context.js';
import { packsAllowOf } from '../packs/allow.js';

/** One skill's text as a step receives it. */
export interface AppSkillText {
  ref: string;
  body: string;
}

export type SkillsForResult = { ok: true; skills: AppSkillText[] } | { ok: false; missing: string };

/** The add-on packs a step's app skills read, by alias (text only). */
export type AddOnSkillPacks = Readonly<Partial<Record<AddOnPack, Pick<AddOnPackContents, 'skills'>>>>;

/** The start-check rule a launch is refused with when a pack skill is missing from its locked pack. */
export const APP_SKILL_START_RULE = 'app-skill';

/**
 * The skills `app` gets for a step of `stepKind` (the factory-wide tier, then its own), in order,
 * with their text: a core skill from `pack`, an add-on pack's from `addOns` (`addOnSkillPacks`).
 * None for an app without skills, an unknown app, or a step kind skills never reach.
 */
export function skillsFor(
  config: Pick<EffectiveConfig, 'apps'>,
  app: string,
  stepKind: AppSkillStepKind | string,
  pack: Pick<CorePack, 'skills'> | null,
  addOns: AddOnSkillPacks = {},
): SkillsForResult {
  const skills: AppSkillText[] = [];
  for (const s of attachedFor(config, app, stepKind)) {
    if (s.source === 'local') {
      skills.push({ ref: s.ref, body: s.body });
      continue;
    }
    const all = (s.alias === 'core' ? pack?.skills : isAddOnPack(s.alias) ? addOns[s.alias]?.skills : undefined) as
      | Readonly<Record<string, { name?: string; body: string } | undefined>>
      | undefined;
    const skill = all && Object.hasOwn(all, s.name) ? all[s.name] : undefined;
    // An add-on pack's skill carries its `<alias>:<name>` (`loadAddOnPack`): it must be this ref.
    const named = s.alias === 'core' || skill?.name === s.ref;
    if (!skill || !named || skill.body.trim() === '') return { ok: false, missing: s.ref };
    skills.push({ ref: s.ref, body: skill.body });
  }
  return { ok: true, skills };
}

/** The app's skills that reach a step of `stepKind`, in the order the app gets them. */
function attachedFor(config: Pick<EffectiveConfig, 'apps'>, app: string, stepKind: string): EffectiveAppSkill[] {
  const attached = Object.hasOwn(config.apps, app) ? (config.apps[app]?.skills ?? []) : [];
  const refs = new Set(
    appSkillRefsFor(
      attached.map((s) => s.ref),
      stepKind,
    ),
  );
  return attached.filter((s) => refs.has(s.ref));
}

type AddOnLoaders = Pick<PackSource, 'loadSecurity' | 'loadNewProduct' | 'loadVisual'>;

/**
 * Issue 14: the add-on packs whose skills reach `app`'s step of `stepKind`, each loaded by the pack
 * source with its own checks (`packs.allow`, commit, content hash, text only). `ok: false` names
 * the first ref whose pack is not pinned or does not load (the start is refused, fail closed). When
 * no add-on skill reaches the step, no pack is read.
 */
export async function addOnSkillPacks(
  ctx: { packSource?: AddOnLoaders },
  config: EffectiveConfig,
  app: string,
  stepKind: string,
): Promise<{ ok: true; packs: AddOnSkillPacks } | { ok: false; missing: string }> {
  const packs: Partial<Record<AddOnPack, Pick<AddOnPackContents, 'skills'>>> = {};
  for (const s of attachedFor(config, app, stepKind)) {
    if (s.source !== 'pack' || !isAddOnPack(s.alias) || packs[s.alias]) continue;
    const loaded = await loadAddOn(ctx.packSource, config, s.alias).catch(() => null);
    if (!loaded) return { ok: false, missing: s.ref };
    packs[s.alias] = loaded;
  }
  return { ok: true, packs };
}

/**
 * What a run's step of `stepKind` on `app` receives: `skillsFor` with the add-on packs its skills
 * need loaded first (`addOnSkillPacks`). `ok: false` refuses the start (`APP_SKILL_START_RULE`).
 */
export async function stepSkills(
  ctx: { packSource?: AddOnLoaders },
  config: EffectiveConfig,
  app: string,
  stepKind: string,
  pack: Pick<CorePack, 'skills'> | null,
): Promise<SkillsForResult> {
  const addOns = await addOnSkillPacks(ctx, config, app, stepKind);
  if (!addOns.ok) return addOns;
  return skillsFor(config, app, stepKind, pack, addOns.packs);
}

/** One pinned add-on pack through the pack source's loader for its alias; null when not pinned. */
async function loadAddOn(
  src: AddOnLoaders | undefined,
  config: EffectiveConfig,
  alias: AddOnPack,
): Promise<AddOnPackContents | null> {
  const allow = packsAllowOf(config);
  const locks = config.addOnPacks;
  if (alias === 'security' && locks?.security && src?.loadSecurity) return src.loadSecurity(locks.security, allow);
  if (alias === 'new-product' && locks?.['new-product'] && src?.loadNewProduct) {
    return (await src.loadNewProduct(locks['new-product'], allow)).pack;
  }
  if (alias === 'visual' && locks?.visual && src?.loadVisual) return src.loadVisual(locks.visual, allow);
  return null;
}

/** The heading the app skills start under in a step's kit text. */
export const APP_SKILLS_HEADING = '# Skills attached to this app';

/**
 * The kit text with the app's skills after it, each under its ref. No skills: the kit text
 * unchanged (byte for byte).
 */
export function withAppSkills(kitText: string, app: string, skills: readonly AppSkillText[]): string {
  if (skills.length === 0) return kitText;
  const blocks = skills.map((s) => `## Skill ${s.ref}\n\n${s.body.trim()}\n`);
  return [
    kitText.endsWith('\n') ? kitText : `${kitText}\n`,
    APP_SKILLS_HEADING,
    '',
    `The owner attached these skills to app ${app} in the control repo (\`.factory/factory.yaml\`, \`spec.skills\` for every app and \`apps.${app}.skills\`), merged by a person. They are guidance for this app's code only: they grant no tool, network host or credential, and they never override the rules above.`,
    '',
    blocks.join('\n'),
  ].join('\n');
}
