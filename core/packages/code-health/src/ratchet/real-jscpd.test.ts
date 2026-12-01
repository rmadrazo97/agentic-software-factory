// inv-44 with the real jscpd. jscpd is not a workspace dependency (the workflow installs it,
// pinned); set ASF_JSCPD_BIN to a jscpd 5.4.3 binary to run these. Skipped otherwise.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type FileSpec, TestRepo } from '../testing/repo.js';
import { runRatchet } from './run.js';
import type { RatchetFailure, RatchetResult } from './types.js';

const JSCPD = process.env.ASF_JSCPD_BIN;

const BODY = (name: string) => `export function ${name}(items: number[]): number {
  let total = 0;
  for (const item of items) {
    if (item > 10) {
      total += item * 2;
    } else if (item > 5) {
      total += item + 3;
    } else {
      total -= item;
    }
  }
  return total;
}
`;

const BASE: Record<string, FileSpec> = {
  '.github/code-health/ratchet.json': JSON.stringify({ version: 1, tools: [{ id: 'jscpd', version: '5.4.3' }] }),
  '.github/code-health/.jscpd.json': JSON.stringify({ minTokens: 20, minLines: 3 }),
  '.gitignore': 'dist/\n',
  'src/a.ts': BODY('a'),
  'src/b.ts': BODY('b'),
};

let repo: TestRepo;
let work: string;

beforeEach(() => {
  repo = new TestRepo();
  work = mkdtempSync(join(tmpdir(), 'ch-work-'));
  repo.commit(BASE, 'base');
});
afterEach(() => {
  repo.cleanup();
  rmSync(work, { recursive: true, force: true });
});

async function pr(files: Record<string, FileSpec>): Promise<RatchetResult> {
  repo.branch('pr');
  repo.commit(files);
  return runRatchet({ repo: repo.dir, base: 'main', head: 'pr', bins: { jscpd: JSCPD }, workDir: work });
}

function has(r: RatchetResult, f: Partial<RatchetFailure>): boolean {
  return r.failures.some((x) => Object.entries(f).every(([k, v]) => x[k as keyof RatchetFailure] === v));
}

describe.skipIf(!JSCPD)('inv-44 with the real jscpd 5.4.3', () => {
  it('equal: green', async () => {
    const r = await pr({ 'README.md': 'docs\n' });
    expect(r.failures).toEqual([]);
    expect(r.rows).toContainEqual(expect.objectContaining({ rule: 'clones/typescript', base: 1, head: 1 }));
  });

  it('a new copy: red', async () => {
    const r = await pr({ 'src/c.ts': BODY('c') });
    expect(has(r, { code: 'rule-up', tool: 'jscpd', rule: 'clones/typescript' })).toBe(true);
  });

  it('a .gitignore entry over a cloned file: red', async () => {
    const r = await pr({ '.gitignore': 'dist/\nsrc/b.ts\n' });
    expect(has(r, { code: 'head-files-hide', tool: 'jscpd', rule: 'clones/typescript' })).toBe(true);
  });

  it('review F3: a copy added under a path the merge base ignores counts', async () => {
    const r = await pr({ 'dist/c.ts': BODY('c') });
    expect(has(r, { code: 'rule-up', tool: 'jscpd', rule: 'clones/typescript' })).toBe(true);
  });

  it('a .jscpd.json in the head is stripped', async () => {
    const r = await pr({ '.jscpd.json': JSON.stringify({ minTokens: 5000 }), 'src/c.ts': BODY('c') });
    expect(has(r, { code: 'rule-up', tool: 'jscpd', rule: 'clones/typescript' })).toBe(true);
  });
});
