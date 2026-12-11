// The vendored upstream files (plan-ofs §2.1): the 9 schemas, SPEC.md and LICENSE, verbatim, listed with
// their SHA-256 in `CHECKSUMS` (the `sha256sum` format: `<hex>  <path>`). Moving the pin re-vendors the
// files and rewrites CHECKSUMS in one PR.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { OFS_SCHEMA_FILES } from './schema.js';

/** Every file the vendor folder must hold, besides CHECKSUMS. */
export const VENDORED_FILES: readonly string[] = [
  'LICENSE',
  'SPEC.md',
  ...OFS_SCHEMA_FILES.map((f) => `schemas/${f}`),
].sort();

export interface ChecksumReport {
  /** Files CHECKSUMS lists whose bytes hash differently, or that are missing. */
  readonly changed: readonly string[];
  /** Expected files CHECKSUMS does not list. */
  readonly unlisted: readonly string[];
  /** Files in the folder that CHECKSUMS does not list (CHECKSUMS itself excepted). */
  readonly extra: readonly string[];
  /** CHECKSUMS lines that are not `<64 hex>  <path>`. */
  readonly malformed: readonly string[];
  /** True when the folder has no CHECKSUMS file at all; nothing can then be verified. */
  readonly missingChecksums: boolean;
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function walk(root: string, rel: string, out: string[]): void {
  for (const e of readdirSync(rel ? `${root}/${rel}` : root, { withFileTypes: true })) {
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(root, p, out);
    else out.push(p);
  }
}

/** Recomputes the SHA-256 of every vendored file and compares it with CHECKSUMS. */
export function verifyChecksums(dir: URL): ChecksumReport {
  const root = fileURLToPath(dir).replace(/\/$/, '');
  const listed = new Map<string, string>();
  const malformed: string[] = [];
  const missingChecksums = !existsSync(`${root}/CHECKSUMS`);
  const sums = missingChecksums ? '' : readFileSync(`${root}/CHECKSUMS`, 'utf8');
  for (const line of sums.split('\n')) {
    if (line.trim() === '') continue;
    const m = /^([0-9a-f]{64}) {2}(\S.*)$/.exec(line);
    if (!m?.[1] || !m[2]) malformed.push(line);
    else listed.set(m[2], m[1]);
  }
  const changed = [...listed]
    .filter(([path, hex]) => !existsSync(`${root}/${path}`) || sha256(readFileSync(`${root}/${path}`)) !== hex)
    .map(([path]) => path);
  const present: string[] = [];
  if (existsSync(root)) walk(root, '', present);
  return {
    changed,
    unlisted: VENDORED_FILES.filter((f) => !listed.has(f)),
    extra: present.filter((p) => p !== 'CHECKSUMS' && !listed.has(p)),
    malformed,
    missingChecksums,
  };
}
