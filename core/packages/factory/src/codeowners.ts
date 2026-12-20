// plan-ofs WP6b (§7.8, §10 S26): the `codeowners` apply check. The forge enforces owner review of
// every `.factory/**` change (CODEOWNERS + the committed ruleset), and apply checks that the
// enforcement is in place: the CODEOWNERS file GitHub uses (the first of `.github/CODEOWNERS`,
// `CODEOWNERS`, `docs/CODEOWNERS` present at the commit) must be a regular file that holds exactly
// one rule, `* @<owner>`, where the owner is `host.yaml owner.login` (a trust anchor, so the repo
// cannot name another owner). Comment and blank lines are allowed. Anything else refuses the commit
// (`codeowners-changed`); the last valid config stays. Pure: the caller reads the file.
//
// Strict on purpose (review of #204): the first present location decides. A file there that is too
// large, unreadable, not a regular file (a symbolic link) or not plain ASCII text refuses; it never
// falls through to the next location. The bytes are decoded as fatal UTF-8 with no BOM stripping,
// and every line must match one regex: no trimming, no lenient whitespace. Interim (owner Q10):
// `docs/CODEOWNERS` in effect refuses too, until §9 makes that path always-human.
//
// This ports the rule of setup's `codeowners` check (`service/src/gates/codeowners.ts`, used by
// `poc-setup.sh`), made strict as §7.8 says ("any rule other than `* @<host owner.login>`"): setup's
// check also accepts more rules that name only the owner. The two meet in WP8b.
//
// Decision 75 (owner, 2026-12-20): when the control repo's own app entry is `reviews: optional`,
// only config and repo settings need the owner's review. Apply then also accepts a file made only
// of owner-only rules (`<pattern> @<owner>`, one space, nothing else) that together cover
// `.factory/`, `.github/` and `CODEOWNERS`: the rule the CI check uses (`coversFactoryConfig`).
import type { AppReviews } from '@asf/api';
import { diag, type FactoryDiagnostic } from './diagnostics.js';

/** Where GitHub looks, in its order: the first one present is the one it uses. */
export const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'] as const;
/** The largest CODEOWNERS file apply reads (GitHub's own limit is 3 MB; a real one is a few lines). */
export const CODEOWNERS_MAX_BYTES = 64 * 1024;

/**
 * The CODEOWNERS file in effect at the commit, as the caller read it: the first location present,
 * with its bytes, or why it could not be read (`refused`); null when no location holds anything.
 */
export type CodeownersFile = { path: string; bytes: Uint8Array } | { path: string; refused: string } | null;

/** A GitHub login (the same shape `host.yaml owner.login` has). */
const LOGIN = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})';
/** One line: blank, a comment, or the one rule. Nothing else, and no other whitespace. */
const LINE_RE = new RegExp(`^(?:|#[\\x20-\\x7e\\t]*|\\* @(${LOGIN}))$`);
/** Decision 75: one line of a review-optional file: blank, a comment, or `<pattern> @<login>` (no `#` or `!` first). */
const OPTIONAL_LINE_RE = new RegExp(`^(?:|#[\\x20-\\x7e\\t]*|([\\x22\\x24-\\x7e][\\x21-\\x7e]*) @(${LOGIN}))$`);
/** Printable ASCII, tab, CR and LF only. */
const TEXT_RE = /^[\x20-\x7e\t\r\n]*$/;

/** The patterns that give a folder (`.factory`, `.github`) to a rule's owners: `/d/`, `d/`, `/d/**`, `d/**`. */
const dirPatterns = (dir: string): string[] => [`/${dir}/`, `${dir}/`, `/${dir}/**`, `${dir}/**`];

/**
 * Decision 75, shared by apply and the CI check: do owner-only rules with these `patterns` cover
 * `.factory/`, `.github/` and the root `CODEOWNERS` (`/CODEOWNERS` or `CODEOWNERS`), and also
 * `docs/CODEOWNERS` when that is the file GitHub uses (`codeownersPath`)? `*` covers every one.
 * The caller makes sure every rule lists only the owner, so no later rule can take a path back
 * (the last matching rule wins). Pure.
 */
export function coversFactoryConfig(patterns: ReadonlySet<string>, codeownersPath: string): boolean {
  if (patterns.has('*')) return true;
  const targets = [dirPatterns('.factory'), dirPatterns('.github'), ['/CODEOWNERS', 'CODEOWNERS']];
  // A pattern with no slash (`CODEOWNERS`) matches the name in any folder.
  if (codeownersPath === 'docs/CODEOWNERS') targets.push(['/docs/CODEOWNERS', 'docs/CODEOWNERS', 'CODEOWNERS']);
  return targets.every((ps) => ps.some((p) => patterns.has(p)));
}

/**
 * §7.8: `file` holds exactly `* @<owner>` (case-insensitive login), with any number of comment or
 * blank lines (LF or CRLF). One `codeowners-changed` error names the first difference; it never
 * quotes another login. Decision 75, `reviews: 'optional'` (the control repo's own mark): the file
 * may instead hold any number of `<pattern> @<owner>` rules (no `!` negation, the same strict
 * bytes and spacing) that together pass `coversFactoryConfig`; `* @<owner>` still passes. The
 * control repo's live ruleset must then still require code-owner review (apply's `rulesets` check).
 */
export function checkCodeowners(
  file: CodeownersFile,
  ownerLogin: string,
  reviews: AppReviews = 'required',
): FactoryDiagnostic[] {
  const fix =
    reviews === 'optional'
      ? `make .github/CODEOWNERS a regular text file whose rules each name only @${ownerLogin} (the host's owner) and give it .factory/, .github/ and CODEOWNERS (or \`*\`)`
      : `make .github/CODEOWNERS a regular text file holding the one rule \`* @${ownerLogin}\` (the host's owner)`;
  const refuse = (path: string, message: string, line?: number): FactoryDiagnostic[] => [
    diag('codeowners-changed', path, message, fix, line === undefined ? {} : { line }),
  ];
  if (!file) return refuse('CODEOWNERS', 'the control repo has no CODEOWNERS file GitHub would use');
  if ('refused' in file) return refuse(file.path, `${file.path} cannot be checked: ${file.refused}`);
  if (file.path === 'docs/CODEOWNERS') {
    return refuse(
      file.path,
      'the CODEOWNERS file in effect is docs/CODEOWNERS; apply accepts .github/CODEOWNERS or CODEOWNERS',
    );
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(file.bytes);
  } catch {
    return refuse(file.path, `${file.path} is not UTF-8 text`);
  }
  if (!TEXT_RE.test(text)) return refuse(file.path, `${file.path} holds a character other than printable ASCII`);
  const want = ownerLogin.toLowerCase();
  if (reviews === 'optional') return checkOptional(file.path, text, want, refuse);
  let rules = 0;
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  for (const [idx, raw] of lines.entries()) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const m = LINE_RE.exec(line);
    if (!m) return refuse(file.path, `${file.path} line ${idx + 1} is not the one rule \`* @<owner>\``, idx + 1);
    if (m[1] === undefined) continue;
    if (m[1].toLowerCase() !== want) {
      return refuse(file.path, `${file.path} line ${idx + 1} names an owner other than the host's`, idx + 1);
    }
    rules++;
  }
  if (rules !== 1)
    return refuse(file.path, rules === 0 ? `${file.path} holds no rule` : `${file.path} repeats the rule`);
  return [];
}

/** Decision 75: the review-optional form. Every rule names only the owner; together they cover the config. */
function checkOptional(
  path: string,
  text: string,
  want: string,
  refuse: (path: string, message: string, line?: number) => FactoryDiagnostic[],
): FactoryDiagnostic[] {
  const patterns = new Set<string>();
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  for (const [idx, raw] of lines.entries()) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const m = OPTIONAL_LINE_RE.exec(line);
    if (!m) return refuse(path, `${path} line ${idx + 1} is not a rule \`<pattern> @<owner>\``, idx + 1);
    if (m[1] === undefined || m[2] === undefined) continue;
    if (m[2].toLowerCase() !== want) {
      return refuse(path, `${path} line ${idx + 1} names an owner other than the host's`, idx + 1);
    }
    patterns.add(m[1]);
  }
  if (!coversFactoryConfig(patterns, path)) {
    return refuse(path, `${path} does not give .factory/, .github/ and CODEOWNERS to the host's owner`);
  }
  return [];
}
