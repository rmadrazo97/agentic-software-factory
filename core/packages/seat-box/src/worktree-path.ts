// The lexical half of the path rule of the sandbox tools (inv-56): a tool path is a plain
// relative path inside the worktree. The other half, symlinks, is checked inside the microVM
// (`tools.ts`), since only the microVM knows what is a link there.
import { TOOL_PATH_MAX_BYTES } from './proposed-contract.js';

// C0 controls, DEL and C1 controls: a newline would split the `realpath` answer, and none of
// them belongs in a file name the factory publishes.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/;

/**
 * The normalised relative path (`a/b/c`, a trailing `/` dropped), or null when `path` is empty,
 * too long, absolute, holds `\`, a control character, an empty, `.` or `..` segment, or a `.git`
 * segment (the repository's own data is not a tool's to touch; `getFiles` never exports it).
 */
export function worktreeRelPath(path: string): string | null {
  if (path.length === 0 || Buffer.byteLength(path, 'utf8') > TOOL_PATH_MAX_BYTES) return null;
  if (path.startsWith('/') || path.includes('\\') || CONTROL_RE.test(path)) return null;
  const segs = path.split('/');
  if (segs[segs.length - 1] === '') segs.pop();
  if (segs.length === 0) return null;
  for (const s of segs) {
    if (s === '' || s === '.' || s === '..' || s === '.git') return null;
  }
  return segs.join('/');
}

/** The parent of a normalised relative path, or null at the worktree's top. */
export function parentRel(rel: string): string | null {
  const i = rel.lastIndexOf('/');
  return i < 0 ? null : rel.slice(0, i);
}
