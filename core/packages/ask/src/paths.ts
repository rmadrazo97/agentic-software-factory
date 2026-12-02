// What may enter the `ask` mount (ASK-1; design "Asking" 2): `AGENTS.md` and `context/**`, never
// code, minus `dataBoundaries.deny`. An allowlist first, then refusals; both fail closed.
import {
  FORBIDDEN_PATHS,
  forbiddenClass,
  hasHiddenPathCodePoint,
  matchAny,
  pathSegments,
  takeoverFoldedPaths,
} from '@asf/api';

/** The instruction file every agent reads; at any depth (root, app, area). Case-sensitive. */
export const CONTEXT_FILE = 'AGENTS.md';
/** The context folder, at the repo root only (design "Shared context"). */
export const CONTEXT_DIR = 'context';
/** (ours) Context is Markdown (design summary): `context/**` files must end in `.md`. */
export const CONTEXT_EXT = '.md';

/**
 * (ours) Folders whose `AGENTS.md` is not certified context: skill and agent folders (skills
 * change by factory-change proposal, not as context), vendored or installed code. Any segment
 * starting with `.` is refused too (`.claude/`, `.github/`, `.agents/`, ...).
 */
export const NOT_CONTEXT_SEGMENTS = ['skills', 'agents', 'node_modules', 'vendor', 'third_party'] as const;

/** Why a path is not mounted, or null when it may be. */
export type MountRefusal =
  | 'unsafe-path'
  | 'hidden-code-point'
  | 'not-context'
  | 'not-markdown'
  | 'denied'
  | 'forbidden'
  | 'folded-denied';

/**
 * The allowlist and the guards, in order. `deny` is the effective `dataBoundaries.deny`. A case
 * or Unicode variant of a denied or forbidden path is refused too (`Secrets/…`, `.GitHub/…`), as
 * the raise quote guard does: the guard fails closed (ours).
 */
export function mountRefusal(path: string, deny: readonly string[]): MountRefusal | null {
  const segs = pathSegments(path);
  if (!segs) return 'unsafe-path';
  if (hasHiddenPathCodePoint(path)) return 'hidden-code-point';
  const last = segs[segs.length - 1] as string;
  const isAgents = last === CONTEXT_FILE;
  const isContextDir = segs.length >= 2 && segs[0] === CONTEXT_DIR;
  if (!isAgents && !isContextDir) return 'not-context';
  if (isContextDir && !isAgents && !last.endsWith(CONTEXT_EXT)) return 'not-markdown';
  const dirs = segs.slice(0, -1);
  if (dirs.some((d) => d.startsWith('.') || (NOT_CONTEXT_SEGMENTS as readonly string[]).includes(d))) {
    return 'not-context';
  }
  const cls = forbiddenClass(path, deny);
  if (cls === 'denied') return 'denied';
  if (cls !== null) return 'forbidden';
  const folded = takeoverFoldedPaths(path);
  if (!folded) return 'unsafe-path';
  const lowered = [...deny, ...Object.values(FORBIDDEN_PATHS).flat()].map((p) => p.toLowerCase());
  if (folded.some((f) => matchAny(lowered, f))) return 'folded-denied';
  const foldedNotContext = folded.some((f) =>
    f
      .split('/')
      .slice(0, -1)
      .some((d) => d.startsWith('.') || (NOT_CONTEXT_SEGMENTS as readonly string[]).includes(d)),
  );
  if (foldedNotContext) return 'not-context';
  return null;
}

export function isMountable(path: string, deny: readonly string[]): boolean {
  return mountRefusal(path, deny) === null;
}
