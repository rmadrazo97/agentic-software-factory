// V6-6's acceptance for `vm/asf-seat-runner`, from the package's own test run: shellcheck, and
// the script's own tests (`vm/asf-seat-runner.test.sh`). Its root cases (the run user, the home
// reset, the pinned binary's ownership, the kill by user) run only with ASF_ROOT_TESTS=1 as root,
// as in CI's `checks` job; otherwise they are reported as skipped, never as passed.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const VM = join(import.meta.dirname, '..', 'vm');
const SCRIPTS = [join(VM, 'asf-seat-runner'), join(VM, 'asf-seat-runner.test.sh')];
const shellcheck = spawnSync('/bin/sh', ['-c', 'command -v shellcheck'], { encoding: 'utf8' }).stdout.trim();
const rootCases = process.env.ASF_ROOT_TESTS === '1' && process.getuid?.() === 0;

describe('vm/asf-seat-runner', () => {
  it.skipIf(shellcheck === '')('shellcheck passes (style level, as scripts/lint-sh.sh)', () => {
    const r = spawnSync(shellcheck, ['--severity=style', '--external-sources', ...SCRIPTS], { encoding: 'utf8' });
    expect(r.stdout + r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it(`its own tests pass (${rootCases ? 'with' : 'without'} the root cases)`, { timeout: 280_000 }, () => {
    const env: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: 'C' };
    if (rootCases) env.ASF_ROOT_TESTS = '1';
    const r = spawnSync('/bin/bash', [join(VM, 'asf-seat-runner.test.sh')], {
      encoding: 'utf8',
      env,
      timeout: 270_000,
    });
    const failures = r.stdout.split('\n').filter((l) => l.startsWith('FAIL '));
    expect(failures).toEqual([]);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/\n[1-9]\d* passed, 0 failed\n$/);
    if (!rootCases) expect(r.stdout).toContain('skip root cases');
  });

  if (!rootCases) it.skip('root cases (run with ASF_ROOT_TESTS=1 as root, as in the CI `checks` job)', () => {});
});
