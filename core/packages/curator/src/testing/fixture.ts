// Test helper: loads a fixture tree (`fixtures/<name>/tree/**` plus `fixture.json`) as the
// snapshot, counts and clock a curator run would get from the service.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ContextCountEvent, ContextCountsByPath } from '@asf/api';
import { aggregateCounts } from '../counts.js';
import type { ContextFile } from '../doc.js';
import type { RepoSnapshot } from '../scan.js';

const FIXTURES = fileURLToPath(new URL('../../fixtures/', import.meta.url));

interface FixtureMeta {
  repo: string;
  commit: string;
  now: string;
  appRoots: string[];
  mergedAt: Record<string, string>;
  events: ContextCountEvent[];
  commitsBehind: Record<string, number>;
}

export interface Fixture {
  snapshot: RepoSnapshot;
  counts: ContextCountsByPath;
  events: ContextCountEvent[];
  now: string;
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

export function loadFixture(name: string): Fixture {
  const base = join(FIXTURES, name);
  const meta = JSON.parse(readFileSync(join(base, 'fixture.json'), 'utf8')) as FixtureMeta;
  const treeDir = join(base, 'tree');
  const trackedPaths = walk(treeDir)
    .map((p) => relative(treeDir, p).split(sep).join('/'))
    .sort();
  const files: ContextFile[] = trackedPaths
    .filter((p) => p.endsWith('.md'))
    .map((path) => {
      const mergedAt = meta.mergedAt[path];
      return {
        path,
        content: readFileSync(join(treeDir, path), 'utf8'),
        ...(mergedAt === undefined ? {} : { mergedAt }),
      };
    });
  return {
    snapshot: { repo: meta.repo, commit: meta.commit, appRoots: meta.appRoots, trackedPaths, files },
    counts: aggregateCounts(meta.events, meta.commitsBehind),
    events: meta.events,
    now: meta.now,
  };
}

/** The snapshot with one file's content replaced (or added). */
export function withFile(snapshot: RepoSnapshot, file: ContextFile): RepoSnapshot {
  const files = snapshot.files.filter((f) => f.path !== file.path);
  const trackedPaths = snapshot.trackedPaths.includes(file.path)
    ? snapshot.trackedPaths
    : [...snapshot.trackedPaths, file.path].sort();
  return { ...snapshot, trackedPaths, files: [...files, file] };
}
