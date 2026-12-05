// Reads a file map into a tree of parsed manifests (layers 1 and 2). Two layouts:
// - a factory: `.factory/{factory.yaml, models.yaml, factory.lock, policies/, agents/, skills/}`;
// - a pack repo (no `.factory/`, a root `pack.yaml`): `pack.yaml`, `agents/`, `policies/`, `skills/`.
// Keys are repo-relative paths with `/`; a null value means the file is absent.
import type { SpecProblem } from '@asf/api';
import { findHiddenText } from '@asf/api';
import type { ParsedYaml } from './parse.js';
import { decode, parseYaml, splitFrontmatter } from './parse.js';
import type { SpecNotice } from './problems.js';
import { notice, problem } from './problems.js';
import type { SchemaName } from './schemas.js';
import { validateSchema } from './schemas.js';

export const FACTORY_DIR = '.factory/';

export interface ManifestFile {
  readonly path: string;
  readonly kind: SchemaName;
  /** The name the file path gives (policies, agents), else null. */
  readonly fileName: string | null;
  readonly parsed: ParsedYaml;
  /** Agent files: the Markdown body after the frontmatter. */
  readonly body: string | null;
}

export interface SkillFolder {
  readonly path: string;
  readonly name: string;
  /** AU-8: the `SKILL.md` bytes, read by `app-skills.ts` when an app lists the skill. */
  readonly bytes: Buffer;
}

export interface Tree {
  readonly mode: 'factory' | 'pack';
  /** `.factory/` or '' (a pack repo). */
  readonly base: string;
  readonly factory: ManifestFile | null;
  readonly models: ManifestFile | null;
  readonly lock: ManifestFile | null;
  readonly pack: ManifestFile | null;
  readonly policies: ReadonlyMap<string, ManifestFile>;
  readonly agents: ReadonlyMap<string, ManifestFile>;
  readonly skills: ReadonlyMap<string, SkillFolder>;
  readonly manifests: readonly ManifestFile[];
}

const DNS = '[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?';
const POLICY_FILE = new RegExp(`^policies/(${DNS})\\.yaml$`);
const AGENT_FILE = new RegExp(`^agents/(${DNS})\\.md$`);
const SKILL_FILE = new RegExp(`^skills/(${DNS})/SKILL\\.md$`);
const SKILL_ANY = new RegExp(`^skills/(${DNS})/.+$`);

type Slot =
  | { kind: SchemaName; fileName: string | null }
  | { kind: 'skill'; name: string }
  | { kind: 'skill-content' }
  | { kind: 'unexpected' }
  | { kind: 'ignored' };

function slotOf(rel: string, mode: 'factory' | 'pack'): Slot {
  if (mode === 'factory') {
    if (rel === 'factory.yaml') return { kind: 'factory', fileName: null };
    if (rel === 'models.yaml') return { kind: 'models', fileName: null };
    if (rel === 'factory.lock') return { kind: 'lock', fileName: null };
  } else if (rel === 'pack.yaml') {
    return { kind: 'pack', fileName: null };
  }
  const policy = POLICY_FILE.exec(rel);
  if (policy) return { kind: 'policy', fileName: policy[1] as string };
  const agent = AGENT_FILE.exec(rel);
  if (agent) return { kind: 'agent', fileName: agent[1] as string };
  const skill = SKILL_FILE.exec(rel);
  if (skill) return { kind: 'skill', name: skill[1] as string };
  if (SKILL_ANY.test(rel)) return { kind: 'skill-content' };
  if (/^(policies|agents|skills)\//.test(rel)) return { kind: 'unexpected' };
  return { kind: 'ignored' };
}

export interface TreeRead {
  tree: Tree;
  problems: SpecProblem[];
  notices: SpecNotice[];
}

function normalise(path: string): string {
  return path.startsWith('./') ? path.slice(2) : path;
}

/** Layers 1 and 2 over every manifest in the map. */
export function readTree(input: ReadonlyMap<string, Buffer | null>): TreeRead {
  const present = new Map<string, Buffer>();
  for (const [k, v] of input) if (v !== null) present.set(normalise(k), v);
  const hasFactoryDir = [...present.keys()].some((k) => k.startsWith(FACTORY_DIR));
  const mode: 'factory' | 'pack' = !hasFactoryDir && present.has('pack.yaml') ? 'pack' : 'factory';
  const base = mode === 'factory' ? FACTORY_DIR : '';

  const problems: SpecProblem[] = [];
  const notices: SpecNotice[] = [];
  const manifests: ManifestFile[] = [];
  const skills = new Map<string, SkillFolder>();

  for (const [path, bytes] of [...present].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!path.startsWith(base)) continue; // outside the tree: not a manifest
    const rel = path.slice(base.length);
    const slot = slotOf(rel, mode);
    if (slot.kind === 'ignored') {
      if (mode === 'factory')
        notices.push(notice(path, null, 'ignored-file', 'not part of the .factory/ layout; not read'));
      continue;
    }
    if (slot.kind === 'skill-content') continue;
    if (slot.kind === 'unexpected') {
      problems.push(
        problem(
          'resolve',
          'resolve.unexpected-file',
          path,
          null,
          'file does not fit the layout: policies/<name>.yaml, agents/<name>.md, skills/<name>/SKILL.md',
          'Rename it to the layout (names are DNS labels) or move it out of the folder.',
        ),
      );
      continue;
    }
    if (slot.kind === 'skill') {
      skills.set(slot.name, { path, name: slot.name, bytes });
      continue;
    }
    const decoded = decode(path, bytes);
    if (!decoded.ok) {
      problems.push(...decoded.problems);
      continue;
    }
    // A reviewer must see what the manifest says: no bidi controls or invisible characters.
    const hidden = findHiddenText(decoded.text).filter((h) => h.kind !== 'html-comment');
    if (hidden.length > 0) {
      problems.push(
        ...hidden.map((h) =>
          problem(
            'parse',
            'parse.hidden-text',
            path,
            h.line,
            `hidden character ${h.codePoint ?? ''} (${h.kind}) at column ${h.column}`,
            'Delete the character.',
          ),
        ),
      );
      continue;
    }
    let yamlText = decoded.text;
    let lineOffset = 0;
    let body: string | null = null;
    if (slot.kind === 'agent') {
      const fm = splitFrontmatter(decoded.text);
      if (!fm) {
        problems.push(
          problem(
            'parse',
            'parse.frontmatter',
            path,
            1,
            'agent file has no YAML frontmatter',
            'Start the file with `---`, the Agent manifest, and `---`.',
          ),
        );
        continue;
      }
      yamlText = fm.yaml;
      lineOffset = fm.lineOffset;
      body = fm.body;
    }
    const parsed = parseYaml(path, yamlText, lineOffset);
    if (!parsed.ok) {
      problems.push(...parsed.problems);
      continue;
    }
    const schemaProblems = validateSchema(slot.kind, path, parsed.parsed);
    problems.push(...schemaProblems);
    if (schemaProblems.length > 0) continue;
    manifests.push({ path, kind: slot.kind, fileName: slot.fileName, parsed: parsed.parsed, body });
  }

  const one = (kind: SchemaName): ManifestFile | null => manifests.find((m) => m.kind === kind) ?? null;
  const named = (kind: SchemaName): Map<string, ManifestFile> =>
    new Map(manifests.filter((m) => m.kind === kind).map((m) => [m.fileName as string, m]));
  return {
    tree: {
      mode,
      base,
      factory: one('factory'),
      models: one('models'),
      lock: one('lock'),
      pack: one('pack'),
      policies: named('policy'),
      agents: named('agent'),
      skills,
      manifests,
    },
    problems,
    notices,
  };
}
