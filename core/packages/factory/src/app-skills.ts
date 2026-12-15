// plan-ofs WP2b: a copy of S/app-skills.ts, adapted to profile 1 (§5.4, §6.7). The factory-wide tier is
// `x-asf.skills` (was `spec.skills`) and each app's own list is `App.skills` (was `apps.<app>.skills`).
// A bare ref names a local skill `skills/<name>/SKILL.md` (the control-repo path
// `.factory/skills/<name>/SKILL.md`, as today: the OFS root is `.factory/`). A `<pack>:<name>` ref names
// a skill of a pack pinned in `x-asf.packs`, as today; lock-listed resolution is WP5's (§8.4).
//
// A skill folder whose name starts with `<alias>-` for a pinned alias or a built-in pack is a vendored
// pack skill (§5.4), never a local one: a bare ref cannot reach it (`reserved-skill-prefix` refuses such
// a local name in A3). Text only, as before: the frontmatter holds exactly `name` (the folder's) and a
// one-line `description`, so a skill can name no tool, egress or credential (§6.7).
//
// AU-8 (issues 14 and 29): skills in tiers. One rule for `factory validate` and the service: a listed
// skill is read and checked; a local skill folder no app lists is accepted and not loaded, and
// validate says so (a notice, never a refusal). Pure.
import {
  APP_SKILL_DESCRIPTION_MAX,
  APP_SKILL_MAX_BYTES,
  APP_SKILL_STEP_KINDS,
  APP_SKILLS_MAX,
  APP_SKILLS_TOTAL_MAX_BYTES,
  ATTACHABLE_CORE_SKILLS,
  ATTACHABLE_VISUAL_SKILLS,
  appSkillRefsFor,
  type EffectiveAppSkill,
  findHiddenText,
  localSkillPath,
  tieredSkillRefs,
  VISUAL_SKILLS_ALIAS,
} from '@asf/api';
import { type Diagnostic, parseMarkdownResource } from '@asf/ofs';
import type { FactoryDiagnostic } from './diagnostics.js';
import { notice, problem, quote } from './problems.js';
import type { AsfView } from './view.js';

/** Rules of this module's problems (the legacy ids). */
export const APP_SKILL_RULES = {
  missing: 'app-skill.missing',
  form: 'app-skill.form',
  size: 'app-skill.size',
  pack: 'app-skill.pack',
  count: 'app-skill.count',
} as const;

export const CORE_PACK_ALIAS = 'core';
/** The add-on packs the service loads today (S/core-pack.ts `LOADED_ADD_ON_PACKS`). */
export const LOADED_ADD_ON_PACKS: readonly string[] = ['security', 'new-product', 'visual'];
/** §5.4: the built-in pack set whose `<alias>-` prefix a local skill name may not carry. */
export const BUILT_IN_PACK_ALIASES: readonly string[] = ['core', 'security', 'new-product', 'visual'];

const NAME_RE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
// C0 controls but tab and newline, DEL and C1 controls (carriage returns included).
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;
const SKILL_FILE = /^skills\/([^/]+)\/SKILL\.md$/;

const FACTORY = 'factory.yaml';

/** `alias:name` → `{ alias, name }`; a bare name has a null alias. */
export function splitRef(ref: string): { alias: string | null; name: string } {
  const i = ref.indexOf(':');
  return i < 0 ? { alias: null, name: ref } : { alias: ref.slice(0, i), name: ref.slice(i + 1) };
}

export type LocalSkillRead = { ok: true; body: string; description: string } | { ok: false; why: string };

/** A local skill folder: `skills/<name>/SKILL.md` in the tree, its text as O1 normalised it. */
export interface LocalSkillFolder {
  name: string;
  /** The tree path (`skills/<name>/SKILL.md`). */
  file: string;
  /** The control-repo path a run and explain name (`.factory/skills/<name>/SKILL.md`). */
  path: string;
  text: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * A local `SKILL.md` as a run would receive it: UTF-8 text under `APP_SKILL_MAX_BYTES`, no control
 * character and no hidden text (an HTML comment included: a reviewer reads the rendered file),
 * frontmatter holding exactly `name` (the folder's) and `description` (one line), a body.
 */
export function readLocalSkill(folder: Pick<LocalSkillFolder, 'name' | 'text' | 'file'>): LocalSkillRead {
  const bytes = Buffer.byteLength(folder.text, 'utf8');
  if (bytes > APP_SKILL_MAX_BYTES) return { ok: false, why: `over ${APP_SKILL_MAX_BYTES} bytes` };
  const text = folder.text;
  if (text.split('\n').some((l) => CONTROL.test(l))) return { ok: false, why: 'a control character' };
  const hidden = findHiddenText(text)[0];
  if (hidden) return { ok: false, why: `hidden text (${hidden.kind}) on line ${hidden.line}` };
  const ds: Diagnostic[] = [];
  const doc = parseMarkdownResource(folder.file, text, 'asf', ds);
  if (!doc || ds.some((d) => d.severity === 'error')) {
    return { ok: false, why: 'no frontmatter (start the file with ---, name, description, ---)' };
  }
  const v = doc.value;
  const keys = isRecord(v) ? Object.keys(v).sort().join(',') : '';
  if (!isRecord(v) || keys !== 'description,name') {
    return { ok: false, why: 'the frontmatter holds exactly name and description (a skill names no tool)' };
  }
  if (v.name !== folder.name || !NAME_RE.test(folder.name)) {
    return { ok: false, why: `the frontmatter name is not the folder's (${folder.name})` };
  }
  const d = v.description;
  if (typeof d !== 'string' || d.trim() === '' || d.length > APP_SKILL_DESCRIPTION_MAX || d.includes('\n')) {
    return { ok: false, why: `the description is one line of at most ${APP_SKILL_DESCRIPTION_MAX} characters` };
  }
  const body = (doc.body ?? '').trim();
  if (body === '') return { ok: false, why: 'the skill has no body' };
  return { ok: true, body: `${body}\n`, description: d };
}

/** The pinned pack aliases (`x-asf.packs`). */
function pinnedPacks(v: AsfView): Readonly<Record<string, unknown>> {
  const p = v.xa.packs;
  return isRecord(p) ? p : {};
}

/** True when a skill folder name carries a pack prefix (`<alias>-`): a vendored pack skill (§5.4). */
export function isPackSkillName(name: string, pinned: readonly string[]): boolean {
  return [...new Set([...BUILT_IN_PACK_ALIASES, ...pinned])].some((a) => name.startsWith(`${a}-`));
}

/** The local skill folders of the tree (`skills/<n>/SKILL.md` without a pack prefix), by name. */
export function localSkills(v: AsfView): Map<string, LocalSkillFolder> {
  const pinned = Object.keys(pinnedPacks(v));
  const out = new Map<string, LocalSkillFolder>();
  for (const [file, text] of v.tree.files) {
    const m = SKILL_FILE.exec(file);
    const name = m?.[1];
    if (name === undefined || isPackSkillName(name, pinned)) continue;
    out.set(name, { name, file, path: localSkillPath(name), text });
  }
  return out;
}

/** The factory-wide tier (`x-asf.skills`) and each app's own list (`App.skills`), as written. */
function listedSkills(v: AsfView): {
  factory: string[];
  apps: { app: string; repoIndex: number; own: string[] | undefined }[];
} {
  const f = v.xa.skills;
  return {
    factory: Array.isArray(f) ? f.filter((x): x is string => typeof x === 'string') : [],
    apps: v.apps.map((a) => ({
      app: a.name,
      repoIndex: a.repoIndex,
      own: Array.isArray(a.fields.skills)
        ? a.fields.skills.filter((x): x is string => typeof x === 'string')
        : undefined,
    })),
  };
}

export interface AppSkillFindings {
  problems: FactoryDiagnostic[];
  notices: FactoryDiagnostic[];
}

/**
 * One ref of a list (`label`: `x-asf.skills` or `<app>.skills`), checked: a problem, the local
 * folder's byte count (it counts toward each app's cap), or neither (a pack skill).
 */
function checkRef(
  v: AsfView,
  locals: ReadonlyMap<string, LocalSkillFolder>,
  ref: string,
  label: string,
  line: number | null,
): { problem: FactoryDiagnostic } | { bytes: number } {
  const packs = pinnedPacks(v);
  const { alias, name } = splitRef(ref);
  const refused = (message: string, fix: string, layer: 'resolve' | 'subset' = 'resolve') => ({
    problem: problem(APP_SKILL_RULES.pack, FACTORY, line, message, fix, { layer }),
  });
  if (alias === null) {
    const folder = locals.get(name);
    if (!folder) {
      return {
        problem: problem(
          APP_SKILL_RULES.missing,
          FACTORY,
          line,
          `${label}: local skill ${quote(name)} has no file ${localSkillPath(name)}`,
          `Add ${localSkillPath(name)} (frontmatter name and description, then the text), or remove the ref.`,
        ),
      };
    }
    const read = readLocalSkill(folder);
    if (!read.ok) {
      return {
        problem: problem(
          APP_SKILL_RULES.form,
          folder.file,
          1,
          `local skill ${quote(name)}, listed in ${label}: ${read.why}`,
          'Fix the SKILL.md: frontmatter with only name and description, then plain text.',
        ),
      };
    }
    return { bytes: Buffer.byteLength(folder.text, 'utf8') };
  }
  if (alias === CORE_PACK_ALIAS) {
    if (!Object.hasOwn(packs, CORE_PACK_ALIAS)) {
      return refused(
        `${label}: ${quote(ref)} needs the core pack pinned in x-asf.packs (locked, under packs.allow)`,
        'Pin packs.core (factory install), or remove the ref.',
      );
    }
    if (!(ATTACHABLE_CORE_SKILLS as readonly string[]).includes(name)) {
      return refused(
        `${label}: the core pack has no skill an app may attach named ${quote(name)}`,
        `Use one of: ${ATTACHABLE_CORE_SKILLS.map((s) => `core:${s}`).join(', ')}.`,
      );
    }
    return { bytes: 0 };
  }
  // Issue 14: an add-on pack's skill, while that pack is pinned in x-asf.packs.
  if (!LOADED_ADD_ON_PACKS.includes(alias)) {
    return refused(
      `${label}: ${quote(ref)} names pack ${quote(alias)}; a skill is local, a core pack skill or a skill of a pinned add-on pack (${LOADED_ADD_ON_PACKS.join(', ')})`,
      'Copy the skill into .factory/skills/<name>/ (reviewed in a pull request), or pin the add-on pack that ships it.',
      'subset',
    );
  }
  if (!Object.hasOwn(packs, alias)) {
    return refused(
      `${label}: ${quote(ref)} needs the ${alias} pack pinned in x-asf.packs (locked, under packs.allow)`,
      `Pin packs.${alias} (factory install), or remove the ref.`,
    );
  }
  // AU-19: `visual:<name>` joins the app's triage and spec steps; its names are fixed.
  if (alias === VISUAL_SKILLS_ALIAS && !(ATTACHABLE_VISUAL_SKILLS as readonly string[]).includes(name)) {
    return refused(
      `${label}: the visual pack has no skill named ${quote(name)}`,
      `Use one of: ${ATTACHABLE_VISUAL_SKILLS.map((s) => `visual:${s}`).join(', ')}.`,
    );
  }
  return { bytes: 0 };
}

/**
 * Every listed skill resolves: a local one has a well-formed `SKILL.md`, a pack one names a pinned
 * pack and a skill an app may attach; each app gets at most `APP_SKILLS_MAX` skills and
 * `APP_SKILLS_TOTAL_MAX_BYTES` of local text, the factory-wide tier included. Each local skill
 * folder gets a notice saying whether it is loaded, and for which apps and steps.
 */
export function checkAppSkills(v: AsfView): AppSkillFindings {
  const out: AppSkillFindings = { problems: [], notices: [] };
  const locals = localSkills(v);
  const listed = listedSkills(v);
  const at = (...path: (string | number)[]) => v.factory.locate(path);
  const appPath = (repoIndex: number, app: string, ...rest: (string | number)[]) => [
    'repositories',
    repoIndex,
    'x-asf',
    'apps',
    app,
    ...rest,
  ];
  /** Each list's refs, checked once: the local bytes of a ref that resolved (0 for a pack skill). */
  const check = (refs: readonly string[], label: string, path: (string | number)[]): Map<string, number> => {
    const bytes = new Map<string, number>();
    refs.forEach((ref, i) => {
      const r = checkRef(v, locals, ref, label, at(...path, i));
      if ('problem' in r) out.problems.push(r.problem);
      else bytes.set(ref, r.bytes);
    });
    return bytes;
  };
  const factoryBytes = check(listed.factory, 'x-asf.skills', ['x-asf', 'skills']);
  if (listed.factory.length > APP_SKILLS_MAX) {
    out.problems.push(
      problem(
        APP_SKILL_RULES.count,
        FACTORY,
        at('x-asf', 'skills'),
        `x-asf.skills lists ${listed.factory.length} skills; at most ${APP_SKILLS_MAX} (every app gets them)`,
        'Attach fewer skills, or merge two into one.',
      ),
    );
  }
  const usedBy = new Map<string, string[]>();
  for (const { app, repoIndex, own } of listed.apps) {
    const ownBytes = check(own ?? [], `${app}.skills`, appPath(repoIndex, app, 'skills'));
    const refs = tieredSkillRefs(listed.factory, own);
    if (refs.length === 0) continue;
    for (const ref of refs) if (splitRef(ref).alias === null) usedBy.set(ref, [...(usedBy.get(ref) ?? []), app]);
    const line = own ? at(...appPath(repoIndex, app, 'skills')) : at('x-asf', 'skills');
    const tiers = listed.factory.length > 0 && own ? `x-asf.skills and ${app}.skills give app ${app}` : null;
    if (refs.length > APP_SKILLS_MAX && own && listed.factory.length <= APP_SKILLS_MAX) {
      out.problems.push(
        problem(
          APP_SKILL_RULES.count,
          FACTORY,
          line,
          tiers
            ? `${tiers} ${refs.length} skills; at most ${APP_SKILLS_MAX}`
            : `${app}.skills lists ${refs.length} skills; at most ${APP_SKILLS_MAX}`,
          'Attach fewer skills, or merge two into one.',
        ),
      );
    }
    const bytes = refs.reduce((n, ref) => n + (factoryBytes.get(ref) ?? ownBytes.get(ref) ?? 0), 0);
    if (bytes > APP_SKILLS_TOTAL_MAX_BYTES) {
      out.problems.push(
        problem(
          APP_SKILL_RULES.size,
          FACTORY,
          line,
          tiers
            ? `${tiers} ${bytes} bytes of local skills; at most ${APP_SKILLS_TOTAL_MAX_BYTES} per app`
            : `${own ? `${app}.skills` : 'x-asf.skills'}: the local skills hold ${bytes} bytes; at most ${APP_SKILLS_TOTAL_MAX_BYTES} per app`,
          'Shorten the skills, or attach fewer.',
        ),
      );
    }
  }
  // Issue 29: say whether each local skill is loaded. Never a refusal.
  const everyApp = new Set(listed.apps.length > 0 ? listed.factory.filter((r) => splitRef(r).alias === null) : []);
  for (const folder of [...locals.values()].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const apps = usedBy.get(folder.name);
    if (everyApp.has(folder.name) || apps) {
      const who = everyApp.has(folder.name)
        ? 'every app (x-asf.skills)'
        : `app${(apps as string[]).length === 1 ? '' : 's'} ${(apps as string[]).join(', ')}`;
      out.notices.push(
        notice(
          'skill-loaded',
          folder.file,
          1,
          `local skill ${folder.name} is loaded for ${who} (steps ${APP_SKILL_STEP_KINDS.join(', ')})`,
        ),
      );
      continue;
    }
    const read = readLocalSkill(folder);
    const why = listed.factory.includes(folder.name)
      ? 'x-asf.skills lists it, but the factory declares no app'
      : 'no app lists it';
    out.notices.push(
      notice(
        'skill-not-loaded',
        folder.file,
        1,
        `local skill ${folder.name} is not loaded: ${why}; add it to an app's skills (or x-asf.skills, for every app) in factory.yaml to give its text to that app's runs${read.ok ? '' : ` (listed, it would be refused: ${read.why})`}`,
      ),
    );
  }
  return out;
}

/**
 * Issue 14: a listed add-on pack skill needs its pack *on* (pinned, locked and allowed), not only
 * declared. `on` says which add-ons resolved (the caller's pack resolution); one problem per list
 * and pack.
 */
export function checkAddOnSkillPins(
  v: AsfView,
  on: Readonly<Partial<Record<'security' | 'newProduct' | 'visual', unknown>>>,
): FactoryDiagnostic[] {
  const declared = pinnedPacks(v);
  const resolved: Record<string, unknown> = { security: on.security, 'new-product': on.newProduct, visual: on.visual };
  const listed = listedSkills(v);
  const lists: [string, (string | number)[], string[]][] = [
    ['x-asf.skills', ['x-asf', 'skills'], listed.factory],
    ...listed.apps.map(({ app, repoIndex, own }): [string, (string | number)[], string[]] => [
      `${app}.skills`,
      ['repositories', repoIndex, 'x-asf', 'apps', app, 'skills'],
      own ?? [],
    ]),
  ];
  const out: FactoryDiagnostic[] = [];
  for (const [label, path, refs] of lists) {
    const seen = new Set<string>();
    refs.forEach((ref, i) => {
      const { alias } = splitRef(ref);
      if (alias === null || !Object.hasOwn(resolved, alias) || !Object.hasOwn(declared, alias)) return;
      if (resolved[alias] !== undefined || seen.has(alias)) return;
      seen.add(alias);
      out.push(
        problem(
          APP_SKILL_RULES.pack,
          FACTORY,
          v.factory.locate([...path, i]),
          `${label}: ${quote(ref)} needs the ${alias} pack on: factory.yaml and factory.lock pin the same source and ref, and its URL passes packs.allow`,
          `Run factory install --update so the lock pins packs.${alias}, add its URL to packs.allow, or remove the ref.`,
          { layer: 'resolve' },
        ),
      );
    });
  }
  return out;
}

/**
 * One app's skills for `EffectiveConfig` (§5.9 `apps.*.skills[]`): the factory-wide tier, then the
 * app's own (`tieredSkillRefs`), local bodies included. Call on an accepted tree.
 */
export function effectiveAppSkills(v: AsfView, app: string): EffectiveAppSkill[] {
  const locals = localSkills(v);
  const listed = listedSkills(v);
  const own = listed.apps.find((a) => a.app === app)?.own;
  return tieredSkillRefs(listed.factory, own).map((ref): EffectiveAppSkill => {
    const { alias, name } = splitRef(ref);
    if (alias !== null) return { ref, source: 'pack', alias, name };
    const folder = locals.get(name);
    const read = folder ? readLocalSkill(folder) : null;
    if (!folder || !read?.ok) throw new Error(`app skill ${ref} did not resolve`); // validation refused it first
    return { ref, source: 'local', path: folder.path, body: read.body };
  });
}

/** `appSkillRefsFor` per step kind, for `factory explain` (steps with no skill left out). */
export function appSkillRowsOf(refs: readonly string[]): [string, string[]][] {
  return APP_SKILL_STEP_KINDS.map((k): [string, string[]] => [k, appSkillRefsFor(refs, k)]).filter(
    ([, r]) => r.length > 0,
  );
}
