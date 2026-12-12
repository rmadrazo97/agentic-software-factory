// A3 fixed structures, part one (plan-ofs §4.1, §6.2): the layout and path rules of profile 1. They
// run on the git tree listing, with exact case, never on `fs.exists`. Each rule has a refusing
// fixture under `fixtures/paths/`. The worker set, blueprint, trigger vocabulary, lock and secret
// scan (the rest of A3) are later work packages.
import { diag, type FactoryDiagnostic } from './diagnostics.js';

/** A DNS label, as the legacy `dnsLabel` (`factory.schema.json`). */
export const DNS_LABEL_RE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
/** An automation directory name (§6.2), as a legacy lane name. */
export const AUTOMATION_NAME_RE = /^[a-z][a-z0-9-]{0,31}$/;

/** The only files allowed at the root (§4.1). */
export const ROOT_FILES = ['factory.yaml', 'factory.lock', 'README.md'] as const;
/** OFS directories profile 1 refuses outright (§6.2). */
export const UNSUPPORTED_DIRS = ['scorers', 'benchmarks'] as const;

export interface LayoutInput {
  /** Every file path of the tree, relative to the OFS root (the git tree listing, exact case). */
  readonly paths: readonly string[];
  /**
   * The lock-listed paths (lock v2 `files`, every pack). `null` for a lock-less tree (§8.4): the
   * lock-listed rules are skipped, and every other rule still applies.
   */
  readonly lockListed: ReadonlySet<string> | null;
}

const FIX_REMOVE = 'remove or move it: profile 1 has a fixed layout (§4.1)';

function isDnsLabel(s: string | undefined): boolean {
  return s !== undefined && DNS_LABEL_RE.test(s);
}

/** The longest path, and the longest path segment, in UTF-8 bytes (git and file systems: 255 per name). */
export const MAX_PATH_BYTES = 1024;
export const MAX_SEGMENT_BYTES = 255;

/**
 * Characters a path may not hold: controls (C0, DEL, C1), format characters (the bidi controls,
 * zero-width characters, the BOM), lone surrogates, private-use code points, line and paragraph
 * separators, default-ignorable (invisible) code points, and every space but U+0020.
 */
const HIDDEN = '[\\p{Cc}\\p{Cf}\\p{Cs}\\p{Co}\\p{Zl}\\p{Zp}\\p{Default_Ignorable_Code_Point}]|(?! )\\p{Zs}';
const HIDDEN_RE = new RegExp(HIDDEN, 'u');
const HIDDEN_ALL_RE = new RegExp(HIDDEN, 'gu');

/** A path for a message: every hidden or bidi character, and the backslash, shown as an escape. */
function showPath(p: string): string {
  return p.replace(/\\/g, '\\\\').replace(HIDDEN_ALL_RE, (c) => `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`);
}

const utf8 = new TextEncoder();
const bytes = (s: string): number => utf8.encode(s).length;

/**
 * Path syntax: relative, `/`-separated, no empty, `.` or `..` segment, no backslash, no control,
 * bidi or other hidden character, NFC, and within the length limits. Returns why, or null.
 */
function badSyntax(p: string): string | null {
  if (p === '') return 'an empty path';
  if (p.startsWith('/')) return 'an absolute path';
  if (p.includes('\\')) return 'a backslash in a path';
  if (HIDDEN_RE.test(p)) return 'a control, bidi or other hidden character in a path';
  if (p.normalize('NFC') !== p) return 'a name that is not in Unicode NFC';
  if (bytes(p) > MAX_PATH_BYTES) return `a path over ${MAX_PATH_BYTES} bytes`;
  const segs = p.split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..')) return 'an empty, . or .. segment';
  if (segs.some((s) => bytes(s) > MAX_SEGMENT_BYTES)) return `a path segment over ${MAX_SEGMENT_BYTES} bytes`;
  return null;
}

/**
 * Checks the tree listing against the profile 1 layout (§4.1). Returns `unexpected-path`,
 * `nested-factory-root`, `case-duplicate`, `unknown-stage-file` and `unsupported-in-profile`
 * diagnostics; an empty list means the layout is accepted.
 */
export function checkLayout(input: LayoutInput): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  const lock = input.lockListed;
  const listed = (p: string): boolean => lock === null || lock.has(p);
  const unexpected = (p: string, why: string): void => {
    out.push(diag('unexpected-path', p, `${p}: ${why}`, FIX_REMOVE));
  };
  /** Skill directories (`skills/<s>`, `workers/<w>/skills/<s>`) → whether they hold SKILL.md. */
  const skillDirs = new Map<string, boolean>();
  const workerDirs = new Map<string, boolean>();
  const automationDirs = new Map<string, boolean>();

  /** Why a path under a skills/ folder is refused, or null. Records each skill directory seen. */
  const skillProblem = (p: string, base: string, rest: readonly string[]): string | null => {
    const [name, ...more] = rest;
    if (name === undefined || more.length === 0)
      return `a file directly in ${base}/; a skill is a directory holding SKILL.md`;
    if (!isDnsLabel(name)) return 'a skill directory name must be a DNS label';
    const dir = `${base}/${name}`;
    if (!skillDirs.has(dir)) skillDirs.set(dir, false);
    if (more.length === 1 && more[0] === 'SKILL.md') {
      skillDirs.set(dir, true);
      return null;
    }
    if (more[more.length - 1] === 'SKILL.md') return 'nested skill directories are refused in profile 1';
    if (more.length === 1)
      return 'a skill directory holds only SKILL.md (and, vendored, lock-listed files in subdirectories)';
    if (!listed(p)) return 'a local skill directory holds only SKILL.md; files beside it must be lock-listed';
    return null;
  };
  const skill = (p: string, base: string, rest: readonly string[]): void => {
    const why = skillProblem(p, base, rest);
    if (why !== null) unexpected(p, why);
  };

  for (const p of input.paths) {
    const syntax = badSyntax(p);
    if (syntax !== null) {
      // Escaped, so a hidden or bidi character shows as \u{…}, not as reordered or invisible text.
      out.push(diag('unexpected-path', p, `${showPath(p)}: not a plain relative path (${syntax})`, FIX_REMOVE));
      continue;
    }
    const segs = p.split('/');
    const [top, second, ...rest] = segs;
    if (segs.length > 1 && segs[segs.length - 1] === 'factory.yaml') {
      out.push(
        diag(
          'nested-factory-root',
          p,
          `${p}: a factory.yaml below the root`,
          'remove it: a tree has one root factory.yaml',
        ),
      );
      continue;
    }
    if (segs.length === 1) {
      if (!(ROOT_FILES as readonly string[]).includes(p))
        unexpected(p, `only ${ROOT_FILES.join(', ')} may sit at the root`);
      continue;
    }
    if ((UNSUPPORTED_DIRS as readonly string[]).includes(top ?? '')) {
      out.push(
        diag('unsupported-in-profile', p, `${p}: ${top}/ is not supported in ASF profile 1`, 'remove it', {
          path: `${top}/`,
        }),
      );
      continue;
    }
    switch (top) {
      case 'workers': {
        if (!isDnsLabel(second)) {
          unexpected(p, 'a worker name must be a DNS label');
          break;
        }
        const dir = `workers/${second}`;
        if (!workerDirs.has(dir)) workerDirs.set(dir, false);
        if (rest.length === 1 && rest[0] === 'worker.md') workerDirs.set(dir, true);
        else if (rest[0] === 'skills') skill(p, `${dir}/skills`, rest.slice(1));
        else unexpected(p, `${dir}/ holds only worker.md and skills/**`);
        break;
      }
      case 'skills':
        skill(p, 'skills', segs.slice(1));
        break;
      case 'automations': {
        if (!(second !== undefined && AUTOMATION_NAME_RE.test(second) && isDnsLabel(second))) {
          unexpected(p, `an automation name must match ${AUTOMATION_NAME_RE}`);
          break;
        }
        const dir = `automations/${second}`;
        if (!automationDirs.has(dir)) automationDirs.set(dir, false);
        if (rest.length === 1 && rest[0] === 'automation.md') automationDirs.set(dir, true);
        else unexpected(p, `${dir}/ holds automation.md and nothing else`);
        break;
      }
      case 'runners':
      case 'webhooks': {
        const m = rest.length === 0 && second !== undefined ? /^(.*)\.yaml$/.exec(second) : null;
        if (!m) unexpected(p, `${top}/ holds only <name>.yaml files (exactly .yaml; .yml is refused)`);
        else if (!isDnsLabel(m[1]))
          unexpected(p, `a ${top === 'runners' ? 'runner' : 'webhook'} name must be a DNS label`);
        break;
      }
      case 'stages': {
        const m = rest.length === 0 && second !== undefined ? /^(.*)\.md$/.exec(second) : null;
        if (!m || !isDnsLabel(m[1])) unexpected(p, 'stages/ holds only <name>.md files');
        else if (!listed(p))
          out.push(
            diag(
              'unknown-stage-file',
              p,
              `${p}: a stage file must be lock-listed (vendored by a pack)`,
              'remove it: stage files come from the pinned packs',
            ),
          );
        break;
      }
      case 'x-asf': {
        const report = segs.length === 4 && second === 'onboarding' && isDnsLabel(segs[2]) && segs[3] === 'report.md';
        if (!report && !listed(p))
          unexpected(p, 'x-asf/ holds only lock-listed files and x-asf/onboarding/<app>/report.md');
        break;
      }
      default:
        unexpected(p, `${top}/ is not part of the profile 1 layout`);
    }
  }

  for (const [dir, ok] of skillDirs) if (!ok) unexpected(`${dir}/`, 'a skill directory must contain SKILL.md');
  for (const [dir, ok] of workerDirs) if (!ok) unexpected(`${dir}/`, 'a worker directory must contain worker.md');
  for (const [dir, ok] of automationDirs)
    if (!ok) unexpected(`${dir}/`, 'an automation directory must contain automation.md');

  out.push(...caseDuplicates(input.paths));
  return out;
}

/** Paths, or directories, whose names differ only in case (§4.1: matching is exact-case). */
function caseDuplicates(paths: readonly string[]): FactoryDiagnostic[] {
  const names = new Set<string>();
  for (const p of paths) {
    const segs = p.split('/');
    for (let k = 1; k <= segs.length; k++) names.add(segs.slice(0, k).join('/'));
  }
  const byFold = new Map<string, string[]>();
  for (const n of names) {
    const key = n.toLowerCase();
    byFold.set(key, [...(byFold.get(key) ?? []), n]);
  }
  const out: FactoryDiagnostic[] = [];
  const collided = new Set<string>();
  // Shallowest first, so a clash of two folders is reported once, not again for each file inside.
  const groups = [...byFold].sort(([a], [b]) => a.split('/').length - b.split('/').length);
  for (const [key, group] of groups) {
    if (group.length < 2) continue;
    const segs = key.split('/');
    const under = segs.some((_, k) => k > 0 && collided.has(segs.slice(0, k).join('/')));
    collided.add(key);
    if (under) continue;
    const sorted = [...group].sort();
    out.push(
      diag(
        'case-duplicate',
        sorted[0] ?? '',
        `${sorted.map(showPath).join(', ')}: names that differ only in case`,
        'rename or remove one: path-derived names must differ by more than case',
      ),
    );
  }
  return out;
}
