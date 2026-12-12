// The service's own secret scan of an onboarding run (plan-v0.3 §3.4 step 4, invariant 26;
// review v0.3-security M1). The pack's `secret-scan` script runs in the sandbox and its count
// reaches the service only as the agent's `secretFindings`, which a fooled agent can misreport.
// So before any pull request opens, the service runs the same fixed rules itself over the raw
// blobs of the commit the run started from. Nothing in the repo steers it: git attributes, text
// conversions and filters are never applied (blobs are read with `cat-file --batch`), every blob is
// read as text whatever bytes it holds, and a blob holding NUL bytes (UTF-16 text, or text behind
// one NUL) is scanned again with the NUL bytes dropped. Findings are rule, path and count only;
// a matched value is never kept, logged or returned.
// Issue 24: the owner's declared fixtures for the repo (`Policy.onboarding.secretScan`, read by the
// caller from the applied config, never from the agent) split the findings: those in a fixture path
// are counted per rule as `fixtures` and do not block; the rest, and any that always block
// (`alwaysBlocks`: private keys, live payment keys, files secret by name, `.env*`, a `secrets` folder,
// `*.pem`, `*.key`), stay `findings`.
import { createHash } from 'node:crypto';
import {
  type EffectiveConfig,
  fixturePathHits,
  type Repo,
  type ScanFindingLike,
  type SecretScanFixtures,
  secretFixturesFor,
  splitFindings,
} from '@asf/api';
import { BlobReader, lsTree, MODE_GITLINK } from '../publish/git-objects.js';

/**
 * Rule and extended regular expression, matched per line. The same lines as the `RULES` block of
 * `packs/core/skills/onboard/scripts/secret-scan` (a test keeps the two equal).
 */
export const SECRET_RULES: readonly (readonly [rule: string, pattern: string])[] = [
  ['private-key', '-----BEGIN ([A-Z0-9]+ )*PRIVATE KEY( BLOCK)?-----'],
  ['cloud-access-key', '(AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}'],
  ['forge-token', '(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,}|glpat-[A-Za-z0-9_-]{20,})'],
  ['chat-token', '(xox[abposr]-[A-Za-z0-9-]{10,}|xapp-[0-9]+-[A-Za-z0-9-]{10,})'],
  ['model-api-key', '(sk-ant-[A-Za-z0-9_-]{20,}|sk-proj-[A-Za-z0-9_-]{20,})'],
  ['cloud-api-key', 'AIza[0-9A-Za-z_-]{35}'],
  ['payment-live-key', '(sk|rk)_live_[0-9A-Za-z]{20,}'],
  ['package-token', 'npm_[A-Za-z0-9]{36}'],
];

const COMPILED = SECRET_RULES.map(([rule, pattern]) => ({ rule, re: new RegExp(pattern) }));

const ENV_EXAMPLES = new Set([
  '.env.example',
  '.env.sample',
  '.env.template',
  '.env.dist',
  '.env.defaults',
  '.env.test.example',
]);
const KEY_FILES = new Set(['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519']);
const KEY_STORE = /\.(p12|pfx|jks|keystore)$/;

export interface SecretFinding {
  rule: string;
  path: string;
  count: number;
}

/** Files that are secrets by name, as the script names them. */
export function nameFinding(path: string): string | null {
  const base = path.slice(path.lastIndexOf('/') + 1);
  if (ENV_EXAMPLES.has(base)) return null;
  if (base === '.env' || base.startsWith('.env.')) return 'env-file';
  if (KEY_FILES.has(base)) return 'private-key-file';
  if (KEY_STORE.test(base)) return 'key-store';
  return null;
}

/** Lines of `text` each rule matches. */
function countLines(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of text.split('\n')) {
    for (const { rule, re } of COMPILED) if (re.test(line)) out.set(rule, (out.get(rule) ?? 0) + 1);
  }
  return out;
}

/** The content rules' line counts in one blob's bytes (no name rule: that depends on the path). */
export function scanBytes(content: Buffer): { rule: string; count: number }[] {
  const counts = countLines(content.toString('latin1'));
  if (content.includes(0)) {
    const stripped = countLines(Buffer.from(content.filter((b) => b !== 0)).toString('latin1'));
    for (const [rule, n] of stripped) if (n > (counts.get(rule) ?? 0)) counts.set(rule, n);
  }
  const out: { rule: string; count: number }[] = [];
  for (const { rule } of COMPILED) {
    const n = counts.get(rule) ?? 0;
    if (n > 0) out.push({ rule, count: n });
  }
  return out;
}

/**
 * Findings in one file's bytes (and by its name). Bytes are read one to one as characters
 * (`latin1`), so no encoding or binary check can skip a file; with NUL bytes present, the text
 * without them is scanned as well and the higher count per rule wins.
 */
export function scanContent(path: string, content: Buffer): SecretFinding[] {
  const out: SecretFinding[] = scanBytes(content).map((f) => ({ ...f, path }));
  const named = nameFinding(path);
  if (named) out.push({ rule: named, path, count: 1 });
  return out;
}

const FINDERS = SECRET_RULES.map(([rule, pattern]) => ({ rule, all: new RegExp(pattern, 'g') }));
const KEY_EDGE = /-----(BEGIN|END) (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g;

/** Every private key in `text`, from its header to its end line; without one, to the next header or the end. */
function keysIn(text: string): string[] {
  const edges = [...text.matchAll(KEY_EDGE)];
  const out: string[] = [];
  for (const [i, e] of edges.entries()) {
    if (e[1] !== 'BEGIN') continue;
    const next = edges[i + 1];
    const end = next ? next.index + (next[1] === 'END' ? next[0].length : 0) : text.length;
    // White space is dropped, so a key that is only indented or re-wrapped is still the same one.
    out.push(text.slice(e.index, end).replace(/\s+/g, ''));
  }
  return out;
}

/** Secrets by rule, each as the hash of its own text (a key: the whole of it, not only its header). */
export type KnownSecrets = Map<string, Set<string>>;

/** Adds the secrets in `content` to `into` (NUL bytes hide nothing, as in `scanBytes`). */
export function collectSecrets(content: Buffer, into: KnownSecrets = new Map()): KnownSecrets {
  const texts = [content.toString('latin1')];
  if (content.includes(0)) texts.push(Buffer.from(content.filter((b) => b !== 0)).toString('latin1'));
  for (const text of texts) {
    for (const { rule, all } of FINDERS) {
      const found = rule === 'private-key' ? keysIn(text) : [...text.matchAll(all)].map((m) => m[0]);
      if (found.length === 0) continue;
      const seen = into.get(rule) ?? new Set<string>();
      for (const f of found) seen.add(createHash('sha256').update(f).digest('hex'));
      into.set(rule, seen);
    }
  }
  return into;
}

/**
 * The secrets a change adds to one file: those in `after` that `known` does not hold, and the file's
 * name when it is new there. `known` is every secret in the old versions of the files the change
 * touches: they are in the repo's history already, so moving or editing around one does not block,
 * and swapping one does. Rule and path only, never the text.
 */
export function addedSecrets(path: string, known: KnownSecrets, isNew: boolean, after: Buffer): SecretFinding[] {
  const out: SecretFinding[] = [];
  for (const [rule, ids] of collectSecrets(after)) {
    const count = [...ids].filter((id) => !known.get(rule)?.has(id)).length;
    if (count > 0) out.push({ rule, path, count });
  }
  const named = isNew ? nameFinding(path) : null;
  if (named) out.push({ rule: named, path, count: 1 });
  return out;
}

export type CommitScan =
  | {
      ok: true;
      /** The findings that block: outside the declared fixtures, or always blocking. */
      findings: SecretFinding[];
      /** Issue 24: findings in declared fixture paths, summed per rule (counts only). */
      fixtures: ScanFindingLike[];
      blobs: number;
    }
  | { ok: false };

/**
 * Every blob of `commit`'s tree in `gitDir` (submodules are not this repo's content). Fails
 * closed (`ok: false`) when the tree or any blob cannot be read, or when a path is not UTF-8:
 * nothing is then known to be clean. `fixtures`: the repo's declared fixture globs (none: every
 * finding blocks).
 */
export async function scanCommit(
  gitDir: string,
  commit: string,
  fixtures: readonly string[] = [],
): Promise<CommitScan> {
  let entries: Awaited<ReturnType<typeof lsTree>>;
  try {
    entries = await lsTree(gitDir, commit);
  } catch {
    return { ok: false };
  }
  const reader = new BlobReader(gitDir);
  const findings: SecretFinding[] = [];
  let blobs = 0;
  try {
    for (const e of entries) {
      if (e.mode === MODE_GITLINK) continue;
      if (e.path === null) return { ok: false };
      findings.push(...scanContent(e.path, await reader.read(e.id)));
      blobs += 1;
    }
  } catch {
    return { ok: false };
  } finally {
    reader.close();
  }
  const split = splitFindings(findings, fixtures);
  return { ok: true, findings: split.blocking, fixtures: fixturePathHits(split.fixtures), blobs };
}

/**
 * Issue 24: the fixtures the applied config declares for `repo` (`Policy.onboarding.secretScan`,
 * the control repo's always-human path), or null. Every scan of an onboarding reads them here.
 */
export function repoFixtures(config: Pick<EffectiveConfig, 'policy'>, repo: Repo): SecretScanFixtures | null {
  return secretFixturesFor(config.policy.onboarding?.secretScan, repo);
}
