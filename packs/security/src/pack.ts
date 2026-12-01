// The pack value, and its switch: off unless `.factory/factory.lock` pins the alias `security`
// (plan-v1.x SEC: "Pack not in the lock"; inv-X-3). Nothing is read at import, and an unpinned
// factory reads no file. A pin that is malformed, or pinned files the lint refuses, throws an
// error that names the pack (inv-X-4: on and misconfigured fails closed and names itself).
//
// The pack switches nothing else on. Its lanes (a `schedule` lane for `security:scan`, an `alert`
// lane for `security:script-triage`) exist only when a person merges them into
// `Policy.apps.<app>.triggers`, and the sensor only when a person commits its workflow.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AddOnLockLike, type AddOnPack, LockedPackEntrySchema, type PackAgent, type PackSkill } from '@asf/api';
import { lintPack } from './check.js';
import { splitFrontmatter } from './frontmatter.js';
import {
  AGENT_TOOLS,
  AGENTS,
  type AgentName,
  agentFile,
  PACK_NAME,
  SKILLS,
  type SkillName,
  skillFile,
  TEMPLATE_FILES,
} from './layout.js';
import { PackError, PinError } from './problems.js';
import { PACK_ROOT } from './root.js';

export interface SecurityPack {
  readonly name: typeof PACK_NAME;
  readonly version: string;
  /**
   * `security:script-triage` and (v0.8 log watch) `security:log-triage`, each an `alert` lane's
   * agent, and `security:scanner` (a v1.x `schedule` lane: inert in v0.8).
   */
  readonly agents: Readonly<Record<AgentName, PackAgent>>;
  readonly skills: Readonly<Record<SkillName, PackSkill>>;
  /**
   * The sensor template, for a person to commit under `.github/` (the App has no `workflows`
   * permission). Never part of a run's prompt or mount.
   */
  readonly sensorTemplate: Readonly<{ workflow: string; monitor: string; inventory: string }>;
}

function body(root: string, file: string): string {
  const fm = splitFrontmatter(readFileSync(join(root, file), 'utf8'));
  if (!fm.ok) throw new PackError([{ file, line: fm.line, rule: 'frontmatter', message: fm.message }]);
  return `${fm.value.body.trim()}\n`;
}

/** Reads and checks the pack's files; throws `PackError` on any problem (fail closed). */
export function loadSecurityPack(root: string = PACK_ROOT): SecurityPack {
  const problems = lintPack(root);
  if (problems.length > 0) throw new PackError(problems);
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
  const agent = (a: AgentName): PackAgent =>
    Object.freeze({ name: `${PACK_NAME}:${a}`, card: body(root, agentFile(a)), tools: [...AGENT_TOOLS] });
  const agents: Record<AgentName, PackAgent> = {
    'script-triage': agent('script-triage'),
    scanner: agent('scanner'),
    'log-triage': agent('log-triage'),
  };
  if (Object.keys(agents).sort().join() !== [...AGENTS].sort().join())
    throw new Error('security pack: agent list drift');
  const skills = Object.fromEntries(
    SKILLS.map((s) => [s, Object.freeze({ name: `${PACK_NAME}:${s}`, body: body(root, skillFile(s)) })]),
  ) as Record<SkillName, PackSkill>;
  const t = (f: string) => readFileSync(join(root, f), 'utf8');
  return Object.freeze({
    name: PACK_NAME,
    version: manifest.version,
    agents: Object.freeze(agents),
    skills: Object.freeze(skills),
    sensorTemplate: Object.freeze({
      workflow: t(TEMPLATE_FILES.workflow),
      monitor: t(TEMPLATE_FILES.monitor),
      inventory: t(TEMPLATE_FILES.inventory),
    }),
  });
}

/**
 * The parts of `.factory/factory.lock` this switch reads: api's `AddOnLockLike` (V1x contracts
 * design D5: `ADD_ON_PACKS` holds this alias, so a pin is a lock entry the spec admits).
 */
export type LockLike = AddOnLockLike;

const ALIAS: AddOnPack = PACK_NAME;

/** True when the lock has an own entry for this pack's alias. Presence is the only switch. */
export function isPinned(lock: LockLike | null | undefined): boolean {
  const packs = lock?.packs;
  return packs != null && typeof packs === 'object' && Object.hasOwn(packs, ALIAS);
}

/**
 * The pack when the lock pins it, else null (off: no file read). `root` is where the pinned tree
 * was installed; fetching it at `commit` and checking `contentHash` is the general packs mechanism
 * (`PackSource`, `treeHash`), not this pack's job.
 */
export function securityPackFor(lock: LockLike | null | undefined, root: string = PACK_ROOT): SecurityPack | null {
  if (!isPinned(lock)) return null;
  const pin = LockedPackEntrySchema.safeParse(lock?.packs?.[ALIAS]);
  if (!pin.success) {
    const where = pin.error.issues.map((i) => i.path.join('.') || '(entry)').join(', ');
    throw new PinError(`the lock entry "${PACK_NAME}" is not a pinned source (${where})`);
  }
  return loadSecurityPack(root);
}
