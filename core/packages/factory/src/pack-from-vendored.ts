// `packFromVendored` (plan-ofs §6.5, §8.6, WP4): the in-memory `CorePack` and `AddOnPackContents`
// built from the vendored files of a control repo's `.factory/`, so the service can read packs from
// code instead of `loadPack`/`loadAddOnPack` (WP6b). It must deep-equal what those return for the
// same pack commit; `core/e2e/src/ofs-pack-from-vendored.test.ts` proves it.
//
// **Files only**, as text or YAML data; nothing is executed. Each stage's `x-asf.compose` (in the
// pack's blueprint fragment) names its fixed kit: `prompt` is the stage file, `body` the worker body
// (the agent card), `skill:<name>` a worker skill (`workers/<w>/skills/<name>/`) or, for an add-on's
// stage, a pack skill (`skills/<name>/`). Composition uses bodies only, never frontmatter, and joins
// the parts as `loadPack` does. There is no other prompt assembler: the runtime additions (app,
// visual and new-product skills, raise, checks, the sre card swap, stdin) stay in service code.
//
// Any problem refuses the pack (`vendored-pack-invalid`), and a lock-listed file whose bytes differ
// from the lock refuses it too (`vendored-file-changed`): fail closed, as `loadPack` does.
import {
  type AddOnPack,
  type AddOnPackContents,
  type CorePack,
  findHiddenText,
  isAddOnPack,
  type PackAgent,
  type PackFile,
  type PackOrigin,
  type PackSkill,
  RAISE_TOOL,
  TRIAGE_NOTES_PLACEHOLDER,
  TRIAGE_STDIN_PLACEHOLDER,
  type V08StepKind,
} from '@asf/api';
import { type Diagnostic, type OfsDoc, parseMarkdownResource, parseYamlResource, sha256 } from '@asf/ofs';
import { diag, type FactoryDiagnostic } from './diagnostics.js';
import { vendoredAssets, vendoredBlueprint } from './vendor.js';

/** The vendored files by `.factory/`-relative path; a string is UTF-8 text. */
export type VendoredFiles = ReadonlyMap<string, string | Uint8Array>;

/** What a lock entry says about where a pack came from (lock v2 `packs.<alias>`, WP5). */
export interface VendoredPin {
  readonly git: string;
  readonly ref: string;
  readonly commit: string;
  readonly contentHash: string;
  readonly path?: string;
}

/** A lock v2 entry: the pin and every vendored path of the pack → `sha256:<hex>` of its bytes. */
export interface VendoredLockPack extends VendoredPin {
  readonly files: Readonly<Record<string, string>>;
}

/** The part of lock v2 `packFromVendored` reads. `core` is required, as in lock v1. */
export interface VendoredLock {
  readonly packs: { readonly core: VendoredLockPack } & { readonly [K in AddOnPack]?: VendoredLockPack };
}

export type PackFromVendoredResult<T> = { ok: true; value: T } | { ok: false; diagnostics: FactoryDiagnostic[] };

// ---- the fixed tables (plan-ofs §6.4, §6.5) ----

/** Which core blueprint stage composes each step kind's `CorePack.kitText`. */
export const KIT_STAGES = {
  triage: 'triage',
  build: 'build',
  fix: 'fix',
  verify: 'verify',
  spec: 'spec',
  onboard: 'onboard',
  ask: 'ask',
} as const satisfies Readonly<Record<V08StepKind | 'ask', string>>;
/** `CorePack.sessionKitText` and `autonomy.review.kitText`. */
export const SESSION_STAGE = 'session';
export const REVIEW_STAGE = 'review';
/**
 * `CorePack.kitText.scan` is core's scan rules alone (`stages/scan.md`): no core stage composes it.
 * The add-on stages that use it (`scan-*`) add their worker's card and skill (`addOnKitText`).
 */
export const SCAN_STAGE_FILE = 'stages/scan.md';
/**
 * Stages that compose the same kit as another stage: event runs swap the implementer's card for the
 * sre card (`sreKitText`), and a conflict fix is a fix-kind step. The test checks each pair.
 */
export const SIBLING_STAGES: Readonly<Record<string, string>> = {
  'conflict-fix': 'fix',
  'event-build': 'build',
  'event-fix': 'fix',
  'event-conflict-fix': 'fix',
};

/** `CorePack.skills` by key → the vendored skill directory name (worker skill or pack skill, §5.4). */
export const CORE_SKILL_DIRS = {
  triage: 'core-kit-triage',
  verify: 'core-verify',
  interview: 'core-interview',
  spec: 'core-spec',
  onboard: 'core-kit-onboard',
  raise: 'core-raise',
  answer: 'core-kit-answer',
  migrate: 'core-migrate',
  review: 'core-review',
} as const;
type CoreSkillKey = keyof typeof CORE_SKILL_DIRS;
const REQUIRED_CORE_SKILLS = ['triage', 'verify', 'interview', 'spec', 'onboard'] as const;
/** AU-6's never-weaken-a-check rule (`CorePack.autonomy.checksRule`). */
export const CHECKS_SKILL_DIR = 'core-checks';
/** `CorePack.agents` key → the worker's `x-asf.agentRef`. */
const CORE_AGENTS = { implementer: 'core:implementer', sre: 'core:sre', answer: 'core:answer' } as const;
/** The core kit files (§8.3: `x-asf/kit/*`). */
export const STDIN_FILE = 'x-asf/kit/stdin.yaml';
export const TRIAGE_STDIN_FILE = 'x-asf/kit/triage-stdin.txt';
/** The onboarding scripts (`CorePack.onboardScripts`), under core's assets. */
export const ONBOARD_SCRIPTS_DIR = `${vendoredAssets('core')}onboard-scripts/`;
const STDIN_KINDS = ['build', 'fix', 'verify', 'spec', 'onboard'] as const;
const OPTIONAL_STDIN_KINDS = ['scan', 'ask'] as const;
/** The new-product skill's support files (`NewProductContents.files`), beside its SKILL.md. */
export const NEW_PRODUCT_SKILL_DIR = 'skills/new-product-new-product/';
const NEW_PRODUCT_FILE = /^((?:references|checklists|templates)\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.md)$/u;

// The legacy loaders' limits (`@asf/spec` `pack/layout.ts`, `pack/addon.ts`), restated: this package
// never imports the legacy reader.
const TEXT_MAX_BYTES = 16 * 1024;
const SCRIPT_MAX_BYTES = 256 * 1024;
const SCRIPTS_MAX = 32;
const STDIN_SENTENCE_MAX = 300;
const SKILL_DESCRIPTION_MAX = 1024;
const ADD_ON_ENTRIES_MAX = 16;
const NEW_PRODUCT_CAPS = { files: 32, bytes: 64 * 1024 } as const;
const NAME_RE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
// C0 controls but tab and newline, DEL and C1 controls (carriage returns included).
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

/** As `loadPack`: blank lines at both ends dropped, every other byte kept. */
export function trimBlankLines(text: string): string {
  const lines = text.split('\n');
  let start = 0;
  while (start < lines.length && (lines[start] as string).trim() === '') start++;
  let end = lines.length;
  while (end > start && (lines[end - 1] as string).trim() === '') end--;
  return lines.slice(start, end).join('\n');
}

/** How a pack's loader trims a body: core keeps inner whitespace (`trimBlankLines`), add-ons `trim()`. */
type Trim = (text: string) => string;
const CORE_TRIM: Trim = trimBlankLines;
const ADD_ON_TRIM: Trim = (t) => t.trim();

// ---- reading ----

class Reader {
  readonly out: FactoryDiagnostic[] = [];
  constructor(private readonly files: VendoredFiles) {}

  has(file: string): boolean {
    return this.files.has(file);
  }

  paths(): string[] {
    return [...this.files.keys()].sort();
  }

  bad(file: string, message: string, fix = 'run `factory install --frozen`; vendored files come from the pack'): null {
    this.out.push(diag('vendored-pack-invalid', file, message, fix));
    return null;
  }

  /** A text file: present, within `max` bytes, strict UTF-8, no control or hidden character. */
  text(file: string, max = TEXT_MAX_BYTES, script = false): string | null {
    const raw = this.files.get(file);
    if (raw === undefined) return this.bad(file, `${file} is missing`);
    const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
    if (bytes.length > max) return this.bad(file, `${file} is ${bytes.length} bytes; at most ${max}`);
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      return this.bad(file, `${file} is not valid UTF-8`);
    }
    if (text.split('\n').some((l) => CONTROL.test(l))) return this.bad(file, `${file} holds a control character`);
    const hidden = findHiddenText(text).filter((h) => !script || h.kind === 'invisible' || h.kind === 'bidi');
    if (hidden.length > 0) return this.bad(file, `${file} holds hidden text (${hidden[0]?.kind})`);
    return text;
  }

  /** A Markdown resource (frontmatter + body), strictly parsed (A0). */
  markdown(file: string): OfsDoc | null {
    const text = this.text(file);
    if (text === null) return null;
    const ds: Diagnostic[] = [];
    const doc = parseMarkdownResource(file, text, 'asf', ds);
    if (!doc || ds.some((d) => d.severity === 'error')) return this.bad(file, `${file} does not parse`);
    return doc;
  }

  /** A YAML mapping, strictly parsed (A0). */
  yaml(file: string): OfsDoc | null {
    const text = this.text(file);
    if (text === null) return null;
    const ds: Diagnostic[] = [];
    const doc = parseYamlResource(file, text, 'asf', ds);
    if (!doc || ds.some((d) => d.severity === 'error')) return this.bad(file, `${file} does not parse`);
    return doc;
  }

  /** A SKILL.md body: frontmatter exactly `name` (= its directory) and a one-line `description`. */
  skill(file: string, trim: Trim): string | null {
    const doc = this.markdown(file);
    if (!doc) return null;
    const dir = file.split('/').at(-2) ?? '';
    const v = doc.value;
    if (Object.keys(v).sort().join(',') !== 'description,name' || v.name !== dir) {
      return this.bad(file, `${file}: the frontmatter holds exactly name (${dir}) and description`);
    }
    if (
      typeof v.description !== 'string' ||
      v.description.trim() === '' ||
      v.description.length > SKILL_DESCRIPTION_MAX
    ) {
      return this.bad(file, `${file}: one short description`);
    }
    const body = trim(doc.body ?? '');
    if (body === '') return this.bad(file, `${file}: the skill has no body`);
    return body;
  }
}

/** A vendored worker: its directory name, `x-asf` metadata and body. */
interface Worker {
  readonly name: string;
  readonly file: string;
  readonly pack: string;
  readonly agentRef?: string;
  readonly tools?: readonly string[];
  readonly body: string;
}

function readWorkers(r: Reader): Map<string, Worker> {
  const out = new Map<string, Worker>();
  for (const file of r.paths()) {
    const m = /^workers\/([^/]+)\/worker\.md$/.exec(file);
    if (!m) continue;
    const doc = r.markdown(file);
    if (!doc) continue;
    const x = doc.value['x-asf'];
    if (!isRecord(x) || typeof x.pack !== 'string') {
      r.bad(file, `${file}: x-asf.pack names the worker's pack`);
      continue;
    }
    const tools = x.tools;
    if (tools !== undefined && !(Array.isArray(tools) && tools.every((t) => typeof t === 'string'))) {
      r.bad(file, `${file}: x-asf.tools is a list of names`);
      continue;
    }
    if (typeof x.agentRef === 'string') {
      const twin = [...out.values()].find((w) => w.agentRef === x.agentRef);
      if (twin) {
        r.bad(file, `${file}: x-asf.agentRef ${x.agentRef} is also ${twin.file}'s; an agent has one worker`);
        continue;
      }
    }
    out.set(m[1] as string, {
      name: m[1] as string,
      file,
      pack: x.pack,
      ...(typeof x.agentRef === 'string' ? { agentRef: x.agentRef } : {}),
      ...(tools !== undefined ? { tools: tools as string[] } : {}),
      body: doc.body ?? '',
    });
  }
  return out;
}

/**
 * A skill directory name vendored in more than one place (`skills/<n>/`, `workers/<w>/skills/<n>/`):
 * which copy a stage or `CorePack.skills` reads would depend on the order, so the pack is refused.
 */
function checkSkillDirs(r: Reader): void {
  const seen = new Map<string, string>();
  for (const file of r.paths()) {
    const m = /^(?:workers\/[^/]+\/)?skills\/([^/]+)\/SKILL\.md$/.exec(file);
    if (!m) continue;
    const had = seen.get(m[1] as string);
    if (had) r.bad(file, `${file}: the skill ${m[1]} is also vendored at ${had}; a skill has one directory`);
    else seen.set(m[1] as string, file);
  }
}

interface Stage {
  readonly name: string;
  readonly worker: string;
  readonly promptFile?: string;
  readonly compose: readonly string[];
}

function readStages(r: Reader, pack: string): Map<string, Stage> | null {
  const file = vendoredBlueprint(pack);
  const doc = r.yaml(file);
  if (!doc) return null;
  const stages = doc.value.stages;
  if (!isRecord(stages)) return r.bad(file, `${file}: the fragment has no stages`);
  const out = new Map<string, Stage>();
  for (const [name, raw] of Object.entries(stages)) {
    const x = isRecord(raw) ? raw['x-asf'] : undefined;
    const compose = isRecord(x) ? x.compose : undefined;
    if (!isRecord(raw) || typeof raw.worker !== 'string' || !Array.isArray(compose)) {
      r.bad(file, `${file}: stage ${name} has a worker and x-asf.compose`);
      continue;
    }
    const prompt = isRecord(raw.prompt) && typeof raw.prompt.file === 'string' ? raw.prompt.file : undefined;
    out.set(name, {
      name,
      worker: raw.worker,
      ...(prompt ? { promptFile: prompt } : {}),
      compose: compose.map(String),
    });
  }
  return out;
}

/**
 * One stage's fixed kit text (§6.5): its `compose` parts, each read as its loader reads it, joined
 * with a blank line and ending in a newline, as `loadPack` composes. Null when a part is missing or
 * empty (reported), or when `compose` is empty (the stage sends nothing to a model).
 */
function composeStage(
  r: Reader,
  stage: Stage,
  workers: ReadonlyMap<string, Worker>,
  trimBody: Trim,
  where: string,
): string | null {
  if (stage.compose.length === 0) return null;
  const parts: string[] = [];
  for (const part of stage.compose) {
    let text: string | null;
    if (part === 'prompt') {
      if (!stage.promptFile) return r.bad(where, `stage ${stage.name} composes prompt but has no prompt file`);
      const t = r.text(stage.promptFile);
      text = t === null ? null : trimBlankLines(t);
    } else if (part === 'body') {
      const w = workers.get(stage.worker);
      text = w ? trimBody(w.body) : r.bad(`workers/${stage.worker}/worker.md`, `stage ${stage.name}: no worker`);
    } else if (part.startsWith('skill:')) {
      const name = part.slice('skill:'.length);
      const own = `workers/${stage.worker}/skills/${name}/SKILL.md`;
      text = r.skill(r.has(own) ? own : `skills/${name}/SKILL.md`, trimBody);
    } else {
      return r.bad(where, `stage ${stage.name}: unknown compose part ${part}`);
    }
    if (text === null) return null;
    if (text === '') return r.bad(where, `stage ${stage.name}: the ${part} part is empty`);
    parts.push(text);
  }
  return `${parts.join('\n\n')}\n`;
}

function originOf(pin: VendoredPin | null): PackOrigin | null {
  return pin ? Object.freeze({ commit: pin.commit, contentHash: pin.contentHash }) : null;
}

/** As the legacy loaders: the tag's version, else the commit's, else local. */
function versionOf(pin: VendoredPin | null): string {
  if (pin?.ref.startsWith('v')) return pin.ref.slice(1);
  return pin ? `0.0.0+${pin.commit.slice(0, 12)}` : '0.0.0-local';
}

// ---- core ----

type Stdin = CorePack['stdin'];

function readStdin(r: Reader): Rec | null {
  const doc = r.yaml(STDIN_FILE);
  if (!doc) return null;
  const v = doc.value;
  const optional = OPTIONAL_STDIN_KINDS.filter((k) => Object.hasOwn(v, k));
  if (Object.keys(v).sort().join(',') !== [...STDIN_KINDS, ...optional].sort().join(',')) {
    return r.bad(
      STDIN_FILE,
      `the file must map exactly ${STDIN_KINDS.join(', ')} (and ${OPTIONAL_STDIN_KINDS.join(', ')})`,
    );
  }
  for (const kind of [...STDIN_KINDS, ...optional]) {
    const s = v[kind];
    if (typeof s !== 'string' || s.trim() === '' || s.includes('\n') || s.length > STDIN_SENTENCE_MAX) {
      return r.bad(STDIN_FILE, `the ${kind} sentence must be one non-empty line`);
    }
  }
  return v;
}

/** `CorePack.triageStdin` (and `triageNotes`), with `loadPack`'s template rules. Concatenation only. */
function readTriageStdin(r: Reader): Pick<CorePack, 'triageStdin' | 'triageNotes'> | null {
  const file = TRIAGE_STDIN_FILE;
  const text = r.text(file);
  if (text === null) return null;
  const parts = text.split(TRIAGE_STDIN_PLACEHOLDER);
  if (parts.length !== 2 || parts[1] !== '' || (parts[0] as string).trim() === '') {
    return r.bad(file, `the template must end with ${TRIAGE_STDIN_PLACEHOLDER}, once, after its text`);
  }
  const prefix = parts[0] as string;
  const around = prefix.split(TRIAGE_NOTES_PLACEHOLDER);
  if (around.length === 1) return { triageStdin: (maskedRequest) => prefix + maskedRequest };
  const [before, after] = around as [string, string];
  if (
    around.length !== 2 ||
    !(before === '' || before.endsWith('\n')) ||
    !after.startsWith('\n') ||
    after.trim() === ''
  ) {
    return r.bad(file, `${TRIAGE_NOTES_PLACEHOLDER} stands at most once, alone on its line, before the request's text`);
  }
  const beforeRequest = after.slice(1);
  return {
    triageStdin: (maskedRequest, notes = '') =>
      `${before}${notes === '' ? '' : `${notes}\n`}${beforeRequest}${maskedRequest}`,
    triageNotes: true,
  };
}

function readScripts(r: Reader): PackFile[] | null {
  const files = r.paths().filter((p) => p.startsWith(ONBOARD_SCRIPTS_DIR));
  if (files.length === 0 || files.length > SCRIPTS_MAX) {
    return r.bad(ONBOARD_SCRIPTS_DIR, `the onboard step needs 1 to ${SCRIPTS_MAX} scripts (found ${files.length})`);
  }
  const out: PackFile[] = [];
  for (const file of files) {
    const rel = file.slice(ONBOARD_SCRIPTS_DIR.length);
    if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(rel) || rel.split('/').some((s) => s === '.' || s === '..')) {
      r.bad(file, `${file}: not a plain relative path`);
      continue;
    }
    const content = r.text(file, SCRIPT_MAX_BYTES, true);
    if (content !== null) out.push(Object.freeze({ pathRel: rel, content }));
  }
  return out.length === files.length ? out : null;
}

function coreAgent(r: Reader, w: Worker): PackAgent | null {
  const tools = w.tools ?? [];
  if (tools.some((t) => t !== RAISE_TOOL))
    return r.bad(w.file, `${w.file}: a pack worker's tools are ${RAISE_TOOL} only`);
  const card = CORE_TRIM(w.body);
  if (card === '') return r.bad(w.file, `${w.file}: the agent card is empty`);
  return Object.freeze({
    name: w.agentRef as string,
    card: `${card}\n`,
    ...(tools.length > 0 ? { tools: Object.freeze([...new Set(tools)]) } : {}),
  });
}

/** The skill directory `dir`, as a worker skill of any core worker or a pack skill. */
function coreSkillFile(r: Reader, dir: string): string | undefined {
  if (r.has(`skills/${dir}/SKILL.md`)) return `skills/${dir}/SKILL.md`;
  return r.paths().find((p) => new RegExp(`^workers/[^/]+/skills/${dir}/SKILL\\.md$`).test(p));
}

/**
 * The core pack from the vendored files (§8.6). `pin`: the lock entry it was vendored from (source
 * and version, as `loadPack`'s); null for a lock-less read (tests), as `loadPack`'s local folder.
 */
export function corePackFromVendored(files: VendoredFiles, pin: VendoredPin | null): PackFromVendoredResult<CorePack> {
  const r = new Reader(files);
  checkSkillDirs(r);
  const workers = new Map([...readWorkers(r)].filter(([, w]) => w.pack === 'core'));
  const stages = readStages(r, 'core');
  const where = vendoredBlueprint('core');
  const stage = (name: string): string | null => {
    const s = stages?.get(name);
    if (!s) return r.bad(where, `the core fragment has no stage ${name}`);
    // A stage a CorePack field is built from must send its kit: an empty compose would leave it out.
    if (s.compose.length === 0) return r.bad(where, `stage ${name} composes nothing; its kit text is required`);
    return composeStage(r, s, workers, CORE_TRIM, where);
  };

  const kitText: Record<string, string> = {};
  for (const [kind, name] of Object.entries(KIT_STAGES)) {
    // `ask` is optional, as in `loadPack`: composed when its stage is there.
    if (kind === 'ask' && !stages?.has(name)) continue;
    const t = stage(name);
    if (t !== null) kitText[kind] = t;
  }
  if (r.has(SCAN_STAGE_FILE)) {
    const t = r.text(SCAN_STAGE_FILE);
    if (t !== null && trimBlankLines(t) !== '') kitText.scan = `${trimBlankLines(t)}\n`;
    else if (t !== null) r.bad(SCAN_STAGE_FILE, 'the scan rules are empty');
  }
  const sessionKitText = stage(SESSION_STAGE);
  const review = stages?.has(REVIEW_STAGE) ? stage(REVIEW_STAGE) : undefined;

  const agents: Partial<Record<keyof typeof CORE_AGENTS, PackAgent | null>> = {};
  for (const [key, ref] of Object.entries(CORE_AGENTS) as [keyof typeof CORE_AGENTS, string][]) {
    const w = [...workers.values()].find((x) => x.agentRef === ref);
    if (w) agents[key] = coreAgent(r, w);
    else if (key === 'implementer') r.bad(where, `no core worker has x-asf.agentRef ${ref}`);
  }

  const skills: Partial<Record<CoreSkillKey, PackSkill>> = {};
  for (const [key, dir] of Object.entries(CORE_SKILL_DIRS) as [CoreSkillKey, string][]) {
    const file = coreSkillFile(r, dir);
    if (!file) {
      if ((REQUIRED_CORE_SKILLS as readonly string[]).includes(key))
        r.bad(`skills/${dir}/SKILL.md`, `the ${dir} skill is missing`);
      continue;
    }
    const body = r.skill(file, CORE_TRIM);
    if (body !== null) skills[key] = Object.freeze({ name: `core:${key}`, body: `${body}\n` });
  }
  const checksFile = `skills/${CHECKS_SKILL_DIR}/SKILL.md`;
  const checksRule = r.has(checksFile) ? r.skill(checksFile, CORE_TRIM) : undefined;

  const stdin = readStdin(r);
  if (stdin !== null) {
    for (const kind of OPTIONAL_STDIN_KINDS) {
      if ((kitText[kind] === undefined) !== (stdin[kind] === undefined)) {
        r.bad(STDIN_FILE, `the ${kind} step has kit text or a stdin sentence, not both`);
      }
    }
  }
  const triage = readTriageStdin(r);
  const scripts = readScripts(r);

  if (r.out.length > 0 || stdin === null || triage === null || scripts === null || sessionKitText === null) {
    return { ok: false, diagnostics: r.out };
  }
  const implementer = agents.implementer as PackAgent;
  const pack: CorePack = {
    name: 'core',
    version: versionOf(pin),
    agents: {
      implementer,
      ...(agents.sre ? { sre: agents.sre } : {}),
      ...(agents.answer ? { answer: agents.answer } : {}),
    },
    skills: Object.freeze(skills as CorePack['skills']),
    kitText: Object.freeze(kitText as CorePack['kitText']),
    stdin: Object.freeze({ ...(stdin as unknown as Stdin) }),
    ...triage,
    sessionKitText,
    onboardScripts: Object.freeze(scripts),
    source: originOf(pin),
    ...(review !== undefined || checksRule !== undefined
      ? {
          autonomy: Object.freeze({
            ...(review ? { review: Object.freeze({ kitText: review }) } : {}),
            ...(checksRule ? { checksRule: `${checksRule}\n` } : {}),
          }),
        }
      : {}),
  };
  return { ok: true, value: Object.freeze(pack) };
}

// ---- add-ons ----

/**
 * An add-on pack's contents from the vendored files (§8.6), as `loadAddOnPack` builds them: its
 * workers (`x-asf.pack: <alias>`) as agents named by `x-asf.agentRef`, tools narrowed to `raise`;
 * its skills `skills/<alias>-<name>/` as `<alias>:<name>`. Text only; a pack switches nothing on.
 */
export function addOnPackFromVendored(
  alias: AddOnPack,
  files: VendoredFiles,
  pin: VendoredPin | null,
): PackFromVendoredResult<AddOnPackContents> {
  const r = new Reader(files);
  if (!isAddOnPack(alias)) {
    r.bad('factory.lock', `${String(alias)} is not an add-on pack`);
    return { ok: false, diagnostics: r.out };
  }
  checkSkillDirs(r);
  const agents: Record<string, PackAgent> = {};
  const all = [...readWorkers(r).values()].filter((w) => w.pack === alias);
  const own = all.slice(0, ADD_ON_ENTRIES_MAX);
  for (const w of own) {
    if (!NAME_RE.test(w.name) || w.agentRef !== `${alias}:${w.name}`) {
      r.bad(w.file, `${w.file}: x-asf.agentRef is ${alias}:${w.name}`);
      continue;
    }
    const tools = w.tools ?? [];
    if (tools.some((t) => t !== RAISE_TOOL))
      r.bad(w.file, `${w.file}: an add-on worker's tools are ${RAISE_TOOL} only`);
    const card = ADD_ON_TRIM(w.body);
    if (card === '') r.bad(w.file, `${w.file}: the card is empty`);
    agents[w.name] = Object.freeze({
      name: w.agentRef,
      card: `${card}\n`,
      tools: tools.length > 0 ? [RAISE_TOOL] : [],
    });
  }
  const skills: Record<string, PackSkill> = {};
  const prefix = `skills/${alias}-`;
  const skillFiles = r.paths().filter((p) => p.startsWith(prefix) && /^skills\/[^/]+\/SKILL\.md$/.test(p));
  for (const file of skillFiles.slice(0, ADD_ON_ENTRIES_MAX)) {
    const name = (file.split('/')[1] as string).slice(alias.length + 1);
    if (!NAME_RE.test(name)) {
      r.bad(file, `${file}: a skill name is a DNS label`);
      continue;
    }
    const body = r.skill(file, ADD_ON_TRIM);
    if (body !== null) skills[name] = Object.freeze({ name: `${alias}:${name}`, body: `${body}\n` });
  }
  // As `loadAddOnPack`: at most ADD_ON_ENTRIES_MAX of each, so at most twice that in all.
  if (all.length + skillFiles.length > 2 * ADD_ON_ENTRIES_MAX)
    r.bad(prefix, `the ${alias} pack vendors too many workers or skills`);
  if (own.length + skillFiles.length === 0) r.bad(prefix, `the ${alias} pack vendors no worker and no skill`);
  if (r.out.length > 0) return { ok: false, diagnostics: r.out };
  return {
    ok: true,
    value: Object.freeze({
      alias,
      version: versionOf(pin),
      agents: Object.freeze(agents),
      skills: Object.freeze(skills),
      source: originOf(pin),
    }),
  };
}

/**
 * The new-product skill's support files (`references/`, `checklists/`, `templates/` Markdown beside
 * its SKILL.md), by path relative to the skill directory, as the service's `newProductSkillFiles`
 * reads them from a fetched pack. Any other file there is never read.
 */
export function newProductFilesFromVendored(files: VendoredFiles): PackFromVendoredResult<Record<string, string>> {
  const r = new Reader(files);
  const out: Record<string, string> = {};
  for (const file of r.paths()) {
    if (!file.startsWith(NEW_PRODUCT_SKILL_DIR)) continue;
    const m = NEW_PRODUCT_FILE.exec(file.slice(NEW_PRODUCT_SKILL_DIR.length));
    if (!m) continue;
    const text = r.text(file, NEW_PRODUCT_CAPS.bytes);
    if (text !== null) out[m[1] as string] = text;
  }
  if (Object.keys(out).length > NEW_PRODUCT_CAPS.files) r.bad(NEW_PRODUCT_SKILL_DIR, 'too many skill files');
  return r.out.length > 0 ? { ok: false, diagnostics: r.out } : { ok: true, value: out };
}

// ---- the whole lock ----

export interface VendoredPacks {
  readonly core: CorePack;
  readonly addOns: { readonly [K in AddOnPack]?: AddOnPackContents };
  /** Set when `new-product` is pinned: its skill's support files. */
  readonly newProductFiles?: Readonly<Record<string, string>>;
}

/** A lock-listed file whose bytes differ from the lock, or that is missing (§8.4). */
function lockProblems(files: VendoredFiles, lock: VendoredLock): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  for (const [alias, entry] of Object.entries(lock.packs)) {
    for (const [file, want] of Object.entries(entry?.files ?? {})) {
      const raw = files.get(file);
      const got =
        raw === undefined ? null : `sha256:${sha256(typeof raw === 'string' ? new TextEncoder().encode(raw) : raw)}`;
      if (got !== want) {
        out.push(
          diag(
            'vendored-file-changed',
            file,
            `${file} ${got === null ? 'is missing' : 'differs from'} the ${alias} pack's lock entry`,
            'run `factory install --frozen`; restore the vendored file or update the pin',
          ),
        );
      }
    }
  }
  return out;
}

/**
 * Every pinned pack from the vendored tree and lock v2 (§8.6): `CorePack` and each pinned add-on's
 * `AddOnPackContents`. A lock-listed file that changed, or any pack that does not read, refuses all.
 */
export function packFromVendored(all: VendoredFiles, lock: VendoredLock): PackFromVendoredResult<VendoredPacks> {
  // Only lock-listed files are read: a file nothing vouches for can never stand in for pack content.
  const listed = new Set(Object.values(lock.packs).flatMap((p) => Object.keys(p?.files ?? {})));
  const files: VendoredFiles = new Map([...all].filter(([path]) => listed.has(path)));
  const changed = lockProblems(all, lock);
  if (changed.length > 0) return { ok: false, diagnostics: changed };
  // Each pack reads only its own lock-listed files: a file another pack vendored (a worker skill in a
  // core worker's folder, say) can never stand in for core's text, nor core's for an add-on's.
  const own = (alias: string): VendoredFiles => {
    const mine = lock.packs[alias as keyof typeof lock.packs]?.files ?? {};
    return new Map([...files].filter(([path]) => Object.hasOwn(mine, path)));
  };
  const out: FactoryDiagnostic[] = [];
  const core = corePackFromVendored(own('core'), lock.packs.core);
  if (!core.ok) out.push(...core.diagnostics);
  const addOns: { [K in AddOnPack]?: AddOnPackContents } = {};
  let newProductFiles: Record<string, string> | undefined;
  for (const alias of Object.keys(lock.packs).filter(isAddOnPack).sort()) {
    const pin = lock.packs[alias] as VendoredLockPack;
    const r = addOnPackFromVendored(alias, own(alias), pin);
    if (r.ok) addOns[alias] = r.value;
    else out.push(...r.diagnostics);
    if (alias === 'new-product') {
      const f = newProductFilesFromVendored(own(alias));
      if (f.ok) newProductFiles = f.value;
      else out.push(...f.diagnostics);
    }
  }
  if (out.length > 0 || !core.ok) return { ok: false, diagnostics: out };
  return {
    ok: true,
    value: { core: core.value, addOns, ...(newProductFiles ? { newProductFiles } : {}) },
  };
}

/**
 * One blueprint stage's fixed kit text from the vendored files (§6.5), with the body and skill reads
 * of `pack`'s loader. For the tests that check the stages no `CorePack` field holds (the event and
 * conflict-fix stages, the add-on scan stages). Null when the stage sends nothing (`compose: []`).
 */
export function composeVendoredStage(
  files: VendoredFiles,
  pack: string,
  name: string,
): PackFromVendoredResult<string | null> {
  const r = new Reader(files);
  const stages = readStages(r, pack);
  const stage = stages?.get(name);
  if (!stage) {
    r.bad(vendoredBlueprint(pack), `the ${pack} fragment has no stage ${name}`);
    return { ok: false, diagnostics: r.out };
  }
  const text = composeStage(
    r,
    stage,
    readWorkers(r),
    pack === 'core' ? CORE_TRIM : ADD_ON_TRIM,
    vendoredBlueprint(pack),
  );
  return r.out.length > 0 ? { ok: false, diagnostics: r.out } : { ok: true, value: text };
}
