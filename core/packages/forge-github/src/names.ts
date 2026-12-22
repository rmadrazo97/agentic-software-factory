// Name checks done before any call leaves the host. Adapters import only seams, so the branch
// rule of `@asf/api` (`isFactoryBranch`) is restated here and pinned by a test against FakeForge.
import type { Repo } from '@asf/seams';
import { ForgeError } from '@asf/seams';

export const FACTORY_PREFIX = 'factory/';

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

/** v0.8: a GitHub user login (the same shape as an account name). */
export function isLogin(s: unknown): s is string {
  return typeof s === 'string' && OWNER_RE.test(s);
}
/**
 * A login as a repository's people list may name it: an account name, or an Enterprise Managed
 * User's `handle_shortcode` (the underscore is allowed there only). Never a URL segment here.
 */
const PERSON_LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;

/** Spec SA §4.2: a login in the collaborator list (`isLogin`, plus managed users' `_`). */
export function isPersonLogin(s: unknown): s is string {
  return typeof s === 'string' && PERSON_LOGIN_RE.test(s);
}
const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;

/** GitHub owner and repository names only: they become URL and mirror path segments. */
export function checkRepo(r: Repo): Repo {
  if (!OWNER_RE.test(r.owner) || !NAME_RE.test(r.name) || r.name === '.' || r.name === '..') {
    throw new ForgeError('not-found', 'not a GitHub repository name');
  }
  return r;
}

/** v0.8: a GitHub organisation name (it becomes a URL segment). */
export function checkOrg(org: string): string {
  if (typeof org !== 'string' || !OWNER_RE.test(org))
    throw new ForgeError('not-found', 'not a GitHub organisation name');
  return org;
}

/**
 * A branch name git and GitHub both accept (stricter than `git check-ref-format`): no empty
 * segment, none starting with `.`, no `..`, no leading `/` or `-`, no trailing `/` or `.`, no
 * control or special characters, no `.lock` segment end, no `@{`.
 */
export function isValidBranchName(branch: string): boolean {
  if (branch.length === 0 || branch.length > 255) return false;
  if (branch.startsWith('/') || branch.endsWith('/') || branch.startsWith('-')) return false;
  if (branch.includes('@{') || branch.includes('..') || branch === '@' || branch.endsWith('.')) return false;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(branch)) return false;
  for (const seg of branch.split('/')) {
    if (seg === '' || seg === '.' || seg === '..' || seg.startsWith('.') || seg.endsWith('.lock')) return false;
  }
  return true;
}

/** `factory/<something>`: the only branches the App pushes (plan §3, §11). */
export function isFactoryBranch(branch: string): boolean {
  return branch.startsWith(FACTORY_PREFIX) && branch.length > FACTORY_PREFIX.length && isValidBranchName(branch);
}

/** A full commit SHA (40 hex, or 64 for SHA-256 repositories). */
export function isSha(s: string): boolean {
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(s);
}

/** A path inside a tree: relative, no `.`/`..` segment, no NUL or backslash. */
export function isTreePath(p: string): boolean {
  if (p.length === 0 || p.startsWith('/') || p.includes('\0') || p.includes('\\')) return false;
  const segs = p.split('/');
  return segs.every((s) => s !== '' && s !== '.' && s !== '..');
}
