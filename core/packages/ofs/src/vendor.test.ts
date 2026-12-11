// The CHECKSUMS check: it recomputes the SHA-256 of every vendored file and reports any difference.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { VENDOR_DIR } from './schema.js';
import { sha256, VENDORED_FILES, verifyChecksums } from './vendor.js';

let dir = '';
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function vendor(): URL {
  dir = mkdtempSync(join(tmpdir(), 'ofs-vendor-'));
  mkdirSync(join(dir, 'schemas'));
  const lines: string[] = [];
  for (const f of VENDORED_FILES) {
    const bytes = Buffer.from(`contents of ${f}\n`);
    writeFileSync(join(dir, f), bytes);
    lines.push(`${sha256(bytes)}  ${f}`);
  }
  writeFileSync(join(dir, 'CHECKSUMS'), `${lines.join('\n')}\n`);
  return pathToFileURL(`${dir}/`);
}

describe('verifyChecksums', () => {
  it('lists the 9 schemas, SPEC.md and LICENSE', () => {
    expect(VENDORED_FILES).toHaveLength(11);
    expect(VENDORED_FILES).toContain('SPEC.md');
    expect(VENDORED_FILES).toContain('LICENSE');
    expect(VENDORED_FILES).toContain('schemas/common.schema.json');
  });

  it('passes when every file hashes as listed', () => {
    expect(verifyChecksums(vendor())).toEqual({
      changed: [],
      unlisted: [],
      extra: [],
      malformed: [],
      missingChecksums: false,
    });
  });

  it('reports a file whose bytes changed (one byte, even whitespace)', () => {
    const url = vendor();
    writeFileSync(join(dir, 'schemas/factory.schema.json'), 'contents of schemas/factory.schema.json \n');
    expect(verifyChecksums(url).changed).toEqual(['schemas/factory.schema.json']);
  });

  it('reports a missing file, an unlisted file and an extra file', () => {
    const url = vendor();
    rmSync(join(dir, 'SPEC.md'));
    writeFileSync(join(dir, 'NOTES.md'), 'extra\n');
    writeFileSync(
      join(dir, 'CHECKSUMS'),
      VENDORED_FILES.filter((f) => f !== 'LICENSE')
        .map((f) => `${'0'.repeat(64)}  ${f}`)
        .join('\n'),
    );
    const r = verifyChecksums(url);
    expect(r.changed).toEqual(VENDORED_FILES.filter((f) => f !== 'LICENSE'));
    expect(r.unlisted).toEqual(['LICENSE']);
    expect([...r.extra].sort()).toEqual(['LICENSE', 'NOTES.md']);
  });

  it('reports a missing CHECKSUMS file explicitly', () => {
    const url = vendor();
    rmSync(join(dir, 'CHECKSUMS'));
    const r = verifyChecksums(url);
    expect(r.missingChecksums).toBe(true);
    expect(r.changed).toEqual([]);
    expect(r.unlisted).toEqual(VENDORED_FILES);
  });
});

describe('the real vendor folder (vendor/ofs-a2e08ab/)', () => {
  it('holds every upstream file, and each one hashes as CHECKSUMS lists', () => {
    expect(verifyChecksums(VENDOR_DIR)).toEqual({
      changed: [],
      unlisted: [],
      extra: [],
      malformed: [],
      missingChecksums: false,
    });
  });
});
