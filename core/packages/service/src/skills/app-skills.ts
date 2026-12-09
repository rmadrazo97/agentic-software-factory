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
  APP_SKILLS_TOTAL_MAX_BYTES,
  type AppSkillStepKind,
  appSkillRefsFor,
  type CorePack,
  type EffectiveAppSkill,
  type EffectiveConfig,
  isAddOnPack,
  VISUAL_SKILLS_ALIAS,
} from '@asf/api';
import { PackRefused, type PackSource } from '../context.js';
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

type AddOnLoaders = Pick<PackSource, 'loadSecurity' | 'loadNewProduct'>;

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
  // No `visual` branch: `visual:` refs never reach here (`appSkillRefsFor` leaves them out of a
  // step's skills, `addOnSkillProblems` skips them); AU-19's own path loads that pack.
  return null;
}

/** A skills problem of the version being applied (the shape of `SpecProblem`). */
export interface AppSkillApplyProblem {
  file: string;
  line: null;
  rule: string;
  layer: 'resolve' | 'subset';
  message: string;
  fix: string;
}

/**
 * Issue 14, at apply: every add-on pack a skills list names (`spec.skills`, `apps.<app>.skills`)
 * loads through the pack source's checks and ships each named skill under its own `<alias>:<name>`;
 * and each app's skill text, its local bodies and its add-on skills together, stays within
 * `APP_SKILLS_TOTAL_MAX_BYTES` (core pack skills are the pack's own and are not counted, nor are
 * `visual:` skills, which join triage and spec through AU-19's path). Any
 * problem refuses the version, so a typo is caught before it refuses every step of every app.
 * No add-on skill listed: no pack is read and no problem.
 */
export async function addOnSkillProblems(src: AddOnLoaders, config: EffectiveConfig): Promise<AppSkillApplyProblem[]> {
  const out: AppSkillApplyProblem[] = [];
  const at = (rule: string, layer: 'resolve' | 'subset', message: string, fix: string): AppSkillApplyProblem => ({
    file: FACTORY_FILE,
    line: null,
    rule,
    layer,
    message,
    fix,
  });
  const loaded = new Map<AddOnPack, AddOnPackContents | null>();
  const reported = new Set<string>();
  for (const [app, entry] of Object.entries(config.apps)) {
    let bytes = 0;
    for (const s of entry.skills ?? []) {
      if (s.source === 'local') {
        bytes += Buffer.byteLength(s.body, 'utf8');
        continue;
      }
      // `visual:` skills take AU-19's path (triage and spec; apply loads that pack already).
      if (!isAddOnPack(s.alias) || s.alias === VISUAL_SKILLS_ALIAS) continue;
      const alias = s.alias;
      if (!loaded.has(alias)) {
        let pack: AddOnPackContents | null = null;
        let why = 'not pinned and on';
        try {
          pack = await loadAddOn(src, config, alias);
        } catch (err) {
          why = err instanceof PackRefused ? `refused: ${err.check}` : 'unavailable';
        }
        loaded.set(alias, pack);
        if (!pack) {
          out.push(
            at(
              APP_SKILL_PACK_RULE,
              'resolve',
              `the ${alias} pack a skills list names did not load (${why})`,
              `Check the ${alias} pin (source, commit, content hash, packs.allow), or remove its skills from factory.yaml.`,
            ),
          );
        }
      }
      const pack = loaded.get(alias);
      if (!pack) continue;
      const skill = Object.hasOwn(pack.skills, s.name) ? pack.skills[s.name] : undefined;
      if (!skill || skill.name !== s.ref || skill.body.trim() === '') {
        if (!reported.has(s.ref)) {
          reported.add(s.ref);
          out.push(
            at(
              APP_SKILL_PACK_RULE,
              'resolve',
              `skill ${s.ref}: the locked ${alias} pack ships no such skill`,
              `Use a skill the pinned ${alias} pack ships (its skills/ folder), or remove the ref.`,
            ),
          );
        }
        continue;
      }
      bytes += Buffer.byteLength(skill.body, 'utf8');
    }
    if (bytes > APP_SKILLS_TOTAL_MAX_BYTES) {
      out.push(
        at(
          'app-skill.size',
          'subset',
          `app ${app}: its local and add-on pack skills hold ${bytes} bytes; at most ${APP_SKILLS_TOTAL_MAX_BYTES} per app`,
          'Attach fewer skills (spec.skills and the app’s own), or shorten the local ones.',
        ),
      );
    }
  }
  return out;
}

const FACTORY_FILE = '.factory/factory.yaml';
/** The rule of a refused add-on skill at apply (the same rule `factory validate` uses for packs). */
const APP_SKILL_PACK_RULE = 'app-skill.pack';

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
