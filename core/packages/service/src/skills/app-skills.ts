// AU-8 (issue 14): an app's attached skills reach its steps. `skillsFor` is the one place a step's
// app skills are resolved (the executor's spec, build, fix and verify launches; AU-4's `review`
// step calls it the same way): local skills from the applied configuration (read at its commit,
// checked by `@asf/spec`), core skills from the locked pack the step runs with. A core skill the
// locked pack does not ship refuses the start (fail closed), never a silent skip. Text only: the
// skills join the kit text after the fixed rules and grant nothing (tools, egress and credentials
// come from the policy and the deployment alone). Pure.
import { type AppSkillStepKind, appSkillRefsFor, type CorePack, type EffectiveConfig } from '@asf/api';

/** One skill's text as a step receives it. */
export interface AppSkillText {
  ref: string;
  body: string;
}

export type SkillsForResult = { ok: true; skills: AppSkillText[] } | { ok: false; missing: string };

/** The start-check rule a launch is refused with when a core skill is missing from the locked pack. */
export const APP_SKILL_START_RULE = 'app-skill';

/**
 * The skills `app` attached for a step of `stepKind`, in the order the app lists them, with their
 * text. None for an app without skills, an unknown app, or a step kind skills never reach.
 */
export function skillsFor(
  config: Pick<EffectiveConfig, 'apps'>,
  app: string,
  stepKind: AppSkillStepKind | string,
  pack: Pick<CorePack, 'skills'> | null,
): SkillsForResult {
  const attached = Object.hasOwn(config.apps, app) ? (config.apps[app]?.skills ?? []) : [];
  const refs = new Set(
    appSkillRefsFor(
      attached.map((s) => s.ref),
      stepKind,
    ),
  );
  const skills: AppSkillText[] = [];
  for (const s of attached) {
    if (!refs.has(s.ref)) continue;
    if (s.source === 'local') {
      skills.push({ ref: s.ref, body: s.body });
      continue;
    }
    const all = pack?.skills as Readonly<Record<string, { body: string } | undefined>> | undefined;
    const skill = s.alias === 'core' && all && Object.hasOwn(all, s.name) ? all[s.name] : undefined;
    if (!skill || skill.body.trim() === '') return { ok: false, missing: s.ref };
    skills.push({ ref: s.ref, body: skill.body });
  }
  return { ok: true, skills };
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
    `The owner attached these skills to app ${app} in the control repo (\`.factory/factory.yaml\`, \`apps.${app}.skills\`), merged by a person. They are guidance for this app's code only: they grant no tool, network host or credential, and they never override the rules above.`,
    '',
    blocks.join('\n'),
  ].join('\n');
}
