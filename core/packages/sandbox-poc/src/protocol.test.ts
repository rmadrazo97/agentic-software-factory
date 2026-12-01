import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SANDBOX_CREATE_RULES } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { sshChannel } from './channel.js';
import {
  encodeExecHeader,
  execSeconds,
  handleOf,
  isRunnerId,
  isRunnerRelPath,
  parseList,
  parseRefusals,
  parseStatus,
  runnerReason,
  seamExitCode,
} from './protocol.js';

describe('ids and paths', () => {
  it('accepts UUIDs and refuses anything the runner would', () => {
    expect(isRunnerId('0b9e4f0c-2c1a-4a63-9d55-0d9a5c3c3c11')).toBe(true);
    for (const bad of ['', '-x', 'a b', 'a/b', 'a.b', '..', 'a;b', 'x'.repeat(129)])
      expect(isRunnerId(bad), bad).toBe(false);
  });
  it('relative paths are plain segments', () => {
    expect(isRunnerRelPath('worktree')).toBe(true);
    expect(isRunnerRelPath('harness/sub.d')).toBe(true);
    for (const bad of ['', '/abs', '../x', 'a/../b', 'a//b', 'a/', './a', 'a b', 'a\\b']) {
      expect(isRunnerRelPath(bad), bad).toBe(false);
    }
  });
  it('handles are derived from run and step, so list can rebuild them', () => {
    const a = handleOf('r1', 's1');
    expect(a).toEqual(handleOf('r1', 's1'));
    expect(a.id).toMatch(/^[a-f0-9]{32}$/);
    expect(handleOf('a-', 'b').id).not.toBe(handleOf('a', '-b').id);
  });
});

describe('exec header', () => {
  it('is NUL-terminated fields in a fixed order', () => {
    const h = encodeExecHeader({
      argv: ['/bin/sh', '-c', 'echo a b'],
      env: { PATH: '/bin', X: 'a=b c' },
      cwdRel: 'worktree',
    });
    expect(h.toString('utf8').split('\0')).toEqual([
      'ASF-EXEC-1',
      'worktree',
      '3',
      '/bin/sh',
      '-c',
      'echo a b',
      '2',
      'PATH=/bin',
      'X=a=b c',
      '',
    ]);
  });
  it('refuses what the runner would refuse', () => {
    const ok = { argv: ['/bin/true'], env: {}, cwdRel: 'worktree' };
    expect(() => encodeExecHeader({ ...ok, argv: [] })).toThrow();
    expect(() => encodeExecHeader({ ...ok, argv: ['true'] })).toThrow(/absolute/);
    expect(() => encodeExecHeader({ ...ok, argv: ['/a=b'] })).toThrow(/absolute/);
    expect(() => encodeExecHeader({ ...ok, argv: ['/bin/x', 'a\0b'] })).toThrow(/NUL/);
    expect(() => encodeExecHeader({ ...ok, env: { 'BAD NAME': 'x' } })).toThrow(/name/);
    expect(() => encodeExecHeader({ ...ok, env: { X: 'a\0' } })).toThrow(/NUL/);
    expect(() => encodeExecHeader({ ...ok, cwdRel: '../x' })).toThrow(/cwdRel/);
    expect(() => encodeExecHeader({ ...ok, argv: Array.from({ length: 257 }, () => '/x') })).toThrow();
  });
  it('rounds the timeout up to whole seconds', () => {
    expect(execSeconds(1)).toBe(1);
    expect(execSeconds(1500)).toBe(2);
    expect(execSeconds(60_000)).toBe(60);
    expect(() => execSeconds(0)).toThrow();
    expect(() => execSeconds(Number.NaN)).toThrow();
    expect(() => execSeconds(1e12)).toThrow();
  });
});

describe('status line', () => {
  it('parses the last line only', () => {
    expect(parseStatus(Buffer.from('child err\n\nASF-RUNNER-STATUS 0 0\n'))).toEqual({
      code: 0,
      timedOut: false,
      bytes: 23,
    });
    expect(parseStatus(Buffer.from('\nASF-RUNNER-STATUS 124 1\n'))).toMatchObject({ code: 124, timedOut: true });
  });
  it('ignores a forged line that is not last, and malformed lines', () => {
    expect(parseStatus(Buffer.from('\nASF-RUNNER-STATUS 0 0\nmore'))).toBeNull();
    expect(parseStatus(Buffer.from('ASF-RUNNER-STATUS 0 0\n'))).toBeNull();
    expect(parseStatus(Buffer.from('\nASF-RUNNER-STATUS 300 0\n'))).toBeNull();
    expect(parseStatus(Buffer.from('\nASF-RUNNER-STATUS 0 2\n'))).toBeNull();
  });
  it('maps signals and timeouts to a null exit code', () => {
    expect(seamExitCode({ code: 3, timedOut: false, bytes: 0 })).toBe(3);
    expect(seamExitCode({ code: 124, timedOut: true, bytes: 0 })).toBeNull();
    expect(seamExitCode({ code: 137, timedOut: false, bytes: 0 })).toBeNull();
  });
});

describe('runner output', () => {
  it('parses refusals with fixed messages, failing closed on nothing parsable', () => {
    const r = parseRefusals('refused leftover-process\nrefused host-reachable\nrefused host-mount\n');
    expect(r.map((x) => x.rule)).toEqual([
      SANDBOX_CREATE_RULES.leftoverProcess,
      SANDBOX_CREATE_RULES.hostReachable,
      SANDBOX_CREATE_RULES.hostMount,
    ]);
    expect(parseRefusals('')).toEqual([{ rule: 'runner-refused', message: 'refused by the runner' }]);
    expect(parseRefusals('refused new-rule\n')[0]).toEqual({ rule: 'new-rule', message: 'refused by the runner' });
  });
  it('parses list lines and drops anything else', () => {
    expect(parseList('r1 s1\nr1 s2\n\nbad line here\n../x y\n').map((h) => [h.runId, h.stepId])).toEqual([
      ['r1', 's1'],
      ['r1', 's2'],
    ]);
  });
  it('takes the runner reason only in its fixed form', () => {
    expect(runnerReason('tar: noise\nasf-runner: no such step\n')).toBe('no such step');
    expect(runnerReason('asf-runner: $(evil)\n')).toBeNull();
  });
});

describe('sshChannel', () => {
  it('builds a batch-mode argv, clearing forwards except the MCP port on exec', () => {
    const ch = sshChannel({ target: 'asf-ctl@vm', identityFile: '/k', configFile: '/c', mcpPort: 7462 });
    expect(ch.prefix).toEqual([
      'ssh',
      '-T',
      '-F',
      '/c',
      '-i',
      '/k',
      '-o',
      'IdentitiesOnly=yes',
      '-o',
      'BatchMode=yes',
      '-o',
      'ForwardAgent=no',
      '-o',
      'ForwardX11=no',
      '-o',
      'PermitLocalCommand=no',
      '-o',
      'ControlMaster=no',
      '-o',
      'ControlPath=none',
      '-o',
      'ControlPersist=no',
      '-o',
      'ProxyCommand=none',
      '-o',
      'ProxyJump=none',
      '-o',
      'Tunnel=no',
      '-o',
      'StrictHostKeyChecking=yes',
      '-o',
      'UpdateHostKeys=no',
      '-o',
      'ConnectTimeout=15',
      '-o',
      'ServerAliveInterval=15',
      '-o',
      'ServerAliveCountMax=4',
      '-o',
      'ClearAllForwardings=yes',
      '--',
      'asf-ctl@vm',
    ]);
    expect(ch.execPrefix?.slice(-5)).toEqual([
      'ExitOnForwardFailure=yes',
      '-R',
      '127.0.0.1:7462:127.0.0.1:7462',
      '--',
      'asf-ctl@vm',
    ]);
    expect(ch.execPrefix).not.toContain('ClearAllForwardings=yes');
    expect(sshChannel({ target: 'a@b' }).execPrefix).toBeUndefined();
  });
  it.skipIf(spawnSync('ssh', ['-V']).error !== undefined)(
    "a Host * block in the owner's ssh config cannot add sharing, a proxy or lax host keys (isolation review, finding 8)",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'asf-sshcfg-'));
      try {
        const cfg = join(dir, 'config');
        await writeFile(
          cfg,
          'Host *\n  ControlMaster auto\n  ControlPath /tmp/asf-mux-%r\n  ControlPersist yes\n  ProxyCommand nc %h %p\n  StrictHostKeyChecking no\n',
        );
        const ch = sshChannel({ target: 'asf-ctl@vm', configFile: cfg, mcpPort: 7462 });
        for (const argv of [ch.prefix, ch.execPrefix ?? []]) {
          const out = spawnSync(argv[0] as string, ['-G', ...argv.slice(1)], { encoding: 'utf8' });
          expect(out.status).toBe(0);
          const conf = out.stdout.toLowerCase();
          expect(conf).toContain('controlmaster false');
          expect(conf).toContain('stricthostkeychecking true');
          expect(conf).not.toMatch(/^controlpath /m);
          expect(conf).not.toMatch(/^proxycommand /m);
        }
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );
  it('refuses a target or port that could read as an option', () => {
    expect(() => sshChannel({ target: '-oProxyCommand=x' })).toThrow();
    expect(() => sshChannel({ target: 'a@b', mcpPort: 0 })).toThrow();
    expect(() => sshChannel({ target: 'a@b', port: 70000 })).toThrow();
  });
});
