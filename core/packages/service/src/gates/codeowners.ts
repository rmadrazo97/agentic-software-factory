// Rule 2's CODEOWNERS half (plan §11): the file GitHub uses at the protected head holds
// `* @<owner>`, and no rule hands a path to anyone else or to no one (the last matching rule
// wins, so either would let a change merge without the owner's code-owner review). Pure.
// Decision 75: on a repo marked `reviews: optional` only config and repo settings need the owner's
// review, so `* @<owner>` is not required; owner-only rules must cover `.factory/`, `.github/` and
// the CODEOWNERS file itself instead (`*` covers them too), the rule apply uses
// (`coversFactoryConfig` in @asf/factory). Every rule still lists only the owner.
import type { AppReviews } from '@asf/api';
import { coversFactoryConfig } from '@asf/factory';
import { PULL_FILES_MAX } from '@asf/seams';
import type { CheckFailure } from './workflows.js';

/** Where GitHub looks, in its order: the first one present is used. */
export const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'] as const;

export const CODEOWNERS_FIX = {
  'codeowners-missing': 'add CODEOWNERS with the line `* @<owner>`',
  'codeowners-owner': 'make `* @<owner>` a rule of CODEOWNERS',
  'codeowners-other-owner': 'list only @<owner> as the owner of every CODEOWNERS rule',
  'codeowners-config': 'list .factory/, .github/ and CODEOWNERS as owned by @<owner> in CODEOWNERS',
  'codeowners-config-review':
    'require code owner review on the default branch, or make `* @<owner>` a rule of CODEOWNERS (a config-only CODEOWNERS needs it)',
  'codeowners-pattern': 'remove the `!` pattern from CODEOWNERS (GitHub does not support negation)',
} as const;

/** Picks the file GitHub would use; null when none exists. */
export function pickCodeowners(files: Map<string, Buffer | null>): { path: string; text: string } | null {
  for (const path of CODEOWNERS_PATHS) {
    const buf = files.get(path);
    if (buf) return { path, text: buf.toString('utf8') };
  }
  return null;
}

/** One CODEOWNERS rule: its 1-based line, pattern and owners. */
export interface CodeownersRule {
  line: number;
  pattern: string;
  owners: string[];
}

/**
 * The rules of a CODEOWNERS text, split on ASCII whitespace only (as apply reads it): a BOM or a
 * no-break space stays part of a token, so it never passes for `*` or for the owner. Pure.
 */
export function parseCodeownersRules(text: string): CodeownersRule[] {
  const out: CodeownersRule[] = [];
  text.split(/\r?\n/).forEach((raw, idx) => {
    const line = raw.replace(/(^|[ \t])#.*$/, '').replace(/^[ \t]+|[ \t]+$/g, '');
    if (!line) return;
    const [pattern = '', ...owners] = line.split(/[ \t]+/);
    out.push({ line: idx + 1, pattern, owners });
  });
  return out;
}

/**
 * Whether a CODEOWNERS `pattern` matches `file` (a repo-relative path), as GitHub reads it: a
 * leading `/` or an inner `/` anchors it at the root, a trailing `/` matches a folder's contents,
 * `*` and `?` stay in one path segment, `**` crosses them, and a match on a folder covers what is in
 * it. GitHub supports no `!` negation and no `[ ]` ranges (those characters are literal). Pure.
 */
export function codeownersPatternMatches(pattern: string, file: string): boolean {
  if (pattern === '*' || pattern === '**' || pattern === '/**') return true;
  let p = pattern;
  const dirOnly = p.endsWith('/');
  if (dirOnly) p = p.slice(0, -1);
  const anchored = p.startsWith('/') || p.includes('/');
  if (p.startsWith('/')) p = p.slice(1);
  if (!p) return false;
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i] as string;
    if (c === '*' && p[i + 1] === '*') {
      if (p[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else {
        re += '.*';
        i += 1;
      }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  }
  const prefix = anchored ? '^' : '^(?:.*/)?';
  const suffix = dirOnly ? '/.*$' : '(?:/.*)?$';
  return new RegExp(prefix + re + suffix).test(file);
}

/**
 * Decision 75, for the factory's own auto-merge: whether any of `files` is one the CODEOWNERS
 * `text` gives to `ownerLogin` (the last matching rule wins, as on GitHub). Pure.
 */
export function touchesOwnerPath(text: string, ownerLogin: string, files: readonly string[]): boolean {
  const want = `@${ownerLogin}`.toLowerCase();
  const rules = parseCodeownersRules(text).filter((r) => !r.pattern.startsWith('!'));
  return files.some((f) => {
    let last: CodeownersRule | undefined;
    for (const r of rules) if (codeownersPatternMatches(r.pattern, f)) last = r;
    return last?.owners.some((o) => o.toLowerCase() === want) === true;
  });
}

/**
 * Decision 75, auto-merge's fact: whether the pull request touches an owner path, or null (refuse)
 * when it cannot be known: no CODEOWNERS on the default branch, a diff that was not fully read, or
 * a file list at GitHub's listing cap (`PULL_FILES_MAX`: it may be cut). Pure.
 */
export function ownerPathTouchedOf(
  file: { text: string } | null,
  ownerLogin: string,
  files: readonly string[],
  diffTruncated: boolean,
): boolean | null {
  if (file === null || diffTruncated || files.length >= PULL_FILES_MAX) return null;
  return touchesOwnerPath(file.text, ownerLogin, files);
}

/**
 * `codeOwnerReview`: the default branch's rule as read (null: unread). Decision 75: a
 * review-optional repo's config-only form (no `* @owner`) holds only while GitHub requires a code
 * owner's review, since otherwise nothing makes the owner review `.factory/` and `.github/`.
 */
export function checkCodeowners(
  file: { path: string; text: string } | null,
  ownerLogin: string,
  reviews: AppReviews = 'required',
  codeOwnerReview: boolean | null = null,
): CheckFailure[] {
  const fix = (rule: keyof typeof CODEOWNERS_FIX) => CODEOWNERS_FIX[rule].replaceAll('<owner>', ownerLogin);
  if (!file) return [{ file: 'CODEOWNERS', line: null, rule: 'codeowners-missing', fix: fix('codeowners-missing') }];
  const want = `@${ownerLogin}`.toLowerCase();
  const out: CheckFailure[] = [];
  let hasStar = false;
  const ownerPatterns = new Set<string>();
  for (const { line, pattern, owners } of parseCodeownersRules(file.text)) {
    if (pattern.startsWith('!')) {
      out.push({ file: file.path, line, rule: 'codeowners-pattern', fix: fix('codeowners-pattern') });
      continue;
    }
    const onlyOwner = owners.length > 0 && owners.every((o) => o.toLowerCase() === want);
    if (!onlyOwner) {
      out.push({ file: file.path, line, rule: 'codeowners-other-owner', fix: fix('codeowners-other-owner') });
    } else if (pattern === '*') hasStar = true;
    else ownerPatterns.add(pattern);
  }
  if (hasStar) return out;
  if (reviews !== 'optional') {
    out.unshift({ file: file.path, line: null, rule: 'codeowners-owner', fix: fix('codeowners-owner') });
  } else if (!coversFactoryConfig(ownerPatterns, file.path)) {
    out.unshift({ file: file.path, line: null, rule: 'codeowners-config', fix: fix('codeowners-config') });
  } else if (codeOwnerReview !== true) {
    out.unshift({
      file: file.path,
      line: null,
      rule: 'codeowners-config-review',
      fix: fix('codeowners-config-review'),
    });
  }
  return out;
}
