// The command line the workflow calls: exit codes and the job summary.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeFakeTools } from '../testing/fakes.js';
import { TestRepo } from '../testing/repo.js';
import { main } from './main.js';

let repo: TestRepo;
let dir: string;

beforeEach(() => {
  repo = new TestRepo();
  dir = mkdtempSync(join(tmpdir(), 'ch-main-'));
  repo.commit({
    '.github/code-health/ratchet.json': JSON.stringify({ version: 1, tools: [{ id: 'biome' }] }),
    '.github/code-health/biome.json': '{}',
    'src/a.ts': 'WARN(noAny)\n',
  });
});
afterEach(() => {
  repo.cleanup();
  rmSync(dir, { recursive: true, force: true });
});

async function call(args: string[], env: NodeJS.ProcessEnv = {}) {
  let out = '';
  let err = '';
  const code = await main(args, { stdout: (s) => (out += s), stderr: (s) => (err += s), env });
  return { code, out, err };
}

describe('compare (main)', () => {
  it('exit 0 on pass, 1 on fail, and appends the summary to $GITHUB_STEP_SUMMARY', async () => {
    const { biome } = writeFakeTools(join(dir, 'tools'));
    repo.branch('pr');
    const head = repo.commit({ 'src/b.ts': 'x\n' });
    const summary = join(dir, 'summary.md');
    const pass = await call(['--repo', repo.dir, '--base', 'main', '--head', head, '--biome', biome], {
      GITHUB_STEP_SUMMARY: summary,
    });
    expect(pass.code).toBe(0);
    expect(pass.out).toContain('## code-health: pass');

    const head2 = repo.commit({ 'src/b.ts': 'WARN(noAny)\n' });
    const fail = await call(['--repo', repo.dir, '--base', 'main', '--head', head2, '--biome', biome], {
      GITHUB_STEP_SUMMARY: summary,
    });
    expect(fail.code).toBe(1);
    expect(fail.out).toContain('| biome | `lint/fake/noAny` | 1 | 2 | higher: fails |');
    const written = readFileSync(summary, 'utf8');
    expect(written).toContain('## code-health: pass');
    expect(written).toContain('## code-health: fail');
  });

  it('a configured tool with no binary fails (exit 1), it does not pass', async () => {
    repo.branch('pr');
    const head = repo.commit({ 'src/b.ts': 'x\n' });
    const r = await call(['--repo', repo.dir, '--base', 'main', '--head', head]);
    expect(r.code).toBe(1);
    expect(r.out).toContain('tool-missing');
  });

  it.each([
    [['--head', 'x']],
    [['--base', 'x']],
    [['--base', 'x', '--head', 'y', '--exempt', 'src']],
    [['--base', 'x', '--head', 'y', 'extra']],
    [['--base', 'x', '--head', 'y', '--timeout-minutes', '0']],
  ])('bad arguments exit 2: %j', async (args) => {
    expect((await call(args)).code).toBe(2);
  });
});
