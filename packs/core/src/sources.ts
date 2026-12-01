// Reads the pack's source files and checks them. `loadCorePack` and the pack lint share this, so
// the service refuses to start on a pack the lint would refuse.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FORBIDDEN_PATHS,
  GET_STEP_INPUT_TOOL,
  PACK_READ_PATHS,
  type PackFile,
  STEP_OUTPUT_SCHEMAS,
  type StepKind,
} from '@asf/api';
import { parse } from 'yaml';
import { z } from 'zod';
import { splitFrontmatter } from './frontmatter.js';
import {
  AGENT_FILES,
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
  SKILL_DESCRIPTION_MAX,
  SKILL_FILES,
  SKILL_NAME_MAX,
  type SkillName,
  STDIN_FILE,
  STDIN_KINDS,
  STDIN_SENTENCE_MAX,
  TEXT_FILE_MAX_BYTES,
  TRIAGE_REQUEST_MARKER,
  TRIAGE_STDIN_FILE,
  TRIAGE_STDIN_PLACEHOLDER,
} from './layout.js';
import type { PackProblem } from './problems.js';
import { checkScriptText, checkText, isVendorNeutral } from './text-rules.js';

export const PACK_NAME = 'core';
export const PACK_API = 'asf.dev/v1alpha1';

/**
 * The output shape each skill writes (its examples are checked against it, and it must name
 * each of the shape's fields). `status` picks one variant of a shape that is a union on
 * `status`: `interview` writes the spec step's questions, `spec` its spec.
 */
export const SKILL_OUTPUT: Readonly<Record<SkillName, { readonly kind: StepKind; readonly status?: string }>> = {
  triage: { kind: 'triage' },
  verify: { kind: 'verify' },
  interview: { kind: 'spec', status: 'questions' },
  spec: { kind: 'spec', status: 'spec' },
  onboard: { kind: 'onboard' },
};

export type StdinKind = (typeof STDIN_KINDS)[number];
export type StdinSentences = Readonly<Record<StdinKind, string>>;

/** Triage's stdin template, split at its one placeholder. */
export interface TriageStdinTemplate {
  /** Everything before the placeholder: the fixed text and the marker line, with its newline. */
  readonly before: string;
}

export interface PackSources {
  readonly version: string;
  /** The role card body, without frontmatter or surrounding blank lines. */
  readonly card: string;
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
          .array(z.string())
          .max(0, 'a pack agent names no tools: tools are registered per deployment')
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
  .object({ build: z.string(), fix: z.string(), verify: z.string(), spec: z.string(), onboard: z.string() })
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

function readCard(r: Reader): string | null {
  const file = AGENT_FILES.implementer;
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
  if (parsed.data.metadata.name !== 'implementer') {
    r.add(
      file,
      1,
      'name-mismatch',
      `metadata.name "${parsed.data.metadata.name}" must equal the file name "implementer"`,
    );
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
  return card;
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
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) return fieldNames(schema.unwrap() as z.ZodType);
  if (schema instanceof z.ZodUnion || schema instanceof z.ZodDiscriminatedUnion) {
    return (schema.options as readonly z.ZodType[]).flatMap(fieldNames);
  }
  return [];
}

function checkSkillAgainstOutput(
  r: Reader,
  file: string,
  body: string,
  firstLine: number,
  output: (typeof SKILL_OUTPUT)[SkillName],
): void {
  const { kind, status } = output;
  const schema = variant(STEP_OUTPUT_SCHEMAS[kind], status);
  for (const field of new Set(fieldNames(schema))) {
    if (!body.includes(`\`${field}\``)) {
      r.add(file, 0, 'schema-fields', `does not name the output field \`${field}\` of the ${kind} output shape`);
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
      r.add(file, line, 'skill-example', `the example fails the ${kind} output shape: ${zodMessage(parsed.error)}`);
    else if (!STEP_OUTPUT_SCHEMAS[kind].safeParse(json).success)
      r.add(file, line, 'skill-example', `the example fails the ${kind} output shape`);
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
  return body;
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
  for (const kind of ['build', 'fix', 'verify'] as const) {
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
  const triageLine = lineOf(text, 'triage:');
  r.problems.push(...checkText(file, stdin.triage, { forgeNeutral: false }, triageLine + 1));
  if (stdin.triage.split('\n').at(-1) !== TRIAGE_REQUEST_MARKER) {
    r.add(file, triageLine, 'stdin', `the triage text must end with the line "${TRIAGE_REQUEST_MARKER}"`);
  }
  if (stdin.triage.includes(GET_STEP_INPUT_TOOL))
    r.add(file, triageLine, 'stdin', 'triage has no tools; its text must not name one');
  return stdin;
}

/** Reads and checks every shipped pack file. `sources` is null when a file is missing or malformed. */
export function readPackSources(root: string): { sources: PackSources | null; problems: PackProblem[] } {
  const r = new Reader(root);
  readManifest(r);
  const version = readVersion(r);
  const card = readCard(r);
  const triage = readSkill(r, 'triage');
  const verify = readSkill(r, 'verify');
  const kit = readKit(r);
  const stdin = readStdin(r);
  const sources =
    version !== null && card !== null && triage !== null && verify !== null && kit !== null && stdin !== null
      ? { version, card, skills: { triage, verify }, kit, stdin }
      : null;
  return { sources, problems: r.problems };
}
