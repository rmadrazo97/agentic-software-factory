// The ratchet and the report together: what CI's `code-health` says flows into "would
// auto-merge" only as a status, and a dependency manifest blocks however green the gate is.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VERIFY_STATUS_CONTEXT } from '@asf/api';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { autoMergeReport } from './automerge.js';
import { CODE_HEALTH_STATUS, DIFF_COVERAGE_STATUS } from './proposed-contract.js';
import { runRatchet } from './ratchet/run.js';
import { type FakeTools, writeFakeTools } from './testing/fakes.js';
import { type FileSpec, TestRepo } from './testing/repo.js';

let tools: FakeTools;
let dir: string;
let repo: TestRepo;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'ch-interplay-'));
  tools = writeFakeTools(join(dir, 'tools'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  repo?.cleanup();
  repo = new TestRepo();
  repo.commit({
    '.github/code-health/ratchet.json': JSON.stringify({
      version: 1,
      tools: [{ id: 'biome' }, { id: 'biome-suppressions' }],
    }),
    '.github/code-health/biome.json': '{}',
    'package.json': '{"name":"app"}\n',
    'src/a.ts': 'WARN(noAny)\n',
    'docs/guide.md': '# guide\n',
  });
});

/** Runs the gate on a change and evaluates the report the service would record for it. */
async function evaluate(files: Record<string, FileSpec>, paths: string[]) {
  repo.branch('pr');
  repo.commit(files);
  const changed = repo.git('diff', '--name-only', 'main...pr').split('\n').filter(Boolean);
  const gate = await runRatchet({ repo: repo.dir, base: 'main', head: 'pr', bins: tools, workDir: dir });
  const checks = [
    { name: CODE_HEALTH_STATUS, status: gate.verdict === 'green' ? 'success' : 'failure' },
    { name: DIFF_COVERAGE_STATUS, status: 'success' },
    { name: VERIFY_STATUS_CONTEXT, status: 'success' },
  ];
  const report = autoMergeReport({
    app: 'web',
    pr: { files: changed, additions: 1, deletions: 1 },
    checks,
    config: { policy: { autoMerge: { apps: ['web'], paths, maxLines: 100, require: [CODE_HEALTH_STATUS] } } },
    diffTruncated: false,
    // The tier is the service's (v0.1's function); taken as approve-merge here to isolate the report.
    tier: { tier: 'approve-merge', reasons: [] },
    origin: 'person',
    isRun: true,
  });
  return { gate, report };
}

describe('code-health and would-auto-merge', () => {
  it('a docs change: the gate is green and it would auto-merge', async () => {
    const { gate, report } = await evaluate({ 'docs/guide.md': '# guide\n\nmore\n' }, ['docs/**']);
    expect(gate.verdict).toBe('green');
    expect(report).toEqual({ would: true, blockers: [] });
  });

  it('a dependency added in package.json: the gate is green (it moves no count), the report still blocks', async () => {
    const { gate, report } = await evaluate(
      { 'package.json': '{"name":"app","dependencies":{"left-pad":"1.3.0"}}\n' },
      ['**'],
    );
    expect(gate.verdict).toBe('green');
    expect(report).toEqual({ would: false, blockers: ['dependency-manifest'] });
  });

  it('a package.json edit that hides findings: the gate is red too', async () => {
    const { gate, report } = await evaluate({ 'package.json': '{"name":"app","fakeIgnore":["src/a.ts"]}\n' }, ['**']);
    expect(gate.failures.map((f) => f.code)).toContain('head-files-hide');
    expect(report.blockers).toEqual(['required-status-not-green', 'dependency-manifest']);
  });

  it('a new warning: red gate, required-status-not-green', async () => {
    const { gate, report } = await evaluate({ 'src/b.ts': 'WARN(noAny)\n' }, ['**']);
    expect(gate.verdict).toBe('red');
    expect(report.blockers).toEqual(['required-status-not-green']);
  });
});
