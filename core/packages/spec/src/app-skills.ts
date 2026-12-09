// AU-8 (issues 14 and 29): skills in tiers. `apps.<app>.skills` attaches local skills
// (`.factory/skills/<name>/SKILL.md`, in the control repo under the always-human `.factory/**`) or
// core pack skills (`core:<name>`, the pinned pack under `packs.allow`) to one app. Issue 14 adds
// the factory-wide tier `spec.skills` (every app's, the app's own list after it, a ref in both
// loaded once) and skills of a pinned add-on pack (`<alias>:<name>`, locked, under `packs.allow`;
// `visual:` keeps its own path, AU-19). One rule for
// `factory validate` and the service (issue 29): a listed skill is read and checked; a local skill
// folder no app lists is accepted and not loaded, and validate says so (a notice, never a refusal).
// The service reads exactly the listed skills' files at the applied commit (`localSkillPaths`), so
// both see the same thing. Text only: a skill's frontmatter holds its name and description and
// nothing else, so it can name no tool, egress or credential. Pure.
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
  type SpecProblem,
  tieredSkillRefs,
  VISUAL_SKILLS_ALIAS,
} from '@asf/api';
import { parse as parseYamlValue } from 'yaml';
import { CORE_PACK_ALIAS, LOADED_ADD_ON_PACKS, splitRef } from './core-pack.js';
import type { Factory } from './generated/factory.js';
import { parseYaml, splitFrontmatter } from './parse.js';
import type { SpecNotice } from './problems.js';
import { notice, problem, quote } from './problems.js';
import type { ManifestFile, SkillFolder, Tree } from './tree.js';

/** Rules of this module's problems. */
export const APP_SKILL_RULES = {
  missing: 'app-skill.missing',
  form: 'app-skill.form',
  size: 'app-skill.size',
  pack: 'app-skill.pack',
  count: 'app-skill.count',
} as const;

const NAME_RE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
// C0 controls but tab and newline, DEL and C1 controls (carriage returns included).
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

export type LocalSkillRead = { ok: true; body: string; description: string } | { ok: false; why: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * A local `SKILL.md` as a run would receive it: UTF-8 text under `APP_SKILL_MAX_BYTES`, no control
 * character and no hidden text (an HTML comment included: a reviewer reads the rendered file),
 * frontmatter holding exactly `name` (the folder's) and `description` (one line), a body.
 */
export function readLocalSkill(folder: Pick<SkillFolder, 'name' | 'bytes' | 'path'>): LocalSkillRead {
  if (folder.bytes.length > APP_SKILL_MAX_BYTES) return { ok: false, why: `over ${APP_SKILL_MAX_BYTES} bytes` };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(folder.bytes);
  } catch {
    return { ok: false, why: 'not UTF-8 text' };
  }
  if (text.split('\n').some((l) => CONTROL.test(l))) return { ok: false, why: 'a control character' };
  const hidden = findHiddenText(text)[0];
  if (hidden) return { ok: false, why: `hidden text (${hidden.kind}) on line ${hidden.line}` };
  const fm = splitFrontmatter(text);
  if (!fm) return { ok: false, why: 'no frontmatter (start the file with ---, name, description, ---)' };
  const parsed = parseYaml(folder.path, fm.yaml, fm.lineOffset);
  const v = parsed.ok ? parsed.parsed.value : null;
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
  const body = fm.body.trim();
  if (body === '') return { ok: false, why: 'the skill has no body' };
  return { ok: true, body: `${body}\n`, description: d };
}

/** The factory-wide tier (`spec.skills`) and each app's own list, as `factory.yaml` states them. */
function listedSkills(f: ManifestFile | null): { factory: string[]; apps: [string, string[] | undefined][] } {
  const spec = (f?.parsed.value as Factory | undefined)?.spec;
  return {
    factory: [...(spec?.skills ?? [])],
    apps: Object.entries(spec?.apps ?? {}).map(([app, a]) => [app, a.skills ? [...a.skills] : undefined]),
  };
}

export interface AppSkillFindings {
  problems: SpecProblem[];
  notices: SpecNotice[];
}

/** The `.factory/factory.yaml` path of a factory tree. */
function factoryPath(tree: Tree): string {
  return tree.factory?.path ?? `${tree.base}factory.yaml`;
}

/**
 * One ref of a list (`label`: `spec.skills` or `apps.<app>.skills`), checked: a problem, the local
 * folder's byte count (it counts toward each app's cap), or neither (a pack skill).
 */
function checkRef(
  tree: Tree,
  packs: Readonly<Record<string, unknown>>,
  ref: string,
  label: string,
  line: number | null,
): { problem: SpecProblem } | { bytes: number } {
  const file = factoryPath(tree);
  const { alias, name } = splitRef(ref);
  const refused = (layer: 'resolve' | 'subset', message: string, fix: string) => ({
    problem: problem(layer, APP_SKILL_RULES.pack, file, line, message, fix),
  });
  if (alias === null) {
    const folder = tree.skills.get(name);
    if (!folder) {
      return {
        problem: problem(
          'resolve',
          APP_SKILL_RULES.missing,
          file,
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
          'subset',
          APP_SKILL_RULES.form,
          folder.path,
          1,
          `local skill ${quote(name)}, listed in ${label}: ${read.why}`,
          'Fix the SKILL.md: frontmatter with only name and description, then plain text.',
        ),
      };
    }
    return { bytes: folder.bytes.length };
  }
  if (alias === CORE_PACK_ALIAS) {
    if (!Object.hasOwn(packs, CORE_PACK_ALIAS)) {
      return refused(
        'resolve',
        `${label}: ${quote(ref)} needs the core pack pinned in spec.packs (locked, under packs.allow)`,
        'Pin packs.core (factory install), or remove the ref.',
      );
    }
    if (!(ATTACHABLE_CORE_SKILLS as readonly string[]).includes(name)) {
      return refused(
        'resolve',
        `${label}: the core pack has no skill an app may attach named ${quote(name)}`,
        `Use one of: ${ATTACHABLE_CORE_SKILLS.map((s) => `core:${s}`).join(', ')}.`,
      );
    }
    return { bytes: 0 };
  }
  // Issue 14: an add-on pack's skill, while that pack is pinned in spec.packs (so locked, and under
  // packs.allow: the resolve layer refuses a pin outside it). Its name is checked against the locked
  // pack when a step starts (a missing one refuses the start, fail closed), as a core skill's is.
  if (!LOADED_ADD_ON_PACKS.includes(alias)) {
    return refused(
      'subset',
      `${label}: ${quote(ref)} names pack ${quote(alias)}; a skill is local, a core pack skill or a skill of a pinned add-on pack (${LOADED_ADD_ON_PACKS.join(', ')})`,
      'Copy the skill into .factory/skills/<name>/ (reviewed in a pull request), or pin the add-on pack that ships it.',
    );
  }
  if (!Object.hasOwn(packs, alias)) {
    return refused(
      'resolve',
      `${label}: ${quote(ref)} needs the ${alias} pack pinned in spec.packs (locked, under packs.allow)`,
      `Pin packs.${alias} (factory install), or remove the ref.`,
    );
  }
  // ---- AU-19: `visual:<name>` joins the app's triage and spec steps; its names are fixed. ----
  if (alias === VISUAL_SKILLS_ALIAS && !(ATTACHABLE_VISUAL_SKILLS as readonly string[]).includes(name)) {
    return refused(
      'resolve',
      `${label}: the visual pack has no skill named ${quote(name)}`,
      `Use one of: ${ATTACHABLE_VISUAL_SKILLS.map((s) => `visual:${s}`).join(', ')}.`,
    );
  }
  // ---- end AU-19 ----
  return { bytes: 0 };
}

/**
 * Every listed skill resolves: a local one has a well-formed `SKILL.md`, a pack one names the
 * pinned core pack (declared in `spec.packs`, so locked and under `packs.allow`) and a core skill an
 * app may attach, or a pinned add-on pack; each app gets at most `APP_SKILLS_MAX` skills and
 * `APP_SKILLS_TOTAL_MAX_BYTES` of local text, the factory-wide tier (`spec.skills`) included.
 * Each local skill folder gets a notice saying whether it is loaded, and for which apps and steps.
 */
export function checkAppSkills(tree: Tree): AppSkillFindings {
  const out: AppSkillFindings = { problems: [], notices: [] };
  if (tree.mode !== 'factory') return out;
  const f = tree.factory;
  const file = factoryPath(tree);
  const packs = (f?.parsed.value as Factory | undefined)?.spec.packs ?? {};
  const listed = listedSkills(f);
  const at = (...path: (string | number)[]) => (f ? f.parsed.locate(['spec', ...path]) : null);
  /** Each list's refs, checked once: the local bytes of a ref that resolved (0 for a pack skill). */
  const check = (refs: readonly string[], label: string, path: string[]): Map<string, number> => {
    const bytes = new Map<string, number>();
    refs.forEach((ref, i) => {
      const r = checkRef(tree, packs, ref, label, at(...path, i));
      if ('problem' in r) out.problems.push(r.problem);
      else bytes.set(ref, r.bytes);
    });
    return bytes;
  };
  const factoryBytes = check(listed.factory, 'spec.skills', ['skills']);
  if (listed.factory.length > APP_SKILLS_MAX) {
    out.problems.push(
      problem(
        'subset',
        APP_SKILL_RULES.count,
        file,
        at('skills'),
        `spec.skills lists ${listed.factory.length} skills; at most ${APP_SKILLS_MAX} (every app gets them)`,
        'Attach fewer skills, or merge two into one.',
      ),
    );
  }
  const usedBy = new Map<string, string[]>();
  for (const [app, own] of listed.apps) {
    const ownBytes = check(own ?? [], `apps.${app}.skills`, ['apps', app, 'skills']);
    const refs = tieredSkillRefs(listed.factory, own);
    if (refs.length === 0) continue;
    for (const ref of refs) if (splitRef(ref).alias === null) usedBy.set(ref, [...(usedBy.get(ref) ?? []), app]);
    // The caps hold for what the app gets; reported on the app's own list (or spec.skills when it has none).
    const line = own ? at('apps', app, 'skills') : at('skills');
    const tiers = listed.factory.length > 0 && own ? `spec.skills and apps.${app}.skills give app ${app}` : null;
    // spec.skills alone over the cap is reported once, above; an app with no list of its own gets
    // spec.skills alone.
    if (refs.length > APP_SKILLS_MAX && own && listed.factory.length <= APP_SKILLS_MAX) {
      out.problems.push(
        problem(
          'subset',
          APP_SKILL_RULES.count,
          file,
          line,
          tiers
            ? `${tiers} ${refs.length} skills; at most ${APP_SKILLS_MAX}`
            : `apps.${app}.skills lists ${refs.length} skills; at most ${APP_SKILLS_MAX}`,
          'Attach fewer skills, or merge two into one.',
        ),
      );
    }
    const bytes = refs.reduce((n, ref) => n + (factoryBytes.get(ref) ?? ownBytes.get(ref) ?? 0), 0);
    if (bytes > APP_SKILLS_TOTAL_MAX_BYTES) {
      out.problems.push(
        problem(
          'subset',
          APP_SKILL_RULES.size,
          file,
          line,
          tiers
            ? `${tiers} ${bytes} bytes of local skills; at most ${APP_SKILLS_TOTAL_MAX_BYTES} per app`
            : `${own ? `apps.${app}.skills` : 'spec.skills'}: the local skills hold ${bytes} bytes; at most ${APP_SKILLS_TOTAL_MAX_BYTES} per app`,
          'Shorten the skills, or attach fewer.',
        ),
      );
    }
  }
  // Issue 29: say whether each local skill is loaded. Never a refusal: the service does not read a
  // folder no list names (onboarding's drafts stay drafts until a person lists them).
  // With no app, spec.skills reaches no run: its local skills are noted as not loaded.
  const everyApp = new Set(listed.apps.length > 0 ? listed.factory.filter((r) => splitRef(r).alias === null) : []);
  for (const folder of [...tree.skills.values()].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const apps = usedBy.get(folder.name);
    if (everyApp.has(folder.name) || apps) {
      const who = everyApp.has(folder.name)
        ? 'every app (spec.skills)'
        : `app${(apps as string[]).length === 1 ? '' : 's'} ${(apps as string[]).join(', ')}`;
      out.notices.push(
        notice(
          folder.path,
          1,
          'skill-loaded',
          `local skill ${folder.name} is loaded for ${who} (steps ${APP_SKILL_STEP_KINDS.join(', ')})`,
        ),
      );
      continue;
    }
    const read = readLocalSkill(folder);
    const why = listed.factory.includes(folder.name)
      ? 'spec.skills lists it, but factory.yaml declares no app'
      : 'no app lists it';
    out.notices.push(
      notice(
        folder.path,
        1,
        'skill-not-loaded',
        `local skill ${folder.name} is not loaded: ${why}; add it to apps.<app>.skills (or spec.skills, for every app) in factory.yaml to give its text to that app's runs${read.ok ? '' : ` (listed, it would be refused: ${read.why})`}`,
      ),
    );
  }
  return out;
}

/**
 * Issue 14: a listed add-on pack skill needs its pack *on* (`resolvePacks`: the core pack resolved,
 * `factory.yaml` and the lock agreeing, the URL under `packs.allow`), not only declared: a
 * `security` pin that does not resolve is left off without a problem of its own, so the ref is
 * refused here (a run would refuse to start without it). One problem per list and pack.
 */
export function checkAddOnSkillPins(
  tree: Tree,
  on: Readonly<Partial<Record<'security' | 'newProduct' | 'visual', unknown>>>,
): SpecProblem[] {
  if (tree.mode !== 'factory') return [];
  const f = tree.factory;
  const declared = (f?.parsed.value as Factory | undefined)?.spec.packs ?? {};
  const resolved: Record<string, unknown> = {
    security: on.security,
    'new-product': on.newProduct,
    visual: on.visual,
  };
  const listed = listedSkills(f);
  const lists: [string, (string | number)[], string[]][] = [
    ['spec.skills', ['skills'], listed.factory],
    ...listed.apps.map(([app, own]): [string, (string | number)[], string[]] => [
      `apps.${app}.skills`,
      ['apps', app, 'skills'],
      own ?? [],
    ]),
  ];
  const out: SpecProblem[] = [];
  for (const [label, path, refs] of lists) {
    const seen = new Set<string>();
    refs.forEach((ref, i) => {
      const { alias } = splitRef(ref);
      if (alias === null || !Object.hasOwn(resolved, alias) || !Object.hasOwn(declared, alias)) return;
      if (resolved[alias] !== undefined || seen.has(alias)) return;
      seen.add(alias);
      out.push(
        problem(
          'resolve',
          APP_SKILL_RULES.pack,
          factoryPath(tree),
          f ? f.parsed.locate(['spec', ...path, i]) : null,
          `${label}: ${quote(ref)} needs the ${alias} pack on: factory.yaml and factory.lock pin the same source and ref, and its URL passes packs.allow`,
          `Run factory install --update so the lock pins packs.${alias}, add its URL to packs.allow, or remove the ref.`,
        ),
      );
    });
  }
  return out;
}

/**
 * One app's skills for `EffectiveConfig`: the factory-wide tier, then the app's own
 * (`tieredSkillRefs`), local bodies included. Call on an accepted tree.
 */
export function effectiveAppSkills(tree: Tree, app: string): EffectiveAppSkill[] {
  const listed = listedSkills(tree.factory);
  const own = listed.apps.find(([a]) => a === app)?.[1];
  return tieredSkillRefs(listed.factory, own).map((ref): EffectiveAppSkill => {
    const { alias, name } = splitRef(ref);
    if (alias !== null) return { ref, source: 'pack', alias, name };
    const folder = tree.skills.get(name);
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

/**
 * The local skill files the service reads with the `FACTORY_FILES` (at the same commit): one per
 * bare name `factory.yaml` lists, in `spec.skills` or an app's `skills`. Tolerant: an unreadable
 * `factory.yaml` lists none (the spec layers refuse it anyway), and only DNS-label names make a path.
 */
export function localSkillPaths(files: ReadonlyMap<string, Buffer | null>): string[] {
  const bytes = files.get('.factory/factory.yaml') ?? files.get('./.factory/factory.yaml') ?? null;
  if (!bytes) return [];
  let doc: unknown;
  try {
    doc = parseYamlValue(bytes.toString('utf8'));
  } catch {
    return [];
  }
  const spec = isRecord(doc) && isRecord(doc.spec) ? doc.spec : {};
  const apps = isRecord(spec.apps) ? spec.apps : {};
  const lists = [spec.skills, ...Object.values(apps).map((a) => (isRecord(a) ? a.skills : undefined))];
  const out = new Set<string>();
  for (const skills of lists) {
    if (!Array.isArray(skills)) continue;
    for (const ref of skills.slice(0, APP_SKILLS_MAX * 2)) {
      if (typeof ref === 'string' && NAME_RE.test(ref)) out.add(localSkillPath(ref));
    }
  }
  return [...out].sort();
}
