// Rule 2's CODEOWNERS half (plan §11): the file GitHub uses at the protected head holds
// `* @<owner>`, and no rule hands a path to anyone else or to no one (the last matching rule
// wins, so either would let a change merge without the owner's code-owner review). Pure.
// Decision 75: on a repo marked `reviews: optional` only config and repo settings need the owner's
// review, so `* @<owner>` is not required; owner-only rules must cover `.factory/`, `.github/` and
// the CODEOWNERS file itself instead (`*` covers them too). Every rule still lists only the owner.
import type { AppReviews } from '@asf/api';
import type { CheckFailure } from './workflows.js';

/** Where GitHub looks, in its order: the first one present is used. */
export const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'] as const;

export const CODEOWNERS_FIX = {
  'codeowners-missing': 'add CODEOWNERS with the line `* @<owner>`',
  'codeowners-owner': 'make `* @<owner>` a rule of CODEOWNERS',
  'codeowners-other-owner': 'list only @<owner> as the owner of every CODEOWNERS rule',
  'codeowners-config': 'list .factory/, .github/ and CODEOWNERS as owned by @<owner> in CODEOWNERS',
} as const;

/** The patterns that give a folder (`.factory`, `.github`) to a rule's owners: `/d/`, `d/`, `/d/**`, `d/**`. */
const dirPatterns = (dir: string): string[] => [`/${dir}/`, `${dir}/`, `/${dir}/**`, `${dir}/**`];

/**
 * Decision 75: the paths a review-optional repo's owner-only rules must cover, each with the
 * patterns that cover it. `*` covers every one. The root `CODEOWNERS` is always one (`.github/` is
 * already covered); when GitHub uses `docs/CODEOWNERS`, that file is too.
 */
function configTargets(codeownersPath: string): string[][] {
  const out = [dirPatterns('.factory'), dirPatterns('.github'), ['/CODEOWNERS', 'CODEOWNERS']];
  // A pattern with no slash (`CODEOWNERS`) matches the name in any folder.
  if (codeownersPath === 'docs/CODEOWNERS') out.push(['/docs/CODEOWNERS', 'docs/CODEOWNERS', 'CODEOWNERS']);
  return out;
}

/** Picks the file GitHub would use; null when none exists. */
export function pickCodeowners(files: Map<string, Buffer | null>): { path: string; text: string } | null {
  for (const path of CODEOWNERS_PATHS) {
    const buf = files.get(path);
    if (buf) return { path, text: buf.toString('utf8') };
  }
  return null;
}

export function checkCodeowners(
  file: { path: string; text: string } | null,
  ownerLogin: string,
  reviews: AppReviews = 'required',
): CheckFailure[] {
  const fix = (rule: keyof typeof CODEOWNERS_FIX) => CODEOWNERS_FIX[rule].replaceAll('<owner>', ownerLogin);
  if (!file) return [{ file: 'CODEOWNERS', line: null, rule: 'codeowners-missing', fix: fix('codeowners-missing') }];
  const want = `@${ownerLogin}`.toLowerCase();
  const out: CheckFailure[] = [];
  let hasStar = false;
  const ownerPatterns = new Set<string>();
  file.text.split(/\r?\n/).forEach((raw, idx) => {
    const line = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!line) return;
    const [pattern, ...owners] = line.split(/\s+/);
    const onlyOwner = owners.length > 0 && owners.every((o) => o.toLowerCase() === want);
    if (!onlyOwner) {
      out.push({ file: file.path, line: idx + 1, rule: 'codeowners-other-owner', fix: fix('codeowners-other-owner') });
    } else if (pattern === '*') hasStar = true;
    else if (pattern) ownerPatterns.add(pattern);
  });
  if (hasStar) return out;
  if (reviews !== 'optional') {
    out.unshift({ file: file.path, line: null, rule: 'codeowners-owner', fix: fix('codeowners-owner') });
  } else if (!configTargets(file.path).every((ps) => ps.some((p) => ownerPatterns.has(p)))) {
    out.unshift({ file: file.path, line: null, rule: 'codeowners-config', fix: fix('codeowners-config') });
  }
  return out;
}
