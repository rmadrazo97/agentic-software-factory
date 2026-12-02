// `loadAddOnPack` (v0.8 agentic defence, ported from v1.x D5): builds an add-on pack's contents from a pinned tree's
// files. **Files only**, and fewer of them than `loadPack`: `pack.yaml`, `agents/*.md` and
// `skills/*/SKILL.md`, as text or YAML data; every other file (templates, references, code) is
// never read. An add-on pack switches nothing on (X3): a `policies/` folder, or a `triggers`,
// `routes`, `hooks`, `schedules`, `lanes` or `model` key anywhere in what is read, refuses it; an
// agent's tools are narrowed to `raise`. Agents and skills are named `<alias>:<name>`. Nothing is
// read without a pin: the caller asks only for an alias the lock holds (X1). Any problem throws an
// error that starts `<alias> pack refused:` (X4).
import {
  ADD_ON_PACK_REFUSED_KEYS,
  type AddOnPack,
  type AddOnPackContents,
  findHiddenText,
  isAddOnPack,
  type LockedPack,
  type PackAgent,
  type PackSkill,
  RAISE_TOOL,
} from '@asf/api';
import { parseYaml, splitFrontmatter } from '../parse.js';
import { PACK_MANIFEST_FILE, PACK_SKILL_DESCRIPTION_MAX, PACK_TEXT_MAX_BYTES } from './layout.js';

/** At most this many agents and skills an add-on pack ships *(ours)*. */
export const ADD_ON_PACK_ENTRIES_MAX = 16;

const NAME_RE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
// C0 controls but tab and newline, DEL and C1 controls (carriage returns included).
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

/** An add-on pack's files were refused; the message names the pack, the file and the rule. */
export class AddOnPackError extends Error {
  override readonly name = 'AddOnPackError';
  constructor(
    readonly alias: string,
    readonly problems: readonly string[],
  ) {
    super(`${alias} pack refused: ${problems.slice(0, 3).join('; ')}`);
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Every key path in a YAML value that names a refused switch key. */
function refusedKeys(v: unknown, path: string[] = []): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => refusedKeys(x, [...path, String(i)]));
  if (!isRecord(v)) return [];
  return Object.entries(v).flatMap(([k, x]) => [
    ...((ADD_ON_PACK_REFUSED_KEYS as readonly string[]).includes(k) ? [[...path, k].join('.')] : []),
    ...refusedKeys(x, [...path, k]),
  ]);
}

export interface LoadAddOnPackInput {
  /** The pinned tree's files by pack-relative path; null marks an absent file. */
  readonly files: ReadonlyMap<string, Buffer | null>;
  /** The lock entry the tree was fetched for (version and source); null: a local folder (tests). */
  readonly lock?: LockedPack<AddOnPack> | null;
}

/** The add-on pack's agents and skills, or a thrown `AddOnPackError` (`<alias> pack refused: …`). */
export function loadAddOnPack(alias: AddOnPack, i: LoadAddOnPackInput): AddOnPackContents {
  if (!isAddOnPack(alias)) throw new AddOnPackError(String(alias), ['not an add-on pack alias']);
  const problems: string[] = [];
  const files = new Map<string, Buffer>();
  for (const [k, v] of i.files) if (v !== null) files.set(k.startsWith('./') ? k.slice(2) : k, v);

  const policies = [...files.keys()].filter((f) => f.startsWith('policies/'));
  if (policies.length > 0) problems.push(`${policies[0]}: an add-on pack ships no policy`);

  const bad = (message: string): null => {
    problems.push(message);
    return null;
  };
  const text = (file: string): string | null => {
    const bytes = files.get(file);
    if (!bytes) return bad(`${file}: missing`);
    if (bytes.length > PACK_TEXT_MAX_BYTES) return bad(`${file}: over ${PACK_TEXT_MAX_BYTES} bytes`);
    let t: string;
    try {
      t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      return bad(`${file}: not UTF-8`);
    }
    if (t.split('\n').some((l) => CONTROL.test(l))) return bad(`${file}: a control character`);
    if (findHiddenText(t).length > 0) return bad(`${file}: hidden text`);
    return t;
  };
  const yaml = (file: string, source: string, offset = 0): unknown => {
    const p = parseYaml(file, source, offset);
    if (!p.ok) return bad(`${file}: not valid YAML`);
    const refused = refusedKeys(p.parsed.value);
    if (refused.length > 0) problems.push(`${file}: ${refused[0]} is a switch an add-on pack may not hold`);
    return p.parsed.value;
  };

  // pack.yaml: a Pack named after the alias.
  const manifestText = text(PACK_MANIFEST_FILE);
  const manifest = manifestText === null ? undefined : yaml(PACK_MANIFEST_FILE, manifestText);
  if (manifestText !== null) {
    const m = isRecord(manifest) ? manifest : {};
    const meta = isRecord(m.metadata) ? m.metadata : {};
    if (m.kind !== 'Pack' || meta.name !== alias) problems.push(`${PACK_MANIFEST_FILE}: a Pack named ${alias}`);
  }

  // agents/<name>.md: an Agent; its tools narrowed to `raise`.
  const agents: Record<string, PackAgent> = {};
  const agentFiles = [...files.keys()].filter((f) => /^agents\/[^/]+\.md$/.test(f)).sort();
  for (const file of agentFiles.slice(0, ADD_ON_PACK_ENTRIES_MAX)) {
    const name = file.slice('agents/'.length, -'.md'.length);
    const t = text(file);
    const fm = t === null ? null : splitFrontmatter(t);
    if (t !== null && !fm) problems.push(`${file}: no frontmatter`);
    if (!fm) continue;
    const v = yaml(file, fm.yaml, fm.lineOffset);
    const meta = isRecord(v) && isRecord(v.metadata) ? v.metadata : {};
    const spec = isRecord(v) && isRecord(v.spec) ? v.spec : {};
    if (!isRecord(v) || v.kind !== 'Agent' || meta.name !== name || !NAME_RE.test(name)) {
      problems.push(`${file}: an Agent named after its file`);
      continue;
    }
    const tools = Array.isArray(spec.tools) ? spec.tools : [];
    if (tools.some((x) => x !== RAISE_TOOL))
      problems.push(`${file}: an add-on pack agent's tools are ${RAISE_TOOL} only`);
    const card = fm.body.trim();
    if (card === '') problems.push(`${file}: the card is empty`);
    agents[name] = Object.freeze({
      name: `${alias}:${name}`,
      card: `${card}\n`,
      tools: tools.length > 0 ? [RAISE_TOOL] : [],
    });
  }

  // skills/<name>/SKILL.md: name and description only, name equals the folder.
  const skills: Record<string, PackSkill> = {};
  const skillFiles = [...files.keys()].filter((f) => /^skills\/[^/]+\/SKILL\.md$/.test(f)).sort();
  for (const file of skillFiles.slice(0, ADD_ON_PACK_ENTRIES_MAX)) {
    const name = file.split('/')[1] as string;
    const t = text(file);
    const fm = t === null ? null : splitFrontmatter(t);
    if (t !== null && !fm) problems.push(`${file}: no frontmatter`);
    if (!fm) continue;
    const v = yaml(file, fm.yaml, fm.lineOffset);
    const keys = isRecord(v) ? Object.keys(v).sort().join(',') : '';
    if (!isRecord(v) || keys !== 'description,name' || v.name !== name || !NAME_RE.test(name)) {
      problems.push(`${file}: frontmatter holds exactly name (the folder's) and description`);
      continue;
    }
    if (
      typeof v.description !== 'string' ||
      v.description.trim() === '' ||
      v.description.length > PACK_SKILL_DESCRIPTION_MAX
    ) {
      problems.push(`${file}: one short description`);
      continue;
    }
    const body = fm.body.trim();
    if (body === '') problems.push(`${file}: the skill has no body`);
    skills[name] = Object.freeze({ name: `${alias}:${name}`, body: `${body}\n` });
  }
  if (agentFiles.length + skillFiles.length > 2 * ADD_ON_PACK_ENTRIES_MAX) problems.push('too many agents or skills');
  if (agentFiles.length + skillFiles.length === 0) problems.push('the pack ships no agent and no skill');

  if (problems.length > 0) throw new AddOnPackError(alias, problems);
  const lock = i.lock ?? null;
  return Object.freeze({
    alias,
    version: lock?.ref.startsWith('v') ? lock.ref.slice(1) : lock ? `0.0.0+${lock.commit.slice(0, 12)}` : '0.0.0-local',
    agents: Object.freeze(agents),
    skills: Object.freeze(skills),
    source: lock ? Object.freeze({ commit: lock.commit, contentHash: lock.contentHash }) : null,
  });
}

/**
 * v1.x TRG: an add-on agent whose skill has another name (default: the skill of the agent's own
 * name). Fixed here, never read from a pack: `security:scanner` reads `security:scan`.
 */
export const ADD_ON_AGENT_SKILLS: Readonly<Record<string, string>> = Object.freeze({
  'security:scanner': 'security:scan',
});

/**
 * v0.8 agentic defence (VS-2): the kit text of a `scan` step on an `alert` lane whose agent is
 * `<alias>:<name>` (`AgentRefSchema`): the core pack's `scan` rules (`CorePack.kitText.scan`), then
 * the add-on agent's card, then the add-on skill of the same name, each as loaded (text only).
 * Null, so the launch is refused (`preflight: no-kit-text`), when the core pack has no `scan` text,
 * the ref names another pack, or the pack lacks that agent or skill. Nothing from the alert or the
 * checkout is ever added. v1.x TRG (wave 1 wiring): `security:scanner`, the agent of a `schedule`
 * lane, reads the skill `security:scan` (`ADD_ON_AGENT_SKILLS`), as its card says.
 */
export function addOnKitText(coreScan: string | undefined, pack: AddOnPackContents, agentRef: string): string | null {
  if (coreScan === undefined || coreScan.trim() === '') return null;
  const at = agentRef.indexOf(':');
  if (at < 0 || agentRef.slice(0, at) !== pack.alias) return null;
  const name = agentRef.slice(at + 1);
  const skillRef = Object.hasOwn(ADD_ON_AGENT_SKILLS, agentRef) ? ADD_ON_AGENT_SKILLS[agentRef] : agentRef;
  const skillName = (skillRef as string).slice(at + 1);
  const agent = Object.hasOwn(pack.agents, name) ? pack.agents[name] : undefined;
  const skill = Object.hasOwn(pack.skills, skillName) ? pack.skills[skillName] : undefined;
  if (!agent || !skill || agent.name !== agentRef || skill.name !== skillRef) return null;
  const block = (t: string) => t.replace(/\n+$/, '');
  return `${[coreScan, agent.card, skill.body].map(block).join('\n\n')}\n`;
}
