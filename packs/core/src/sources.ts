// Reads the pack's source files and checks them. `loadCorePack` and the pack lint share this, so
// the service refuses to start on a pack the lint would refuse.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DraftBriefSchema,
  FORBIDDEN_PATHS,
  GET_STEP_INPUT_TOOL,
  PACK_READ_PATHS,
  type PackFile,
  RAISE_REFUSALS,
  RAISE_TOOL,
  RaiseInputSchema,
  ReviewAgentOutputSchema,
  STEP_OUTPUT_SCHEMAS,
  UnofferedDraftBriefSchema,
  type V08StepKind,
} from '@asf/api';
import { parse } from 'yaml';
import { z } from 'zod';
import { splitFrontmatter } from './frontmatter.js';
import {
  AGENT_FILES,
  AGENT_TOOLS,
  type AgentName,
  KIT_COMPOSITION,
  KIT_FILES,
  KIT_PARTS_LISTING_FORBIDDEN,
  KIT_PARTS_NAMING_TOOL,
  KIT_WRITE_SCOPE_PARTS,
  type KitPart,
  ONBOARD_SCRIPT_SHEBANG,
  ONBOARD_SCRIPTS,
  ONBOARD_SCRIPTS_DIR,
  PACK_MANIFEST,
  PACKAGE_MANIFEST,
  ROLE_CARD_MAX_LINES,
  ROLE_CARD_SECTIONS,
  SHADOW_SCRIPT,
  SKILL_DESCRIPTION_MAX,
  SKILL_FILES,
  SKILL_NAME_MAX,
  type SkillName,
  STDIN_FILE,
  STDIN_KINDS,
  STDIN_SENTENCE_MAX,
  TEXT_FILE_MAX_BYTES,
  TRIAGE_NOTES_PLACEHOLDER,
  TRIAGE_REQUEST_MARKER,
  TRIAGE_STDIN_FILE,
  TRIAGE_STDIN_PLACEHOLDER,
} from './layout.js';
import type { PackProblem } from './problems.js';
import { raiseProblems } from './raise-rules.js';
import { checkScriptText, checkText, isVendorNeutral } from './text-rules.js';

export const PACK_NAME = 'core';
export const PACK_API = 'asf.dev/v1alpha1';

/**
 * The shape each skill writes (its examples are checked against it, and it must name each of the
 * shape's fields). `status` picks one variant of a shape that is a union on `status`: `interview`
 * writes the spec step's questions, `spec` its spec. (v0.5) `raise` writes no step output: it
 * writes the `raise` tool's input.
 */
export type SkillShape =
  | { readonly kind: V08StepKind | 'ask' | 'context-review'; readonly status?: string }
  | { readonly tool: typeof RAISE_TOOL }
  // v1.x SHD (wave 3): a skill that writes no step output or tool input: its output is a local
  // tool's input (`factory shadow bundle` checks the draft), so the lint checks its text only.
  | { readonly local: 'shadow' }
  // Autonomy AU-4: the review agent's verdict (api `ReviewAgentOutputSchema`), not a step kind's output.
  | { readonly schema: 'review-agent' };
export const SKILL_OUTPUT: Readonly<Record<SkillName, SkillShape>> = {
  triage: { kind: 'triage' },
  verify: { kind: 'verify' },
  interview: { kind: 'spec', status: 'questions' },
  spec: { kind: 'spec', status: 'spec' },
  onboard: { kind: 'onboard' },
  raise: { tool: RAISE_TOOL },
  answer: { kind: 'ask' },
  migrate: { kind: 'build' },
  shadow: { local: 'shadow' },
  // v1.x CUR (wave 2): the curator's one-file candidate (api `CandidateSchema`).
  'context-review': { kind: 'context-review' },
  // Autonomy AU-4.
  review: { schema: 'review-agent' },
};

export type StdinKind = (typeof STDIN_KINDS)[number];
export type StdinSentences = Readonly<Record<StdinKind, string>>;

/** Triage's stdin template, split at its placeholders as the service's loader splits it. */
export interface TriageStdinTemplate {
  /** The text up to the notes' line; null when the template has no place for notes. */
  readonly beforeNotes: string | null;
  /** From there to the request's placeholder: the fixed text and the marker line, with its newline. */
  readonly beforeRequest: string;
}

export interface PackSources {
  readonly version: string;
  /** The role card body, without frontmatter or surrounding blank lines. */
  readonly card: string;
  /** (v0.5) The role card's `spec.tools`, each one of `AGENT_TOOLS`; empty when absent. */
  readonly tools: readonly string[];
  /** (v0.8) The `sre` role card body and tools, read and checked like the implementer's. */
  readonly sre: { readonly card: string; readonly tools: readonly string[] };
  /** (v1.x ASK) The `answer` role card body and tools, read and checked like the others. */
  readonly answer: { readonly card: string; readonly tools: readonly string[] };
  readonly skills: Readonly<Record<SkillName, string>>;
  readonly kit: Readonly<Record<KitPart, string>>;
  readonly stdin: StdinSentences;
  readonly triageStdin: TriageStdinTemplate;
  /** The onboard scripts, sorted by name; `pathRel` is the name, `content` the exact file. */
  readonly onboardScripts: readonly PackFile[];
}

const dnsLabel = z.string().regex(/^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/);
const oneLine = z
  .string()
  .max(300)
  .refine((s) => ![...s].some((c) => (c.codePointAt(0) as number) < 0x20), 'one line, no control characters');
const skillRef = z.string().regex(/^([a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?:)?[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/);

// Mirrors of the spec schemas (`@asf/spec/schemas`), which this package does not depend on.
const PackManifestSchema = z
  .object({
    apiVersion: z.literal(PACK_API),
    kind: z.literal('Pack'),
    metadata: z.object({ name: z.literal(PACK_NAME) }).strict(),
    spec: z
      .object({ description: oneLine.optional(), requires: z.object({ api: z.literal(PACK_API) }).strict() })
      .strict(),
  })
  .strict();

const AgentFrontmatterSchema = z
  .object({
    apiVersion: z.literal(PACK_API),
    kind: z.literal('Agent'),
    metadata: z.object({ name: dnsLabel }).strict(),
    spec: z
      .object({
        description: oneLine.optional(),
        runner: dnsLabel.optional(),
        skills: z.array(skillRef).optional(),
        tools: z
          .array(
            z.string().refine((t) => (AGENT_TOOLS as readonly string[]).includes(t), {
              message: `a pack agent may name only ${AGENT_TOOLS.map((t) => `"${t}"`).join(', ')} in tools`,
            }),
          )
          .refine((ts) => new Set(ts).size === ts.length, { message: 'a tool is named twice' })
          .optional(),
      })
      .strict(),
  })
  .strict();

/** Agent Skills `SKILL.md` frontmatter, restricted to the two fields this pack uses. */
const SkillFrontmatterSchema = z
  .object({
    name: z
      .string()
      .max(SKILL_NAME_MAX)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    description: z.string().trim().min(1).max(SKILL_DESCRIPTION_MAX),
  })
  .strict();

const StdinSchema = z
  .object({
    build: z.string(),
    fix: z.string(),
    verify: z.string(),
    spec: z.string(),
    onboard: z.string(),
    scan: z.string(),
    ask: z.string(),
  })
  .strict();
const PackageSchema = z.object({ version: z.string().regex(/^\d+\.\d+\.\d+$/) });

function zodMessage(e: z.ZodError): string {
  return e.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
}

function trimBlankLines(text: string): { text: string; skipped: number } {
  const lines = text.split('\n');
  let start = 0;
  while (start < lines.length && (lines[start] as string).trim() === '') start++;
  let end = lines.length;
  while (end > start && (lines[end - 1] as string).trim() === '') end--;
  return { text: lines.slice(start, end).join('\n'), skipped: start };
}

const lineOf = (text: string, needle: string): number => {
  const i = text.split('\n').findIndex((l) => l.includes(needle));
  return i < 0 ? 0 : i + 1;
};

class Reader {
  readonly problems: PackProblem[] = [];
  constructor(private readonly root: string) {}

  add(file: string, line: number, rule: PackProblem['rule'], message: string): void {
    this.problems.push({ file, line, rule, message });
  }

  read(file: string): string | null {
    try {
      return readFileSync(join(this.root, file), 'utf8');
    } catch {
      this.add(file, 0, 'missing-file', 'the file is missing or unreadable');
      return null;
    }
  }

  yaml(file: string, text: string): unknown {
    try {
      return parse(text, { strict: true, uniqueKeys: true });
    } catch (e) {
      this.add(file, 0, 'pack-manifest', `not valid YAML: ${(e as Error).message.split('\n')[0]}`);
      return undefined;
    }
  }
}

function readVersion(r: Reader): string | null {
  const text = r.read(PACKAGE_MANIFEST);
  if (text === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    r.add(PACKAGE_MANIFEST, 0, 'pack-manifest', 'not valid JSON');
    return null;
  }
  const parsed = PackageSchema.safeParse(json);
  if (!parsed.success) {
    r.add(PACKAGE_MANIFEST, 0, 'pack-manifest', `version: ${zodMessage(parsed.error)}`);
    return null;
  }
  return parsed.data.version;
}

function readManifest(r: Reader): void {
  const text = r.read(PACK_MANIFEST);
  if (text === null) return;
  const data = r.yaml(PACK_MANIFEST, text);
  if (data === undefined) return;
  const parsed = PackManifestSchema.safeParse(data);
  if (!parsed.success) r.add(PACK_MANIFEST, 0, 'pack-manifest', zodMessage(parsed.error));
}

function skillRefProblems(r: Reader, file: string, text: string, firstLine: number): void {
  text.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/`([a-z0-9-]+):([a-z0-9-]+)`/g)) {
      if (m[1] === PACK_NAME && !((m[2] as string) in SKILL_FILES)) {
        r.add(file, firstLine + i, 'unknown-skill-ref', `names \`${m[0]}\`, which is not a skill of this pack`);
      }
    }
  });
}

function readCard(r: Reader, name: AgentName): { card: string; tools: readonly string[] } | null {
  const file = AGENT_FILES[name];
  const text = r.read(file);
  if (text === null) return null;
  const fm = splitFrontmatter(text);
  if (!fm.ok) {
    r.add(file, fm.line, 'frontmatter', fm.message);
    return null;
  }
  const parsed = AgentFrontmatterSchema.safeParse(fm.value.data);
  if (!parsed.success) {
    r.add(file, 1, 'frontmatter', zodMessage(parsed.error));
    return null;
  }
  if (parsed.data.metadata.name !== name) {
    r.add(file, 1, 'name-mismatch', `metadata.name "${parsed.data.metadata.name}" must equal the file name "${name}"`);
  }
  for (const ref of parsed.data.spec.skills ?? []) {
    const [alias, name] = ref.includes(':') ? ref.split(':') : [undefined, ref];
    if (alias !== PACK_NAME || !((name as string) in SKILL_FILES)) {
      r.add(file, 1, 'unknown-skill-ref', `spec.skills names "${ref}", which is not a skill of this pack`);
    }
  }
  const { text: card, skipped } = trimBlankLines(fm.value.body);
  const firstLine = fm.value.bodyLine + skipped;
  r.problems.push(...checkText(file, card, { forgeNeutral: true }, firstLine));
  const lines = card.split('\n').length;
  if (lines > ROLE_CARD_MAX_LINES) {
    r.add(
      file,
      firstLine + ROLE_CARD_MAX_LINES,
      'card-lines',
      `the role card has ${lines} lines; at most ${ROLE_CARD_MAX_LINES}`,
    );
  }
  const headings = new Set(
    card
      .split('\n')
      .filter((l) => l.startsWith('## '))
      .map((l) => l.slice(3).trim().toLowerCase()),
  );
  for (const section of ROLE_CARD_SECTIONS) {
    if (!headings.has(section.toLowerCase())) {
      r.add(file, 0, 'card-sections', `the role card has no "## ${section}" section`);
    }
  }
  skillRefProblems(r, file, card, firstLine);
  return { card, tools: Object.freeze([...(parsed.data.spec.tools ?? [])]) };
}

/** The variant of a union on `status` whose `status` is the given literal; the schema itself otherwise. */
function variant(schema: z.ZodType, status: string | undefined): z.ZodType {
  if (status === undefined || !(schema instanceof z.ZodDiscriminatedUnion)) return schema;
  const options = schema.options as readonly z.ZodType[];
  const match = options.find((o) => {
    const field = o instanceof z.ZodObject ? (o.shape as Record<string, z.ZodType>).status : undefined;
    return field instanceof z.ZodLiteral && field.values.has(status);
  });
  if (match === undefined) throw new Error(`no output variant with status ${status}`);
  return match;
}

/** Every field name of an output shape, nested ones included. */
function fieldNames(schema: z.ZodType): string[] {
  if (schema instanceof z.ZodObject) {
    return Object.entries(schema.shape as Record<string, z.ZodType>).flatMap(([k, v]) => [k, ...fieldNames(v)]);
  }
  if (schema instanceof z.ZodArray) return fieldNames(schema.element as z.ZodType);
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable)
    return fieldNames(schema.unwrap() as z.ZodType);
  if (schema instanceof z.ZodUnion || schema instanceof z.ZodDiscriminatedUnion) {
    return (schema.options as readonly z.ZodType[]).flatMap(fieldNames);
  }
  return [];
}

function checkSkillAgainstOutput(r: Reader, file: string, body: string, firstLine: number, output: SkillShape): void {
  if ('local' in output) return;
  const isTool = 'tool' in output;
  const schema =
    'schema' in output
      ? ReviewAgentOutputSchema
      : isTool
        ? RaiseInputSchema
        : variant(STEP_OUTPUT_SCHEMAS[output.kind], output.status);
  const kind = 'schema' in output ? 'review verdict' : isTool ? `${output.tool} tool's input` : `${output.kind} output`;
  // `assumptions` and `learned` are offered only to a pack whose text explains them, so a skill may leave them out.
  const asked = schema === DraftBriefSchema ? UnofferedDraftBriefSchema : schema;
  const offered = new Set(
    schema === STEP_OUTPUT_SCHEMAS.build || schema === STEP_OUTPUT_SCHEMAS.fix ? ['learned'] : [],
  );
  for (const field of new Set(fieldNames(asked).filter((f) => !offered.has(f)))) {
    if (!body.includes(`\`${field}\``)) {
      r.add(file, 0, 'schema-fields', `does not name the field \`${field}\` of the ${kind} shape`);
    }
  }
  const lines = body.split('\n');
  let examples = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== '```json') continue;
    const end = lines.indexOf('```', i + 1);
    const line = firstLine + i;
    if (end < 0) {
      r.add(file, line, 'skill-example', 'the JSON example has no closing fence');
      break;
    }
    examples++;
    let json: unknown;
    try {
      json = JSON.parse(lines.slice(i + 1, end).join('\n'));
    } catch (e) {
      r.add(file, line, 'skill-example', `the example is not valid JSON: ${(e as Error).message}`);
      i = end;
      continue;
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success)
      r.add(file, line, 'skill-example', `the example fails the ${kind} shape: ${zodMessage(parsed.error)}`);
    else if (isTool) {
      for (const m of raiseProblems(RaiseInputSchema.parse(json))) r.add(file, line, 'raise-text', m);
    }
    i = end;
  }
  if (examples === 0) r.add(file, 0, 'skill-example', 'the skill has no ```json example of its output');
}

function readSkill(r: Reader, name: SkillName): string | null {
  const file = SKILL_FILES[name];
  const text = r.read(file);
  if (text === null) return null;
  const fm = splitFrontmatter(text);
  if (!fm.ok) {
    r.add(file, fm.line, 'frontmatter', fm.message);
    return null;
  }
  const parsed = SkillFrontmatterSchema.safeParse(fm.value.data);
  if (!parsed.success) {
    r.add(file, 1, 'frontmatter', zodMessage(parsed.error));
    return null;
  }
  if (parsed.data.name !== name) {
    r.add(file, 1, 'name-mismatch', `name "${parsed.data.name}" must equal the folder name "${name}"`);
  }
  r.problems.push(...checkText(file, parsed.data.description, { forgeNeutral: true }, 3));
  const { text: body, skipped } = trimBlankLines(fm.value.body);
  const firstLine = fm.value.bodyLine + skipped;
  r.problems.push(...checkText(file, body, { forgeNeutral: true }, firstLine));
  skillRefProblems(r, file, body, firstLine);
  checkSkillAgainstOutput(r, file, body, firstLine, SKILL_OUTPUT[name]);
  if (name === 'raise') checkRaiseSkill(r, file, body);
  return body;
}

/**
 * The `raise` skill names the tool and every refusal code the tool can answer, so an agent knows
 * what each means and never retries (a new code in `RAISE_REFUSALS` fails the lint until the
 * skill explains it).
 */
function checkRaiseSkill(r: Reader, file: string, body: string): void {
  for (const name of [RAISE_TOOL, ...RAISE_REFUSALS]) {
    if (!body.includes(`\`${name}\``)) r.add(file, 0, 'raise-skill', `does not name \`${name}\``);
  }
}

function readKit(r: Reader): Record<KitPart, string> | null {
  const kit = {} as Record<KitPart, string>;
  let ok = true;
  for (const [part, file] of Object.entries(KIT_FILES) as [KitPart, string][]) {
    const text = r.read(file);
    if (text === null) {
      ok = false;
      continue;
    }
    const { text: body, skipped } = trimBlankLines(text);
    r.problems.push(...checkText(file, body, { forgeNeutral: false }, 1 + skipped));
    skillRefProblems(r, file, body, 1 + skipped);
    kit[part] = body;
  }
  if (!ok) return null;

  const tool = `\`${GET_STEP_INPUT_TOOL}\``;
  for (const part of KIT_PARTS_NAMING_TOOL) {
    if (!kit[part].includes(tool))
      r.add(KIT_FILES[part], 0, 'kit-tool', `must tell the agent to read its input with ${tool}`);
  }
  for (const part of KIT_COMPOSITION.triage) {
    if (part in KIT_FILES && kit[part as KitPart].includes(GET_STEP_INPUT_TOOL)) {
      r.add(
        KIT_FILES[part as KitPart],
        lineOf(kit[part as KitPart], GET_STEP_INPUT_TOOL),
        'kit-tool',
        'triage has no tools; its kit must not name one',
      );
    }
  }
  if (!kit.triage.includes(TRIAGE_REQUEST_MARKER)) {
    r.add(KIT_FILES.triage, 0, 'stdin', `must name the request marker line "${TRIAGE_REQUEST_MARKER}"`);
  }
  for (const [part, { kind, mustName }] of Object.entries(KIT_WRITE_SCOPE_PARTS) as [
    KitPart,
    (typeof KIT_WRITE_SCOPE_PARTS)[keyof typeof KIT_WRITE_SCOPE_PARTS],
  ][]) {
    if (!KIT_COMPOSITION[kind].includes(part)) {
      r.add(KIT_FILES[part], 0, 'kit-write-scope', `is not part of the ${kind} step's kit`);
    }
    if (!kit[part].includes(mustName)) {
      r.add(KIT_FILES[part], 0, 'kit-write-scope', `must name where the ${kind} step may write (${mustName}...)`);
    }
  }
  const forbidden = Object.values(FORBIDDEN_PATHS)
    .flat()
    .filter((p) => isVendorNeutral(p));
  for (const part of KIT_PARTS_LISTING_FORBIDDEN) {
    for (const path of forbidden) {
      if (!kit[part].includes(`\`${path}`)) {
        r.add(
          KIT_FILES[part],
          0,
          'kit-forbidden-paths',
          `does not list the forbidden path \`${path}\` (api FORBIDDEN_PATHS)`,
        );
      }
    }
  }
  return kit;
}

function readStdin(r: Reader): StdinSentences | null {
  const file = STDIN_FILE;
  const text = r.read(file);
  if (text === null) return null;
  const data = r.yaml(file, text);
  if (data === undefined) return null;
  const parsed = StdinSchema.safeParse(data);
  if (!parsed.success) {
    r.add(file, 0, 'stdin', zodMessage(parsed.error));
    return null;
  }
  const stdin = parsed.data;
  for (const kind of STDIN_KINDS) {
    const sentence = stdin[kind];
    const line = lineOf(text, `${kind}:`);
    r.problems.push(...checkText(file, sentence, { forgeNeutral: false }, line));
    if (sentence.includes('\n')) r.add(file, line, 'stdin', `the ${kind} sentence must be one line`);
    if (sentence.length > STDIN_SENTENCE_MAX) {
      r.add(
        file,
        line,
        'stdin',
        `the ${kind} sentence has ${sentence.length} characters; at most ${STDIN_SENTENCE_MAX}`,
      );
    }
    if (!sentence.includes(GET_STEP_INPUT_TOOL))
      r.add(file, line, 'stdin', `the ${kind} sentence must name ${GET_STEP_INPUT_TOOL}`);
  }
  return stdin;
}

/**
 * `kit/triage-stdin.txt`: fixed text, the marker line, then exactly one placeholder as the last
 * line with nothing after it, so the masked request runs to the end of the input. The notes' place
 * (`TRIAGE_NOTES_PLACEHOLDER`) is optional: once, alone on its line, with fixed text before it and
 * between it and the marker line, so what the notes are is always said.
 */
function readTriageStdin(r: Reader): TriageStdinTemplate | null {
  const file = TRIAGE_STDIN_FILE;
  const text = r.read(file);
  if (text === null) return null;
  const count = text.split(TRIAGE_STDIN_PLACEHOLDER).length - 1;
  if (count !== 1) {
    r.add(file, 0, 'stdin', `must hold ${TRIAGE_STDIN_PLACEHOLDER} exactly once (found ${count})`);
    return null;
  }
  const lines = text.split('\n');
  const before = text.slice(0, text.length - TRIAGE_STDIN_PLACEHOLDER.length);
  const fixed = lines.slice(0, -1);
  const places = fixed.filter((l) => l.includes(TRIAGE_NOTES_PLACEHOLDER));
  const at = fixed.indexOf(TRIAGE_NOTES_PLACEHOLDER);
  // The notes' own line is the one place a second placeholder may stand; everywhere else it is refused.
  const checked = fixed.map((l, i) => (i === at ? '' : l));
  const problems = checkText(file, checked.join('\n'), { forgeNeutral: false });
  r.problems.push(...problems);
  if (lines.at(-1) !== TRIAGE_STDIN_PLACEHOLDER) {
    r.add(
      file,
      lines.length,
      'stdin',
      `the last line must be exactly ${TRIAGE_STDIN_PLACEHOLDER}, with no newline after it`,
    );
    return null;
  }
  if (fixed.at(-1) !== TRIAGE_REQUEST_MARKER) {
    r.add(file, fixed.length, 'stdin', `the line before the placeholder must be "${TRIAGE_REQUEST_MARKER}"`);
  }
  if (text.includes(GET_STEP_INPUT_TOOL)) {
    r.add(file, lineOf(text, GET_STEP_INPUT_TOOL), 'stdin', 'triage has no tools; its text must not name one');
  }
  if (places.length > 0) {
    const blank = (from: number, to: number) => fixed.slice(from, to).join('').trim() === '';
    const why =
      places.length > 1 || at < 0
        ? `${TRIAGE_NOTES_PLACEHOLDER} may stand once, alone on its line`
        : blank(0, at) || blank(at + 1, -1)
          ? `${TRIAGE_NOTES_PLACEHOLDER} needs text before it and before the marker line that says what notes are`
          : null;
    if (why !== null) {
      r.add(file, lineOf(text, TRIAGE_NOTES_PLACEHOLDER), 'stdin', why);
      return null;
    }
  }
  if (problems.length > 0) return null;
  if (at < 0) return { beforeNotes: null, beforeRequest: before };
  const [beforeNotes, rest] = before.split(`${TRIAGE_NOTES_PLACEHOLDER}\n`) as [string, string];
  return { beforeNotes, beforeRequest: rest };
}

/** The onboard scripts: exactly `ONBOARD_SCRIPTS`, each a bash script that passes the script text rules. */
function readOnboardScripts(r: Reader): PackFile[] | null {
  const scripts: PackFile[] = [];
  let ok = true;
  for (const name of ONBOARD_SCRIPTS) {
    const file = `${ONBOARD_SCRIPTS_DIR}/${name}`;
    const content = r.read(file);
    if (content === null) {
      ok = false;
      continue;
    }
    const problems = checkScriptText(file, content);
    r.problems.push(...problems);
    if (content.split('\n', 1)[0] !== ONBOARD_SCRIPT_SHEBANG) {
      r.add(file, 1, 'onboard-script', `the first line must be "${ONBOARD_SCRIPT_SHEBANG}"`);
      ok = false;
    }
    if (!content.endsWith('\n')) r.add(file, 0, 'onboard-script', 'the script must end with a newline');
    if (problems.length > 0) ok = false;
    scripts.push(Object.freeze({ pathRel: name, content }));
  }
  return ok ? scripts : null;
}

/** v1.x SHD: the shadowing prep script, held to the onboard scripts' rules (bash, script text). */
function readShadowScript(r: Reader): boolean {
  const content = r.read(SHADOW_SCRIPT);
  if (content === null) return false;
  const problems = checkScriptText(SHADOW_SCRIPT, content);
  r.problems.push(...problems);
  let ok = problems.length === 0;
  if (content.split('\n', 1)[0] !== ONBOARD_SCRIPT_SHEBANG) {
    r.add(SHADOW_SCRIPT, 1, 'onboard-script', `the first line must be "${ONBOARD_SCRIPT_SHEBANG}"`);
    ok = false;
  }
  if (!content.endsWith('\n')) {
    r.add(SHADOW_SCRIPT, 0, 'onboard-script', 'the script must end with a newline');
    ok = false;
  }
  return ok;
}

/** Every file `loadPack` may read (§3.5 `PACK_READ_PATHS`) that this pack ships. */
function expectedReadFiles(): Set<string> {
  return new Set<string>([
    PACK_MANIFEST,
    ...Object.values(AGENT_FILES),
    ...Object.values(SKILL_FILES),
    ...ONBOARD_SCRIPTS.map((s) => `${ONBOARD_SCRIPTS_DIR}/${s}`),
    SHADOW_SCRIPT,
    ...Object.values(KIT_FILES),
    STDIN_FILE,
    TRIAGE_STDIN_FILE,
  ]);
}

/**
 * The pinned-pack shape: under the folders `loadPack` reads there is nothing but the files above.
 * No code, no manifest, no symlink: a fetched tree is data, and an unknown file is refused rather
 * than ignored, so the lint and the loader always agree on what the pack is.
 */
function checkReadPaths(r: Reader, root: string): void {
  const expected = expectedReadFiles();
  const walk = (rel: string): void => {
    let names: string[];
    try {
      names = readdirSync(join(root, rel)).sort();
    } catch {
      return; // A missing folder is reported by the reader of its files.
    }
    for (const name of names) {
      const path = `${rel}/${name}`;
      const stat = lstatSync(join(root, path));
      if (stat.isSymbolicLink()) r.add(path, 0, 'unknown-file', 'a symlink; a pack ships plain files only');
      else if (stat.isDirectory()) walk(path);
      else if (!stat.isFile()) r.add(path, 0, 'unknown-file', 'not a plain file');
      else if (!expected.has(path)) r.add(path, 0, 'unknown-file', 'not a file of the core pack; remove it');
      else if (stat.size > TEXT_FILE_MAX_BYTES) r.add(path, 0, 'too-large', `larger than ${TEXT_FILE_MAX_BYTES} bytes`);
    }
  };
  for (const dir of PACK_READ_PATHS.filter((p) => p.endsWith('/'))) walk(dir.slice(0, -1));
}

/** Reads and checks every shipped pack file. `sources` is null when a file is missing or malformed. */
export function readPackSources(root: string): { sources: PackSources | null; problems: PackProblem[] } {
  const r = new Reader(root);
  readManifest(r);
  const version = readVersion(r);
  const agent = readCard(r, 'implementer');
  const sre = readCard(r, 'sre');
  const answer = readCard(r, 'answer');
  const skills = {} as Record<SkillName, string>;
  let skillsOk = true;
  for (const name of Object.keys(SKILL_FILES) as SkillName[]) {
    const body = readSkill(r, name);
    if (body === null) skillsOk = false;
    else skills[name] = body;
  }
  const kit = readKit(r);
  const stdin = readStdin(r);
  const triageStdin = readTriageStdin(r);
  const onboardScripts = readOnboardScripts(r);
  const shadowScript = readShadowScript(r);
  checkReadPaths(r, root);
  const sources =
    version !== null &&
    agent !== null &&
    sre !== null &&
    answer !== null &&
    skillsOk &&
    kit !== null &&
    stdin !== null &&
    triageStdin !== null &&
    onboardScripts !== null &&
    shadowScript
      ? { version, card: agent.card, tools: agent.tools, sre, answer, skills, kit, stdin, triageStdin, onboardScripts }
      : null;
  return { sources, problems: r.problems };
}
