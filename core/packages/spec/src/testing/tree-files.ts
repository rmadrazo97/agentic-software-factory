// Test helper: reads a directory into the file map `validateFactory` takes (repo-relative keys).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SPEC_DIR = fileURLToPath(new URL('../..', import.meta.url));
// The legacy examples, frozen here when docs/factory-as-code/examples became OFS trees (plan-ofs WP8c).
export const EXAMPLES_DIR = join(SPEC_DIR, 'src', 'testing', 'fixtures', 'examples-legacy');
export const V01_FIXTURE_DIR = join(SPEC_DIR, 'src', 'testing', 'fixtures', 'v0.1');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

export function readDirFiles(dir: string): Map<string, Buffer | null> {
  return new Map(walk(dir).map((p) => [relative(dir, p).split(sep).join('/'), readFileSync(p)]));
}

/** A file map from inline text; null marks an absent file. */
export function filesOf(entries: Record<string, string | null>): Map<string, Buffer | null> {
  return new Map(Object.entries(entries).map(([k, v]) => [k, v === null ? null : Buffer.from(v, 'utf8')]));
}
