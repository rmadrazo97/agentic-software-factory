// Reads the pack's shipped files and checks them. The loader and the pack lint share this, so a
// pinned pack that the lint would refuse is refused at load too.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { splitFrontmatter } from './frontmatter.js';
import {
  CHECKLIST_FILES,
  CHECKLIST_TERMS,
  type ChecklistName,
  GO_LIVE_ACTORS,
  HANDOVER_SECTIONS,
  PACK_API,
  PACK_MANIFEST,
  PACK_NAME,
  PACKAGE_MANIFEST,
  REFERENCE_DIR,
  REFERENCE_FILE,
  REFERENCE_SECTIONS,
  SKILL_DESCRIPTION_MAX,
  SKILL_DIR,
  SKILL_FILE,
  SKILL_MUST_NAME,
  SKILL_NAME,
  SKILL_NAME_MAX,
  SKILLS_DIR,
  TEMPLATE_FILES,
} from './layout.js';
import { PITCH_LINES, screenPitch } from './pitch.js';
import type { PackProblem } from './problems.js';
import { checkText, type TextCheck } from './text-rules.js';

export interface PackSources {
  readonly version: string;
  /** `SKILL.md`'s body, without frontmatter or surrounding blank lines. */
  readonly body: string;
  /** Every other skill file's text, by its path inside the skill folder. */
  readonly files: Readonly<Record<string, string>>;
  /** The stack reference ids, sorted: `references/stack-<id>.md`. */
  readonly referenceIds: readonly string[];
}

const SKILL_TEXT: TextCheck = { forgeNeutral: true, stackNeutral: true };
const RESOURCE_TEXT: TextCheck = { forgeNeutral: false, stackNeutral: false };

const dnsLabel = z.string().regex(/^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/);
const oneLine = z
  .string()
  .max(300)
  .refine((s) => ![...s].some((c) => (c.codePointAt(0) as number) < 0x20), 'one line, no control characters');

// Mirror of the spec schema (`@asf/spec` pack.schema.json), which this package does not depend on.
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

const SkillFrontmatterSchema = z
  .object({
    name: z
      .string()
      .max(SKILL_NAME_MAX)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    description: z.string().trim().min(1).max(SKILL_DESCRIPTION_MAX),
  })
  .strict();

const ReferenceFrontmatterSchema = z.object({ stack: dnsLabel, description: oneLine }).strict();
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

const headings = (text: string): Set<string> =>
  new Set(
    text
      .split('\n')
      .filter((l) => l.startsWith('## '))
      .map((l) => l.slice(3).trim().toLowerCase()),
  );

/** Every file under `dir`, as `/`-separated paths relative to it. */
function walk(dir: string, prefix = ''): string[] {
  let names: string[];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return [];
  }
  return names.flatMap((n) =>
    statSync(join(dir, n)).isDirectory() ? walk(join(dir, n), `${prefix}${n}/`) : [`${prefix}${n}`],
  );
}

class Reader {
  readonly problems: PackProblem[] = [];
  constructor(readonly root: string) {}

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
  let data: unknown;
  try {
    data = parse(text, { strict: true, uniqueKeys: true });
  } catch (e) {
    r.add(PACK_MANIFEST, 0, 'pack-manifest', `not valid YAML: ${(e as Error).message.split('\n')[0]}`);
    return;
  }
  const parsed = PackManifestSchema.safeParse(data);
  if (!parsed.success) r.add(PACK_MANIFEST, 0, 'pack-manifest', zodMessage(parsed.error));
}

/** Only known files ship: a stray file in the skill folder would reach the agent unchecked. */
function checkLayout(r: Reader): string[] {
  const known = new Set<string>([SKILL_FILE, ...Object.values(CHECKLIST_FILES), ...Object.values(TEMPLATE_FILES)]);
  for (const f of walk(join(r.root, SKILLS_DIR))) {
    if (!f.startsWith(`${SKILL_NAME}/`)) r.add(`${SKILLS_DIR}/${f}`, 0, 'unknown-file', 'the pack has one skill');
  }
  const referenceIds: string[] = [];
  for (const f of walk(join(r.root, SKILL_DIR))) {
    if (known.has(f)) continue;
    const m = f.startsWith(`${REFERENCE_DIR}/`) ? REFERENCE_FILE.exec(f.slice(REFERENCE_DIR.length + 1)) : null;
    if (m) referenceIds.push(m[1] as string);
    else r.add(`${SKILL_DIR}/${f}`, 0, 'unknown-file', 'not a skill, checklist, template or stack reference file');
  }
  if (referenceIds.length === 0) {
    r.add(`${SKILL_DIR}/${REFERENCE_DIR}`, 0, 'missing-file', 'the skill needs at least one stack reference');
  }
  return referenceIds.sort();
}

function skillRefProblems(r: Reader, file: string, text: string, firstLine: number): void {
  text.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/`([a-z0-9-]+):([a-z0-9-]+)`/g)) {
      if (m[1] === PACK_NAME && m[2] !== SKILL_NAME) {
        r.add(file, firstLine + i, 'unknown-skill-ref', `names \`${m[0]}\`, which is not a skill of this pack`);
      }
    }
  });
}

function readSkill(r: Reader): string | null {
  const file = `${SKILL_DIR}/${SKILL_FILE}`;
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
  if (parsed.data.name !== SKILL_NAME) {
    r.add(file, 1, 'name-mismatch', `name "${parsed.data.name}" must equal the folder name "${SKILL_NAME}"`);
  }
  r.problems.push(...checkText(file, parsed.data.description, SKILL_TEXT, 3));
  const { text: body, skipped } = trimBlankLines(fm.value.body);
  const firstLine = fm.value.bodyLine + skipped;
  r.problems.push(...checkText(file, body, SKILL_TEXT, firstLine));
  skillRefProblems(r, file, body, firstLine);
  for (const name of SKILL_MUST_NAME) {
    if (!body.includes(name)) r.add(file, 0, 'skill-files', `does not name \`${name}\``);
  }
  for (const line of PITCH_LINES) {
    if (!body.includes(`\`${line}\``)) r.add(file, 0, 'pitch-lines', `does not name the pitch line \`${line}\``);
  }
  return body;
}

function readResource(r: Reader, path: string): string | null {
  const file = `${SKILL_DIR}/${path}`;
  const text = r.read(file);
  if (text === null) return null;
  r.problems.push(...checkText(file, text, RESOURCE_TEXT));
  skillRefProblems(r, file, text, 1);
  return text;
}

function checkReference(r: Reader, id: string, text: string): void {
  const file = `${SKILL_DIR}/${REFERENCE_DIR}/stack-${id}.md`;
  const fm = splitFrontmatter(text);
  if (!fm.ok) {
    r.add(file, fm.line, 'frontmatter', fm.message);
    return;
  }
  const parsed = ReferenceFrontmatterSchema.safeParse(fm.value.data);
  if (!parsed.success) {
    r.add(file, 1, 'frontmatter', zodMessage(parsed.error));
    return;
  }
  if (parsed.data.stack !== id) {
    r.add(file, 1, 'name-mismatch', `stack "${parsed.data.stack}" must equal the file's id "${id}"`);
  }
  const found = headings(fm.value.body);
  for (const section of REFERENCE_SECTIONS) {
    if (!found.has(section.toLowerCase())) r.add(file, 0, 'reference', `has no "## ${section}" section`);
  }
}

function checkChecklist(r: Reader, name: ChecklistName, text: string): void {
  const file = `${SKILL_DIR}/${CHECKLIST_FILES[name]}`;
  const lower = text.toLowerCase();
  for (const term of CHECKLIST_TERMS[name]) {
    if (!lower.includes(term.toLowerCase())) r.add(file, 0, 'checklist', `does not cover "${term}"`);
  }
  let items = 0;
  text.split('\n').forEach((line, i) => {
    if (!line.startsWith('- ')) return;
    if (!line.startsWith('- [ ] ')) {
      r.add(file, i + 1, 'checklist', 'every list line is an unchecked item, "- [ ] "');
      return;
    }
    items++;
    if (name === 'go-live' && !GO_LIVE_ACTORS.some((a) => line.startsWith(`- [ ] ${a} `))) {
      r.add(file, i + 1, 'checklist', `a go-live item starts with who does it: ${GO_LIVE_ACTORS.join(' or ')}`);
    }
  });
  if (items === 0) r.add(file, 0, 'checklist', 'has no items');
}

function checkHandover(r: Reader, text: string): void {
  const file = `${SKILL_DIR}/${TEMPLATE_FILES.handover}`;
  const found = headings(text);
  for (const section of HANDOVER_SECTIONS) {
    if (!found.has(section.toLowerCase())) r.add(file, 0, 'handover', `has no "## ${section}" section`);
  }
}

function checkPitchTemplate(r: Reader, text: string, referenceIds: readonly string[]): void {
  const file = `${SKILL_DIR}/${TEMPLATE_FILES.pitch}`;
  const screen = screenPitch(text, referenceIds);
  if (screen.outcome === 'invalid') {
    for (const p of screen.problems) r.add(file, 0, 'pitch-lines', p);
  } else if (screen.outcome !== 'questions' || screen.open.length !== PITCH_LINES.length) {
    r.add(file, 0, 'pitch-lines', 'every fixed line must be left as its <prompt> in the template');
  }
}

/** Reads and checks every shipped pack file. `sources` is null when a file is missing or malformed. */
export function readPackSources(root: string): { sources: PackSources | null; problems: PackProblem[] } {
  const r = new Reader(root);
  readManifest(r);
  const version = readVersion(r);
  const referenceIds = checkLayout(r);
  const body = readSkill(r);
  const files: Record<string, string> = {};
  let ok = true;
  for (const [name, path] of Object.entries(CHECKLIST_FILES) as [ChecklistName, string][]) {
    const text = readResource(r, path);
    if (text === null) ok = false;
    else {
      checkChecklist(r, name, text);
      files[path] = text;
    }
  }
  const pitch = readResource(r, TEMPLATE_FILES.pitch);
  if (pitch === null) ok = false;
  else {
    checkPitchTemplate(r, pitch, referenceIds);
    files[TEMPLATE_FILES.pitch] = pitch;
  }
  const handover = readResource(r, TEMPLATE_FILES.handover);
  if (handover === null) ok = false;
  else {
    checkHandover(r, handover);
    files[TEMPLATE_FILES.handover] = handover;
  }
  for (const id of referenceIds) {
    const path = `${REFERENCE_DIR}/stack-${id}.md`;
    const text = readResource(r, path);
    if (text === null) ok = false;
    else {
      checkReference(r, id, text);
      files[path] = text;
    }
  }
  const sources =
    ok && version !== null && body !== null && referenceIds.length > 0 ? { version, body, files, referenceIds } : null;
  return { sources, problems: r.problems };
}
