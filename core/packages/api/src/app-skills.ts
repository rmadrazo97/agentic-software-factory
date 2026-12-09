// AU-8 (issues 14 and 29): skills in tiers. `apps.<app>.skills` in `.factory/factory.yaml` attaches
// skills to one app: a bare name is a local skill, `.factory/skills/<name>/SKILL.md` in the control
// repo (an always-human path); `core:<name>` is a skill of the pinned core pack (under
// `packs.allow`). Their text joins the kit text of that app's spec, build, fix, verify and review
// steps, and of no other app's. Text only: a skill never widens tools, egress or credentials.
// Absent: nothing changes (no skill text, `EffectiveConfig.apps.<app>.skills` absent).
// Issue 14 (tiers): `spec.skills` is the factory-wide tier, every app's; an app's own list adds to
// it (`tieredSkillRefs`). `<pack>:<name>` may also name a skill of a pinned add-on pack (locked,
// under `packs.allow`), loaded from that pack at the step's start like a core skill.

/** One attached skill as the applied configuration holds it. */
export type EffectiveAppSkill =
  /** A local skill: its file at the applied commit and its body (frontmatter removed). */
  | { ref: string; source: 'local'; path: string; body: string }
  /**
   * A pack skill (`core`, or a pinned add-on pack): its text comes from the locked pack at launch
   * (fail closed when it has none).
   */
  | { ref: string; source: 'pack'; alias: string; name: string };

/**
 * Issue 14: the refs one app gets, in order: the factory-wide tier (`spec.skills`), then the app's
 * own (`apps.<app>.skills`) that the first does not already hold (a ref in both is loaded once).
 */
export function tieredSkillRefs(factory: readonly string[] | undefined, app: readonly string[] | undefined): string[] {
  return [...new Set([...(factory ?? []), ...(app ?? [])])];
}

/** The step kinds an app's skills reach. `review` is AU-4's step: it reaches it once that step exists. */
export const APP_SKILL_STEP_KINDS = ['spec', 'build', 'fix', 'verify', 'review'] as const;
export type AppSkillStepKind = (typeof APP_SKILL_STEP_KINDS)[number];
export function isAppSkillStepKind(kind: string): kind is AppSkillStepKind {
  return (APP_SKILL_STEP_KINDS as readonly string[]).includes(kind);
}

/** At most this many skills per app, the factory-wide tier's included. */
export const APP_SKILLS_MAX = 8;
/** A local `SKILL.md` larger than this is refused (kit text goes into every step's system prompt). */
export const APP_SKILL_MAX_BYTES = 16 * 1024;
/** All of one app's local skill files together (the factory-wide tier's included). */
export const APP_SKILLS_TOTAL_MAX_BYTES = 48 * 1024;
/** A local skill's frontmatter `description`, one line. */
export const APP_SKILL_DESCRIPTION_MAX = 1024;

/**
 * The core pack skills an app may attach. Left out on purpose: `triage` and `onboard` (steps of
 * their own, never an app's run), `raise` (its text rides only with the raise tool, V5-10 choice 1),
 * `answer` (the `ask` step's) and `context-review` (the curator's). `review` is AU-4's `core:review`.
 */
export const ATTACHABLE_CORE_SKILLS = ['verify', 'interview', 'spec', 'migrate', 'review'] as const;

// ---- AU-19 ----
/** The add-on pack whose skills an app may attach too, while it is pinned (`spec.packs.visual`). */
export const VISUAL_SKILLS_ALIAS = 'visual';
/**
 * The `visual` pack skills an app may attach (`visual:<name>`). They join the app's `triage` and
 * `spec` steps through the visual path (service `packs/visual.ts`), never the steps above.
 */
// AU-20: `explain` joins `triage`, `spec` and `verify` through its own path (service
// `visuals/explain-kit.ts`), never AU-19's `visuals` list.
export const ATTACHABLE_VISUAL_SKILLS = ['flow', 'mock', 'status', 'explain'] as const;
// ---- end AU-19 ----

/**
 * The pack skills a step's own kit text already carries: attaching them again adds nothing. Issue
 * 14: a `spec` kit carries `new-product:new-product` while that pack is pinned, and a ref to it
 * validates only while it is.
 */
const KIT_CARRIES: Readonly<Partial<Record<AppSkillStepKind, readonly string[]>>> = {
  verify: ['core:verify'],
  spec: ['core:interview', 'core:spec', 'new-product:new-product'],
  review: ['core:review'],
};

/** The control-repo path of a local skill. */
export function localSkillPath(name: string): string {
  return `.factory/skills/${name}/SKILL.md`;
}

/**
 * The refs that reach one step kind, in the order the app lists them: every attached skill for
 * an `APP_SKILL_STEP_KINDS` kind, minus a core skill that kind's kit already carries; none for any
 * other kind (triage, onboard, scan, ask, …). Pure; `factory explain` shows exactly this.
 */
export function appSkillRefsFor(refs: readonly string[], stepKind: string): string[] {
  if (!isAppSkillStepKind(stepKind)) return [];
  const carried = KIT_CARRIES[stepKind] ?? [];
  // AU-19: `visual:<name>` refs reach `triage` and `spec` through the visual path only.
  return refs.filter((r) => !carried.includes(r) && !r.startsWith(`${VISUAL_SKILLS_ALIAS}:`));
}
