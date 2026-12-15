// The write-scope pre-check of a `spec` or `onboard` step (plan-v0.3 §3.1 step 5, §3.4 step 3,
// invariants 9 and 26 extended). Publish (V3-11) is the authority: it refuses a changed path
// outside `writeScope` with `forbidden-path` and pushes nothing. This check runs before anything
// is published for the step, so an onboarding run whose step wrote outside its scope opens no
// control-repo pull request either (that one is opened first, §3.4 step 4). It can only refuse.
// It reads the buffered worktree tar for paths and sizes only; nothing in it is trusted further.
import { Readable } from 'node:stream';
import { matchGlobWhole, ONBOARD_CONTEXT_SEED, STEP_LIMITS } from '@asf/api';
import { readTar, type TarEntry } from '@asf/seams';

export type ScopeCheck =
  /** `changed`: added or changed paths, all in scope (deletions are publish's to count). */
  | { ok: true; worktree: Readable; changed: number }
  /** `paths`: changed paths outside the scope (for the log count only; never shown). */
  | { ok: false; reason: 'forbidden-path' | 'harness' | 'too-large'; paths: string[] };

/** The onboard step's context seed limits, and the seed paths the app itself had (`seedExistingIn`). */
export interface AddOnly {
  paths: readonly string[];
  linesMax: number;
  bytesMax: number;
  /** Seed paths the app had at the run's app commit, in any letter case: never changed or removed. */
  existing: readonly string[];
}

/**
 * Added or changed paths of `worktree` against `parent` (the step's checkout) that match none of
 * `scope` (`matchGlobWhole`). Deletions are left to publish, which knows the denied paths the
 * checkout left out. With `agentsMdLinesMax`, the `AGENTS.md` files changed, summed, may have at
 * most that many lines (onboarding §1: 400 in all). With `addOnly` (the onboard step's context
 * seed), a seed path the app had (`existing`) may not be changed or removed (`forbidden-path`);
 * any other must be a regular file of at most `linesMax` lines and `bytesMax` bytes (`too-large`,
 * as publish names it). Returns a fresh stream of the same bytes.
 */
export async function checkWriteScope(
  worktree: Readable,
  parent: readonly TarEntry[],
  scope: readonly string[],
  o: { agentsMdLinesMax?: number; addOnly?: AddOnly } = {},
): Promise<ScopeCheck> {
  const chunks: Buffer[] = [];
  for await (const c of worktree) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
  const bytes = Buffer.concat(chunks);
  let entries: TarEntry[];
  try {
    entries = await readTar(Readable.from([bytes]));
  } catch {
    // An unreadable tar is an unusable output (publish would refuse it as `bad-tar`).
    return { ok: false, reason: 'harness', paths: [] };
  }
  const before = new Map(parent.map((e) => [e.path, e]));
  const outside: string[] = [];
  let agentsLines = 0;
  let inScope = 0;
  let overlong = false;
  for (const e of entries) {
    if (e.type === 'directory' || !changed(before.get(e.path), e)) continue;
    inScope += 1;
    if (!scope.some((p) => matchGlobWhole(p, e.path))) outside.push(e.path);
    else if (o.addOnly?.paths.includes(e.path)) {
      // The seed never writes over the app's own context file, and is a plain file.
      if (o.addOnly.existing.includes(e.path) || e.type !== 'file') outside.push(e.path);
      else if (lineCount(e.content) > o.addOnly.linesMax || e.content.length > o.addOnly.bytesMax) overlong = true;
    } else if (e.type === 'file' && (e.path === 'AGENTS.md' || e.path.endsWith('/AGENTS.md')))
      agentsLines += lineCount(e.content);
  }
  // The app's own seed file removed: the one deletion checked here (publish checks the rest).
  if (o.addOnly) {
    const now = new Set(entries.map((e) => e.path));
    for (const p of o.addOnly.existing) if (before.has(p) && !now.has(p)) outside.push(p);
  }
  if (outside.length > 0) return { ok: false, reason: 'forbidden-path', paths: outside };
  if (overlong) return { ok: false, reason: 'too-large', paths: [] };
  if (o.agentsMdLinesMax !== undefined && agentsLines > o.agentsMdLinesMax)
    return { ok: false, reason: 'forbidden-path', paths: [] };
  return { ok: true, worktree: Readable.from([bytes]), changed: inScope };
}

/** Lines of a text file: newline count, plus one for a last line without a newline. */
export function lineCount(content: Buffer): number {
  if (content.length === 0) return 0;
  let n = 0;
  for (const b of content) if (b === 0x0a) n += 1;
  return content[content.length - 1] === 0x0a ? n : n + 1;
}

function changed(before: TarEntry | undefined, after: TarEntry): boolean {
  if (!before || before.type !== after.type) return true;
  if (after.type === 'file' && before.type === 'file') return !before.content.equals(after.content);
  if (after.type === 'symlink' && before.type === 'symlink') return before.linkTarget !== after.linkTarget;
  return after.type === 'other';
}

export const AGENTS_MD_LINES_MAX = STEP_LIMITS.agentsMdLinesMax;

/** The onboard step's context seed: its paths and each file's caps. */
export const CONTEXT_SEED = {
  paths: ONBOARD_CONTEXT_SEED,
  linesMax: STEP_LIMITS.contextSeedLinesMax,
  bytesMax: STEP_LIMITS.contextSeedBytesMax,
} as const;

/** The seed paths `entries` (a checkout of the app commit) holds in any letter case. */
export function seedExistingIn(entries: readonly TarEntry[], paths: readonly string[]): string[] {
  const held = new Set(entries.filter((e) => e.type !== 'directory').map((e) => e.path.toLowerCase()));
  return paths.filter((p) => held.has(p.toLowerCase()));
}
