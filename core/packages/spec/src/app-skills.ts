// AU-8 (issues 14 and 29): skills in tiers. `apps.<app>.skills` attaches local skills
// (`.factory/skills/<name>/SKILL.md`, in the control repo under the always-human `.factory/**`) or
// core pack skills (`core:<name>`, the pinned pack under `packs.allow`) to one app. One rule for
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
  VISUAL_SKILLS_ALIAS,
} from '@asf/api';
import { parse as parseYamlValue } from 'yaml';
import { CORE_PACK_ALIAS, splitRef } from './core-pack.js';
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

/** Each app's `skills` list as `factory.yaml` states it (apps without one left out). */
function listedSkills(f: ManifestFile | null): [string, string[]][] {
  const apps = (f?.parsed.value as Factory | undefined)?.spec.apps ?? {};
  return Object.entries(apps).flatMap(([app, a]) => (a.skills ? [[app, [...a.skills]] as [string, string[]]] : []));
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
 * Every listed skill resolves: a local one has a well-formed `SKILL.md`, a pack one names the
 * pinned core pack (declared in `spec.packs`, so locked and under `packs.allow`) and a core skill an
 * app may attach; at most `APP_SKILLS_MAX` per app and `APP_SKILLS_TOTAL_MAX_BYTES` of local text.
 * Each local skill folder gets a notice saying whether it is loaded, and for which apps and steps.
 */
export function checkAppSkills(tree: Tree): AppSkillFindings {
  const out: AppSkillFindings = { problems: [], notices: [] };
  if (tree.mode !== 'factory') return out;
  const f = tree.factory;
  const file = factoryPath(tree);
  const packs = (f?.parsed.value as Factory | undefined)?.spec.packs ?? {};
  const listed = listedSkills(f);
  const usedBy = new Map<string, string[]>();
  for (const [app, refs] of listed) {
    const line = f ? f.parsed.locate(['spec', 'apps', app, 'skills']) : null;
    const lineOf = (i: number) => (f ? f.parsed.locate(['spec', 'apps', app, 'skills', i]) : null);
    if (refs.length > APP_SKILLS_MAX) {
      out.problems.push(
        problem(
          'subset',
          APP_SKILL_RULES.count,
          file,
          line,
          `apps.${app}.skills lists ${refs.length} skills; at most ${APP_SKILLS_MAX}`,
          'Attach fewer skills, or merge two into one.',
        ),
      );
    }
    let bytes = 0;
    refs.forEach((ref, i) => {
      const { alias, name } = splitRef(ref);
      if (alias === null) {
        const folder = tree.skills.get(name);
        if (!folder) {
          out.problems.push(
            problem(
              'resolve',
              APP_SKILL_RULES.missing,
              file,
              lineOf(i),
              `apps.${app}.skills: local skill ${quote(name)} has no file ${localSkillPath(name)}`,
              `Add ${localSkillPath(name)} (frontmatter name and description, then the text), or remove the ref.`,
            ),
          );
          return;
        }
        usedBy.set(name, [...(usedBy.get(name) ?? []), app]);
        const read = readLocalSkill(folder);
        if (!read.ok) {
          out.problems.push(
            problem(
              'subset',
              APP_SKILL_RULES.form,
              folder.path,
              1,
              `local skill ${quote(name)}, listed in apps.${app}.skills: ${read.why}`,
              'Fix the SKILL.md: frontmatter with only name and description, then plain text.',
            ),
          );
          return;
        }
        bytes += folder.bytes.length;
        return;
      }
      // ---- AU-19: `visual:<name>`, a skill of the pinned visual pack (declared in spec.packs, so
      // locked and under packs.allow). It joins the app's triage and spec steps. ----
      if (alias === VISUAL_SKILLS_ALIAS) {
        if (!Object.hasOwn(packs, VISUAL_SKILLS_ALIAS)) {
          out.problems.push(
            problem(
              'resolve',
              APP_SKILL_RULES.pack,
              file,
              lineOf(i),
              `apps.${app}.skills: ${quote(ref)} needs the visual pack pinned in spec.packs (locked, under packs.allow)`,
              'Pin packs.visual (factory install), or remove the ref.',
            ),
          );
        } else if (!(ATTACHABLE_VISUAL_SKILLS as readonly string[]).includes(name)) {
          out.problems.push(
            problem(
              'resolve',
              APP_SKILL_RULES.pack,
              file,
              lineOf(i),
              `apps.${app}.skills: the visual pack has no skill named ${quote(name)}`,
              `Use one of: ${ATTACHABLE_VISUAL_SKILLS.map((s) => `visual:${s}`).join(', ')}.`,
            ),
          );
        }
        return;
      }
      // ---- end AU-19 ----
      if (alias !== CORE_PACK_ALIAS) {
        out.problems.push(
          problem(
            'subset',
            APP_SKILL_RULES.pack,
            file,
            lineOf(i),
            `apps.${app}.skills: ${quote(ref)} names pack ${quote(alias)}; an app attaches local skills or core pack skills only (an add-on pack's skills join only its own steps)`,
            'Copy the skill into .factory/skills/<name>/ (reviewed in a pull request), or use a core skill.',
          ),
        );
        return;
      }
      if (!Object.hasOwn(packs, CORE_PACK_ALIAS)) {
        out.problems.push(
          problem(
            'resolve',
            APP_SKILL_RULES.pack,
            file,
            lineOf(i),
            `apps.${app}.skills: ${quote(ref)} needs the core pack pinned in spec.packs (locked, under packs.allow)`,
            'Pin packs.core (factory install), or remove the ref.',
          ),
        );
        return;
      }
      if (!(ATTACHABLE_CORE_SKILLS as readonly string[]).includes(name)) {
        out.problems.push(
          problem(
            'resolve',
            APP_SKILL_RULES.pack,
            file,
            lineOf(i),
            `apps.${app}.skills: the core pack has no skill an app may attach named ${quote(name)}`,
            `Use one of: ${ATTACHABLE_CORE_SKILLS.map((s) => `core:${s}`).join(', ')}.`,
          ),
        );
      }
    });
    if (bytes > APP_SKILLS_TOTAL_MAX_BYTES) {
      out.problems.push(
        problem(
          'subset',
          APP_SKILL_RULES.size,
          file,
          line,
          `apps.${app}.skills: the local skills hold ${bytes} bytes; at most ${APP_SKILLS_TOTAL_MAX_BYTES} per app`,
          'Shorten the skills, or attach fewer.',
        ),
      );
    }
  }
  // Issue 29: say whether each local skill is loaded. Never a refusal: the service does not read a
  // folder no app lists (onboarding's drafts stay drafts until a person lists them).
  for (const folder of [...tree.skills.values()].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const apps = usedBy.get(folder.name);
    if (apps) {
      out.notices.push(
        notice(
          folder.path,
          1,
          'skill-loaded',
          `local skill ${folder.name} is loaded for app${apps.length === 1 ? '' : 's'} ${apps.join(', ')} (steps ${APP_SKILL_STEP_KINDS.join(', ')})`,
        ),
      );
      continue;
    }
    const read = readLocalSkill(folder);
    out.notices.push(
      notice(
        folder.path,
        1,
        'skill-not-loaded',
        `local skill ${folder.name} is not loaded: no app lists it; add it to apps.<app>.skills in factory.yaml to give its text to that app's runs${read.ok ? '' : ` (listed, it would be refused: ${read.why})`}`,
      ),
    );
  }
  return out;
}

/** One app's attached skills for `EffectiveConfig` (local bodies included). Call on an accepted tree. */
export function effectiveAppSkills(tree: Tree, app: string): EffectiveAppSkill[] {
  const refs = listedSkills(tree.factory).find(([a]) => a === app)?.[1] ?? [];
  return refs.map((ref): EffectiveAppSkill => {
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
 * bare name an app lists in `factory.yaml`. Tolerant: an unreadable `factory.yaml` lists none (the
 * spec layers refuse it anyway), and only DNS-label names make a path.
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
  const out = new Set<string>();
  for (const a of Object.values(apps)) {
    const skills = isRecord(a) && Array.isArray(a.skills) ? a.skills : [];
    for (const ref of skills.slice(0, APP_SKILLS_MAX * 2)) {
      if (typeof ref === 'string' && NAME_RE.test(ref)) out.add(localSkillPath(ref));
    }
  }
  return [...out].sort();
}
