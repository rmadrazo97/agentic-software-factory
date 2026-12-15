// plan-ofs WP6b (§7.8, §10 S26): the `codeowners` apply check. The forge enforces owner review of
// every `.factory/**` change (CODEOWNERS + the committed ruleset), and apply checks that the
// enforcement is in place: the CODEOWNERS file GitHub uses (the first of `.github/CODEOWNERS`,
// `CODEOWNERS`, `docs/CODEOWNERS`) must exist and hold exactly one rule, `* @<owner>`, where the
// owner is `host.yaml owner.login` (a trust anchor, so the repo cannot name another owner). Comment
// and blank lines are allowed. Anything else refuses the commit (`codeowners-changed`); the last
// valid config stays. Pure.
//
// This ports the rule of setup's `codeowners` check (`service/src/gates/codeowners.ts`, used by
// `poc-setup.sh`), made strict as §7.8 says ("any rule other than `* @<host owner.login>`"): setup's
// check also accepts more rules that name only the owner. The two meet in WP8b, when setup moves onto
// this one.
import { diag, type FactoryDiagnostic } from './diagnostics.js';

/** Where GitHub looks, in its order: the first one present is the one it uses. */
export const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'] as const;

/** The file GitHub would use, from the bytes read at the applied commit; null when none exists. */
export function pickCodeownersFile(
  read: ReadonlyMap<string, Uint8Array | string | null>,
): { path: string; text: string } | null {
  for (const path of CODEOWNERS_PATHS) {
    const v = read.get(path);
    if (v === undefined || v === null) continue;
    return { path, text: typeof v === 'string' ? v : new TextDecoder().decode(v) };
  }
  return null;
}

/**
 * §7.8: `file` (the CODEOWNERS file GitHub uses, null when there is none) holds exactly `* @<owner>`
 * (case-insensitive login), with any number of comment or blank lines. One `codeowners-changed` error
 * names the first difference; it never quotes another login.
 */
export function checkCodeowners(file: { path: string; text: string } | null, ownerLogin: string): FactoryDiagnostic[] {
  const fix = `make the CODEOWNERS file GitHub uses hold the one rule \`* @${ownerLogin}\` (the host's owner)`;
  if (!file) {
    return [diag('codeowners-changed', 'CODEOWNERS', 'the control repo has no CODEOWNERS file GitHub would use', fix)];
  }
  const want = `@${ownerLogin}`.toLowerCase();
  const rules: { line: number; pattern: string; owners: string[] }[] = [];
  file.text.split(/\r?\n/).forEach((raw, idx) => {
    const text = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!text) return;
    const [pattern = '', ...owners] = text.split(/\s+/);
    rules.push({ line: idx + 1, pattern, owners });
  });
  const bad = rules.find((r) => r.pattern !== '*' || r.owners.length !== 1 || r.owners[0]?.toLowerCase() !== want);
  if (bad) {
    return [
      diag('codeowners-changed', file.path, `${file.path} line ${bad.line} is not the one rule \`* @<owner>\``, fix, {
        line: bad.line,
      }),
    ];
  }
  if (rules.length !== 1) {
    return [
      diag(
        'codeowners-changed',
        file.path,
        rules.length === 0 ? `${file.path} holds no rule` : `${file.path} repeats the rule`,
        fix,
      ),
    ];
  }
  return [];
}
