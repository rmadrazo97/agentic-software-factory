// Rule 2's CODEOWNERS half (plan §11): the file GitHub uses at the protected head holds
// `* @<owner>`, and no rule hands a path to anyone else or to no one (the last matching rule
// wins, so either would let a change merge without the owner's code-owner review). Pure.
import type { CheckFailure } from './workflows.js';

/** Where GitHub looks, in its order: the first one present is used. */
export const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'] as const;

export const CODEOWNERS_FIX = {
  'codeowners-missing': 'add CODEOWNERS with the line `* @<owner>`',
  'codeowners-owner': 'make `* @<owner>` a rule of CODEOWNERS',
  'codeowners-other-owner': 'list only @<owner> as the owner of every CODEOWNERS rule',
} as const;

/** Picks the file GitHub would use; null when none exists. */
export function pickCodeowners(files: Map<string, Buffer | null>): { path: string; text: string } | null {
  for (const path of CODEOWNERS_PATHS) {
    const buf = files.get(path);
    if (buf) return { path, text: buf.toString('utf8') };
  }
  return null;
}

export function checkCodeowners(file: { path: string; text: string } | null, ownerLogin: string): CheckFailure[] {
  const fix = (rule: keyof typeof CODEOWNERS_FIX) => CODEOWNERS_FIX[rule].replaceAll('<owner>', ownerLogin);
  if (!file) return [{ file: 'CODEOWNERS', line: null, rule: 'codeowners-missing', fix: fix('codeowners-missing') }];
  const want = `@${ownerLogin}`.toLowerCase();
  const out: CheckFailure[] = [];
  let hasStar = false;
  file.text.split(/\r?\n/).forEach((raw, idx) => {
    const line = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!line) return;
    const [pattern, ...owners] = line.split(/\s+/);
    const onlyOwner = owners.length > 0 && owners.every((o) => o.toLowerCase() === want);
    if (!onlyOwner) {
      out.push({ file: file.path, line: idx + 1, rule: 'codeowners-other-owner', fix: fix('codeowners-other-owner') });
    } else if (pattern === '*') hasStar = true;
  });
  if (!hasStar) out.unshift({ file: file.path, line: null, rule: 'codeowners-owner', fix: fix('codeowners-owner') });
  return out;
}
