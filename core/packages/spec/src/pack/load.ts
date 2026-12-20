// `loadPack` (plan-v0.3 §3.5, invariant 24): builds the `CorePack` from a fetched pack tree's
// files. **Files only**: the input is a map of paths to bytes, and only `pack.yaml`, `agents/`,
// `skills/`, `kit/` and `policies/` are read, as text or YAML data. Nothing from the tree is
// imported, required, built, evaluated or executed; `package.json`, `.js` and every other file
// is never looked at. `triageStdin` is built from a text template with exactly one request placeholder,
// replaced by concatenation (no pattern, no evaluation). The onboarding scripts are returned as
// text for the sandbox; the service never runs them.
// v0.5 (plan-v0.5 §4): the implementer's `spec.tools` is read into `PackAgent.tools`, held to the
// subset table's narrowing (`raise` only); `skills/raise/SKILL.md` is read when the pack ships it.
// v0.8 (plan-v0.8 3.6): `agents/sre.md`, when shipped, is read the same way into
// `CorePack.agents.sre` (`core:sre`): its card checked like the implementer's, its tools held to the
// same narrowing.
// v0.8 agentic defence (VS-2): `kit/scan.md` and the `scan` stdin sentence are read when shipped,
// both or neither; a pack without them loads as before and its `kitText` has no `scan`.
//
// Any problem refuses the whole pack (the caller keeps the last valid version: `PackRefused
// ('invalid')`). The tree hash is the caller's check (`treeHash` over `git ls-tree` entries).
import type {
  CorePack,
  LockedPack,
  OptionalKitStepKind,
  PackFile,
  PackKitStepKind,
  PackOrigin,
  PolicySpec,
  SpecProblem,
} from '@asf/api';
import { findHiddenText, formatSpecProblem, TRIAGE_NOTES_PLACEHOLDER, TRIAGE_STDIN_PLACEHOLDER } from '@asf/api';
import { policySpecOf } from '../combine.js';
import type { Agent } from '../generated/agent.js';
import type { Policy } from '../generated/policy.js';
import { parseYaml, splitFrontmatter } from '../parse.js';
import { problem, tidy } from '../problems.js';
import { resolveTree } from '../resolve.js';
import { checkSubset } from '../subset.js';
import { allowedToolsNarrow } from '../subset-table.js';
import type { Tree } from '../tree.js';
import { readTree } from '../tree.js';
import {
  PACK_AGENT_FILE,
  PACK_ANSWER_AGENT_FILE,
  PACK_CHECKS_RULE_FILE,
  PACK_KIT_COMPOSITION,
  PACK_KIT_FILES,
  PACK_MANIFEST_FILE,
  PACK_ONBOARD_SCRIPTS_DIR,
  PACK_OPTIONAL_KIT_FILES,
  PACK_OPTIONAL_SKILLS,
  PACK_OPTIONAL_STDIN_KINDS,
  PACK_REVIEW_COMPOSITION,
  PACK_SCRIPT_MAX_BYTES,
  PACK_SCRIPTS_MAX,
  PACK_SESSION_COMPOSITION,
  PACK_SKILL_DESCRIPTION_MAX,
  PACK_SKILLS,
  PACK_SRE_AGENT_FILE,
  PACK_STDIN_FILE,
  PACK_STDIN_KINDS,
  PACK_STDIN_SENTENCE_MAX,
  PACK_TEXT_MAX_BYTES,
  PACK_TRIAGE_STDIN_FILE,
  type PackKitPart,
  type PackKitSource,
  type PackOptionalKitPart,
  type PackOptionalSkillName,
  type PackSkillName,
  packSkillFile,
} from './layout.js';

export interface LoadPackInput {
  /** The pack tree's files by pack-relative path (`pack.yaml` at the root); null marks an absent file. */
  files: ReadonlyMap<string, Buffer | null>;
  /** The lock entry the tree was fetched for: `source` and `version`. Null: a local folder (tests). */
  lock?: LockedPack | null;
  /** Instead of `lock`: the commit and hash only (the version is then the commit's). */
  origin?: PackOrigin | null;
}

export type PackLoadResult =
  | {
      ok: true;
      pack: CorePack;
      /** The pack's policies by name (`policies/<name>.yaml`), for `loadWithPack`. Core ships none. */
      policies: ReadonlyMap<string, PolicySpec>;
    }
  | { ok: false; problems: SpecProblem[] };

/** The top-level folders whose manifests `readTree` parses (kit is read below, by name). */
const MANIFEST_DIRS = ['agents/', 'skills/', 'policies/'] as const;

// C0 controls but tab and newline, DEL and C1 controls (carriage returns included).
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

class Reader {
  readonly problems: SpecProblem[] = [];
  constructor(private readonly files: ReadonlyMap<string, Buffer>) {}

  add(rule: string, file: string, line: number | null, message: string, fix: string): void {
    this.problems.push(problem('parse', rule, file, line, message, fix));
  }

  /**
   * A text file: present, within `max` bytes, strict UTF-8, no control or hidden character.
   * `script` allows what a shell script may hold (comment-like text), never invisible or bidi.
   */
  text(file: string, max: number, script = false): string | null {
    const bytes = this.files.get(file);
    if (!bytes) {
      this.add('pack.missing-file', file, null, 'the pack file is missing', 'Ship the file in the pack.');
      return null;
    }
    if (bytes.length > max) {
      this.add('pack.too-large', file, null, `the file is ${bytes.length} bytes; at most ${max}`, 'Shorten it.');
      return null;
    }
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      this.add('pack.encoding', file, null, 'the file is not valid UTF-8', 'Save it as UTF-8.');
      return null;
    }
    const lines = text.split('\n');
    const bad = lines.findIndex((l) => CONTROL.test(l));
    if (bad >= 0) {
      this.add('pack.control-char', file, bad + 1, 'a control character (carriage returns included)', 'Delete it.');
      return null;
    }
    const hidden = findHiddenText(text).filter((h) => !script || h.kind === 'invisible' || h.kind === 'bidi');
    if (hidden.length > 0) {
      const h = hidden[0] as (typeof hidden)[number];
      this.add('pack.hidden-text', file, h.line, `hidden text (${h.kind}) at column ${h.column}`, 'Delete it.');
      return null;
    }
    return text;
  }
}

function trimBlankLines(text: string): string {
  const lines = text.split('\n');
  let start = 0;
  while (start < lines.length && (lines[start] as string).trim() === '') start++;
  let end = lines.length;
  while (end > start && (lines[end - 1] as string).trim() === '') end--;
  return lines.slice(start, end).join('\n');
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function readSkill(r: Reader, name: PackSkillName | PackOptionalSkillName): string | null {
  const file = packSkillFile(name);
  const text = r.text(file, PACK_TEXT_MAX_BYTES);
  if (text === null) return null;
  const fm = splitFrontmatter(text);
  if (!fm) {
    r.add('pack.frontmatter', file, 1, 'SKILL.md has no frontmatter', 'Start it with name and description.');
    return null;
  }
  const parsed = parseYaml(file, fm.yaml, fm.lineOffset);
  if (!parsed.ok) {
    r.problems.push(...parsed.problems);
    return null;
  }
  const v = parsed.parsed.value;
  const keys = isRecord(v) ? Object.keys(v).sort() : [];
  if (!isRecord(v) || keys.join(',') !== 'description,name' || typeof v.description !== 'string') {
    r.add('pack.frontmatter', file, 1, 'the frontmatter must hold exactly name and description', 'Fix it.');
    return null;
  }
  if (v.name !== name) {
    r.add('pack.name-mismatch', file, 2, `name must equal the folder name ${name}`, `Set name: ${name}.`);
    return null;
  }
  if (v.description.trim() === '' || v.description.length > PACK_SKILL_DESCRIPTION_MAX) {
    r.add('pack.frontmatter', file, 3, 'the description is empty or too long', 'Write one short description.');
    return null;
  }
  const body = trimBlankLines(fm.body);
  if (body === '') {
    r.add('pack.empty', file, null, 'the skill has no body', 'Write the skill below the frontmatter.');
    return null;
  }
  return body;
}

type Kit = Record<PackKitPart, string> & Partial<Record<PackOptionalKitPart, string>>;

function readKit(r: Reader, present: ReadonlyMap<string, Buffer>): Kit | null {
  const out: Partial<Record<PackKitPart | PackOptionalKitPart, string>> = {};
  const optional = (Object.entries(PACK_OPTIONAL_KIT_FILES) as [PackOptionalKitPart, string][]).filter(([, f]) =>
    present.has(f),
  );
  const parts = [...(Object.entries(PACK_KIT_FILES) as [PackKitPart, string][]), ...optional];
  for (const [part, file] of parts) {
    const text = r.text(file, PACK_TEXT_MAX_BYTES);
    if (text === null) continue;
    const body = trimBlankLines(text);
    if (body === '') r.add('pack.empty', file, null, 'the kit text is empty', 'Write it.');
    else out[part] = body;
  }
  return Object.keys(out).length === parts.length ? (out as Kit) : null;
}

type Stdin = Record<(typeof PACK_STDIN_KINDS)[number], string> & Partial<Record<OptionalKitStepKind, string>>;

function readStdin(r: Reader): Stdin | null {
  const file = PACK_STDIN_FILE;
  const text = r.text(file, PACK_TEXT_MAX_BYTES);
  if (text === null) return null;
  const parsed = parseYaml(file, text);
  if (!parsed.ok) {
    r.problems.push(...parsed.problems);
    return null;
  }
  const v = parsed.parsed.value;
  const optional = isRecord(v) ? PACK_OPTIONAL_STDIN_KINDS.filter((k) => Object.hasOwn(v, k)) : [];
  if (!isRecord(v) || Object.keys(v).sort().join(',') !== [...PACK_STDIN_KINDS, ...optional].sort().join(',')) {
    r.add(
      'pack.stdin',
      file,
      1,
      `the file must map exactly ${PACK_STDIN_KINDS.join(', ')} (and ${PACK_OPTIONAL_STDIN_KINDS.join(', ')} with its kit text)`,
      'Fix the keys.',
    );
    return null;
  }
  for (const kind of [...PACK_STDIN_KINDS, ...optional]) {
    const s = v[kind];
    const line = parsed.parsed.locate([kind]);
    if (typeof s !== 'string' || s.trim() === '' || s.includes('\n') || s.length > PACK_STDIN_SENTENCE_MAX) {
      r.add('pack.stdin', file, line, `the ${kind} sentence must be one non-empty line`, 'Fix the sentence.');
      return null;
    }
  }
  return v as Stdin;
}

/** The template's fixed text: up to the notes' line (null: it has none), and from there to the request. */
interface TriageTemplate {
  readonly beforeNotes: string | null;
  readonly beforeRequest: string;
}

/** The text before the request's placeholder; the masked request follows it to the end of input. */
function readTriageStdin(r: Reader): TriageTemplate | null {
  const file = PACK_TRIAGE_STDIN_FILE;
  const text = r.text(file, PACK_TEXT_MAX_BYTES);
  if (text === null) return null;
  const parts = text.split(TRIAGE_STDIN_PLACEHOLDER);
  if (parts.length !== 2) {
    r.add(
      'pack.triage-stdin',
      file,
      null,
      `the template must hold ${TRIAGE_STDIN_PLACEHOLDER} exactly once (found ${parts.length - 1})`,
      'Keep one placeholder.',
    );
    return null;
  }
  // Nothing may follow the request: no text inside it can then close a delimiter early.
  if (parts[1] !== '') {
    r.add('pack.triage-stdin', file, null, `${TRIAGE_STDIN_PLACEHOLDER} must end the file`, 'Make it the last line.');
    return null;
  }
  const prefix = parts[0] as string;
  if (prefix.trim() === '') {
    r.add('pack.triage-stdin', file, null, 'the template has no text before the request', 'Frame the request.');
    return null;
  }
  const around = prefix.split(TRIAGE_NOTES_PLACEHOLDER);
  if (around.length === 1) return { beforeNotes: null, beforeRequest: prefix };
  if (around.length !== 2) {
    r.add(
      'pack.triage-stdin',
      file,
      null,
      `the template may hold ${TRIAGE_NOTES_PLACEHOLDER} once (found ${around.length - 1})`,
      'Keep one place for the notes.',
    );
    return null;
  }
  const [before, after] = around as [string, string];
  // A line of its own, so without notes the whole line goes and nothing of it is left behind.
  if (!(before === '' || before.endsWith('\n')) || !after.startsWith('\n')) {
    r.add(
      'pack.triage-stdin',
      file,
      null,
      `${TRIAGE_NOTES_PLACEHOLDER} must be alone on its line`,
      'Give it its own line.',
    );
    return null;
  }
  if (after.trim() === '') {
    r.add(
      'pack.triage-stdin',
      file,
      null,
      'the template has no text between the notes and the request',
      'Frame the request.',
    );
    return null;
  }
  return { beforeNotes: before, beforeRequest: after.slice(1) };
}

/**
 * `CorePack.triageStdin`, and `triageNotes` when the template has a place for notes. Concatenation
 * only: the notes and the request are never a pattern, a replacement string or a template.
 */
function triageStdinOf(t: TriageTemplate): Pick<CorePack, 'triageStdin' | 'triageNotes'> {
  const { beforeNotes, beforeRequest } = t;
  if (beforeNotes === null) return { triageStdin: (maskedRequest) => beforeRequest + maskedRequest };
  return {
    triageStdin: (maskedRequest, notes = '') =>
      `${beforeNotes}${notes === '' ? '' : `${notes}\n`}${beforeRequest}${maskedRequest}`,
    triageNotes: true,
  };
}

function safeRel(rel: string): boolean {
  return (
    rel.length > 0 &&
    rel.length <= 200 &&
    /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(rel) &&
    rel.split('/').every((s) => s !== '.' && s !== '..')
  );
}

function readScripts(r: Reader, paths: readonly string[]): PackFile[] | null {
  const rels = paths
    .filter((p) => p.startsWith(PACK_ONBOARD_SCRIPTS_DIR))
    .map((p) => p.slice(PACK_ONBOARD_SCRIPTS_DIR.length))
    .sort();
  if (rels.length === 0 || rels.length > PACK_SCRIPTS_MAX) {
    r.add(
      'pack.scripts',
      PACK_ONBOARD_SCRIPTS_DIR,
      null,
      `the onboard skill needs 1 to ${PACK_SCRIPTS_MAX} scripts (found ${rels.length})`,
      'Ship the onboarding scripts.',
    );
    return null;
  }
  const out: PackFile[] = [];
  for (const rel of rels) {
    const file = `${PACK_ONBOARD_SCRIPTS_DIR}${rel}`;
    if (!safeRel(rel)) {
      r.add('pack.script-path', file, null, 'the script path is not a plain relative path', 'Rename it.');
      continue;
    }
    const content = r.text(file, PACK_SCRIPT_MAX_BYTES, true);
    if (content !== null) out.push(Object.freeze({ pathRel: rel, content }));
  }
  return out.length === rels.length ? out : null;
}

/**
 * A pack Agent file: its card (null when unreadable or empty) and its `spec.tools`, held to the
 * subset table's narrowing (`raise` only). Undefined: the pack has no such agent.
 */
function readAgent(
  r: Reader,
  tree: Tree,
  name: 'implementer' | 'sre' | 'answer',
  file: string,
): { card: string | null; tools: string[] } | undefined {
  const agent = tree.agents.get(name);
  if (!agent) return undefined;
  const tools = [...((agent.parsed.value as Agent).spec.tools ?? [])];
  const narrowed = allowedToolsNarrow({ value: tools, keys: [], docPath: ['spec', 'tools'], factory: null });
  if (narrowed && 'refuse' in narrowed) {
    r.add(
      'pack.agent-tools',
      agent.path,
      agent.parsed.locate(['spec', 'tools', ...(narrowed.at ?? [])]),
      `a pack agent's tools: ${narrowed.refuse}`,
      narrowed.fix ?? 'Remove it.',
    );
  }
  const card = r.text(file, PACK_TEXT_MAX_BYTES) !== null ? trimBlankLines(agent.body ?? '') : null;
  return { card, tools };
}

function originOf(i: LoadPackInput): PackOrigin | null {
  if (i.lock) return { commit: i.lock.commit, contentHash: i.lock.contentHash };
  return i.origin ? { commit: i.origin.commit, contentHash: i.origin.contentHash } : null;
}

function versionOf(i: LoadPackInput): string {
  if (i.lock?.ref.startsWith('v')) return i.lock.ref.slice(1);
  const origin = originOf(i);
  return origin ? `0.0.0+${origin.commit.slice(0, 12)}` : '0.0.0-local';
}

/** Builds the `CorePack` from the pack tree's files. Reads text only; executes nothing. */
export function loadPack(i: LoadPackInput): PackLoadResult {
  const present = new Map<string, Buffer>();
  for (const [k, v] of i.files) if (v !== null) present.set(k.startsWith('./') ? k.slice(2) : k, v);

  // Manifests (pack.yaml, agents, policies, skill folders): parse, schema, resolve, subset.
  const manifests = new Map<string, Buffer | null>(
    [...present].filter(([k]) => k === PACK_MANIFEST_FILE || MANIFEST_DIRS.some((d) => k.startsWith(d))),
  );
  if (!manifests.has(PACK_MANIFEST_FILE)) {
    return {
      ok: false,
      problems: [
        problem('parse', 'pack.missing-file', PACK_MANIFEST_FILE, null, 'the pack has no pack.yaml', 'Add it.'),
      ],
    };
  }
  const read = readTree(manifests);
  if (read.problems.length > 0) return { ok: false, problems: tidy(read.problems) };
  const tree = read.tree;
  const r = new Reader(present);
  r.problems.push(...resolveTree(tree), ...checkSubset(tree).problems);

  const implementer = readAgent(r, tree, 'implementer', PACK_AGENT_FILE);
  if (implementer === undefined) {
    r.add('pack.missing-file', PACK_AGENT_FILE, null, 'the pack has no implementer agent', 'Add it.');
  }
  const card = implementer?.card ?? null;
  const tools = implementer?.tools ?? [];
  // v0.8: the sre card is optional; shipped, it must load like the implementer's.
  const sre = readAgent(r, tree, 'sre', PACK_SRE_AGENT_FILE);
  // v1.x ASK: the answer card is optional too; shipped, it loads like the others.
  const answer = readAgent(r, tree, 'answer', PACK_ANSWER_AGENT_FILE);
  const skills = Object.fromEntries(PACK_SKILLS.map((n) => [n, readSkill(r, n)])) as Record<
    PackSkillName,
    string | null
  >;
  // An optional skill is read when any file of its folder is shipped, so a half-shipped folder is
  // refused rather than skipped.
  const optional = new Map<PackOptionalSkillName, string | null>(
    PACK_OPTIONAL_SKILLS.filter((n) => [...present.keys()].some((k) => k.startsWith(`skills/${n}/`))).map((n) => [
      n,
      readSkill(r, n),
    ]),
  );
  const kit = readKit(r, present);
  const stdin = readStdin(r);
  // v0.8 agentic defence: an optional kind's kit text and stdin sentence come together.
  if (kit !== null && stdin !== null) {
    for (const kind of PACK_OPTIONAL_STDIN_KINDS) {
      if ((kit[kind] === undefined) !== (stdin[kind] === undefined)) {
        const [file, what] =
          kit[kind] === undefined ? [PACK_OPTIONAL_KIT_FILES[kind], 'kit text'] : [PACK_STDIN_FILE, 'stdin sentence'];
        r.add('pack.missing-file', file, null, `the ${kind} step has no ${what}`, 'Ship both or neither.');
      }
    }
  }
  const triageTemplate = readTriageStdin(r);
  const scripts = readScripts(r, [...present.keys()]);
  // autonomy AU-6: the checks rule, read when shipped (an older tag has none: nothing is appended).
  const checksRule = present.has(PACK_CHECKS_RULE_FILE) ? readChecksRule(r) : undefined;

  if (
    r.problems.length > 0 ||
    card === null ||
    card === '' ||
    sre?.card === null ||
    sre?.card === '' ||
    answer?.card === null ||
    answer?.card === '' ||
    kit === null ||
    stdin === null ||
    triageTemplate === null ||
    scripts === null ||
    PACK_SKILLS.some((n) => skills[n] === null) ||
    [...optional.values()].some((b) => b === null) ||
    checksRule === null
  ) {
    if (r.problems.length === 0) {
      const empty = card === '' || card === null ? PACK_AGENT_FILE : PACK_SRE_AGENT_FILE;
      r.add('pack.empty', empty, null, 'the role card is empty', 'Write it.');
    }
    return { ok: false, problems: tidy(r.problems) };
  }
  const body = (n: PackSkillName) => skills[n] as string;
  const answerSkill = optional.get('answer') ?? undefined;
  const part = (s: PackKitSource): string | undefined => {
    if (s === 'card') return card as string;
    if (s === 'card:answer') return answer?.card ?? undefined;
    if (s === 'skill:answer') return answerSkill === null ? undefined : answerSkill;
    if (s.startsWith('skill:')) return body(s.slice('skill:'.length) as PackSkillName);
    return kit[s as PackKitPart | PackOptionalKitPart];
  };
  const compose = (parts: readonly PackKitSource[]): string | null => {
    const texts = parts.map(part);
    return texts.every((t) => t !== undefined) ? `${texts.join('\n\n')}\n` : null;
  };
  // A kind whose optional part the pack does not ship has no kit text (its launch is refused).
  const kitText = Object.fromEntries(
    (Object.keys(PACK_KIT_COMPOSITION) as PackKitStepKind[]).flatMap((k) => {
      const t = compose(PACK_KIT_COMPOSITION[k]);
      return t === null ? [] : [[k, t]];
    }),
  ) as CorePack['kitText'];
  const skill = (n: PackSkillName) => Object.freeze({ name: `core:${n}`, body: `${body(n)}\n` });
  const raise = optional.get('raise');

  const policies = new Map(
    [...tree.policies].map(([name, m]) => [name, structuredClone(policySpecOf(m.parsed.value as Policy))]),
  );
  const pack: CorePack = {
    name: 'core',
    version: versionOf(i),
    agents: {
      implementer: Object.freeze({
        name: 'core:implementer',
        card: `${card}\n`,
        // Set only when the Agent lists a tool, so a pack without one is the same value as before.
        ...(tools.length > 0 ? { tools: Object.freeze([...new Set(tools)]) } : {}),
      }),
      // v0.8: set only when the pack ships `agents/sre.md`.
      ...(sre
        ? {
            sre: Object.freeze({
              name: 'core:sre',
              card: `${sre.card}\n`,
              ...(sre.tools.length > 0 ? { tools: Object.freeze([...new Set(sre.tools)]) } : {}),
            }),
          }
        : {}),
      // v1.x ASK: set only when the pack ships `agents/answer.md`.
      ...(answer
        ? {
            answer: Object.freeze({
              name: 'core:answer',
              card: `${answer.card}\n`,
              ...(answer.tools.length > 0 ? { tools: Object.freeze([...new Set(answer.tools)]) } : {}),
            }),
          }
        : {}),
    },
    skills: Object.freeze({
      triage: skill('triage'),
      verify: skill('verify'),
      interview: skill('interview'),
      spec: skill('spec'),
      onboard: skill('onboard'),
      ...(raise ? { raise: Object.freeze({ name: 'core:raise', body: `${raise}\n` }) } : {}),
      ...(answerSkill ? { answer: Object.freeze({ name: 'core:answer', body: `${answerSkill}\n` }) } : {}),
      ...((m) => (m ? { migrate: Object.freeze({ name: 'core:migrate', body: `${m}\n` }) } : {}))(
        optional.get('migrate'),
      ),
      // autonomy AU-4: `core:review`, when the pack ships it.
      ...((m) => (m ? { review: Object.freeze({ name: 'core:review', body: `${m}\n` }) } : {}))(optional.get('review')),
    }),
    kitText: Object.freeze(kitText),
    stdin: Object.freeze({ ...stdin }),
    ...triageStdinOf(triageTemplate),
    sessionKitText: compose(PACK_SESSION_COMPOSITION) as string,
    onboardScripts: Object.freeze(scripts),
    source: ((o) => (o ? Object.freeze(o) : null))(originOf(i)),
    // `CorePack.policies` (request V3-2): set only when the pack ships one, so a pack without
    // policies (core) is the same value as before.
    ...(policies.size > 0 ? { policies: Object.freeze(Object.fromEntries(policies)) } : {}),
    // autonomy AU-4, AU-6: set only when the pack ships the review skill or the checks rule, so an
    // older pack is the same value as before.
    ...autonomyOf(
      PACK_REVIEW_COMPOSITION.map((p) => kit[p]).join('\n\n'),
      optional.get('review') ?? undefined,
      checksRule,
    ),
  };
  return { ok: true, pack: Object.freeze(pack), policies };
}

// ---- autonomy AU-4, AU-6 ----
function readChecksRule(r: Reader): string | null {
  const text = r.text(PACK_CHECKS_RULE_FILE, PACK_TEXT_MAX_BYTES);
  if (text === null) return null;
  const body = trimBlankLines(text);
  if (body === '') {
    r.add('pack.empty', PACK_CHECKS_RULE_FILE, null, 'the checks rule is empty', 'Write it.');
    return null;
  }
  return body;
}

/** `CorePack.autonomy`: the review kit (`run`, then `core:review`) and the checks rule, each when shipped. */
export function autonomyOf(
  run: string,
  review: string | undefined,
  checksRule: string | undefined,
): Pick<CorePack, 'autonomy'> {
  if (review === undefined && checksRule === undefined) return {};
  return {
    autonomy: Object.freeze({
      ...(review !== undefined ? { review: Object.freeze({ kitText: `${run}\n\n${review}\n` }) } : {}),
      ...(checksRule !== undefined ? { checksRule: `${checksRule}\n` } : {}),
    }),
  };
}
// ---- end AU-4, AU-6 ----

/** `loadPack` refused the files (the caller's `PackRefused('invalid')`). */
export class PackLoadError extends Error {
  override readonly name = 'PackLoadError';
  constructor(readonly problems: readonly SpecProblem[]) {
    super(`pack refused: ${problems.slice(0, 3).map(formatSpecProblem).join('; ')}`);
  }
}

/**
 * `loadPack` in the shape the service's `PackSource` takes (`PackLoader`): the pack, or a thrown
 * `PackLoadError`. Its `source` is `origin`. The pack's policies ride on `CorePack.policies`;
 * listing a `core:` policy is refused by `SpecApi.load`, so apply passes them to `loadWithPack`.
 */
export function loadPackOrThrow(i: { files: ReadonlyMap<string, Buffer>; origin: PackOrigin }): CorePack {
  const r = loadPack({ files: i.files, origin: i.origin });
  if (!r.ok) throw new PackLoadError(r.problems);
  return r.pack;
}
