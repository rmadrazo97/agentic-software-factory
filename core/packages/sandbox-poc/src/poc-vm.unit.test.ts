// The adapter against scripted channels: how runner exits and output map to the seam.
import { SANDBOX_CREATE_RULES, SandboxError, SandboxRefused, tarFromFiles } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { utf8Capped } from './call.js';
import type { RunnerChannel } from './channel.js';
import { PocVmSandbox } from './poc-vm.js';
import { parseStats } from './protocol.js';

/** A channel whose "runner" is a shell script; the verb and its arguments land in $1.. */
const script = (body: string): RunnerChannel => ({ prefix: ['/bin/sh', '-c', body, 'runner'] });
const sb = (body: string, o: { callTimeoutMs?: number; execGraceMs?: number } = {}) =>
  new PocVmSandbox({ channel: script(body), ...o });
const h = { id: 'x', runId: 'r1', stepId: 's1' };
const req = { argv: ['/bin/true'], env: {}, cwdRel: 'worktree', timeoutMs: 1000 };

async function codeOf(p: Promise<unknown>): Promise<string> {
  const e = await p.catch((err: unknown) => err);
  expect(e).toBeInstanceOf(SandboxError);
  return (e as SandboxError).code;
}

describe('PocVmSandbox error mapping', () => {
  it('appends the verb and arguments to the channel', async () => {
    const s = sb('printf "%s|" "$@"; exit 0');
    const list = await s.list();
    expect(list).toEqual([]);
    const echo = sb('[ "$1 $2 $3" = "create r1 s1" ] || exit 9');
    await expect(echo.create('r1', 's1', {})).resolves.toMatchObject({ runId: 'r1', stepId: 's1' });
  });

  it('create: exit 3 is a SandboxRefused with every rule', async () => {
    const err = await sb('printf "refused leftover-process\\nrefused host-mount\\n"; exit 3')
      .create('r1', 's1', {})
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SandboxRefused);
    expect((err as SandboxRefused).refusals.map((r) => r.rule)).toEqual([
      SANDBOX_CREATE_RULES.leftoverProcess,
      SANDBOX_CREATE_RULES.hostMount,
    ]);
  });

  it('create refuses bad ids and a proxy before calling anything', async () => {
    const s = sb('exit 0');
    expect(await codeOf(s.create('-x', 's1', {}))).toBe('internal');
    expect(await codeOf(s.create('r1', 's1', { proxy: { url: 'http://p', caPem: '' } }))).toBe('internal');
  });

  it('maps runner exits to seam errors', async () => {
    expect(await codeOf(sb('echo "asf-runner: no such step" >&2; exit 4').exec(h, req))).toBe('unknown-handle');
    expect(await codeOf(sb('exit 5').exec(h, req))).toBe('refused-binary');
    expect(await codeOf(sb('exit 6').destroy(h))).toBe('internal');
    expect(await codeOf(sb('exit 255').getFiles(h, { kind: 'worktree', srcRel: 'worktree' }))).toBe('transport');
    expect(await codeOf(sb('exit 1').putFiles(h, tarFromFiles({ a: 'a' }), 'worktree'))).toBe('internal');
  });

  it('a missing channel binary is a transport error', async () => {
    const s = new PocVmSandbox({ channel: { prefix: ['/nonexistent/ssh'] } });
    expect(await codeOf(s.list())).toBe('transport');
  });

  it('a hung channel hits the backstop', async () => {
    expect(await codeOf(sb('sleep 30', { callTimeoutMs: 300 }).list())).toBe('transport');
    expect(await codeOf(sb('sleep 30', { execGraceMs: 100 }).exec(h, req))).toBe('transport');
  }, 20_000);

  it('exec without a status line is an error, never a success', async () => {
    expect(await codeOf(sb('cat >/dev/null; echo out; exit 0').exec(h, req))).toBe('internal');
  });

  it('exec strips the status line and caps stderr, finding the status after a long stderr', async () => {
    const res = await sb(
      'cat >/dev/null; printf out; printf "child err\\n" >&2; printf "\\nASF-RUNNER-STATUS 7 0\\n" >&2',
    ).exec(h, req);
    expect(res).toEqual({ exitCode: 7, stdout: 'out', stderr: 'child err\n', timedOut: false });
    const long = await sb(
      'cat >/dev/null; head -c 200000 /dev/zero | tr "\\0" e >&2; printf "\\nASF-RUNNER-STATUS 124 1\\n" >&2',
    ).exec(h, req);
    expect(long.timedOut).toBe(true);
    expect(long.exitCode).toBeNull();
    expect(Buffer.byteLength(long.stderr)).toBe(64 * 1024);
    expect(long.stderr).not.toContain('ASF-RUNNER-STATUS');
  });

  it('exec sends the header then stdin on one stream', async () => {
    const res = await sb('tr "\\0" "|"; printf "\\nASF-RUNNER-STATUS 0 0\\n" >&2').exec(h, {
      ...req,
      argv: ['/bin/cat'],
      env: { A: '1' },
      stdin: 'IN',
    });
    expect(res.stdout).toBe('ASF-EXEC-1|worktree|1|/bin/cat|1|A=1|IN');
  });

  it('putFiles refuses a hostile tar before the runner extracts anything', async () => {
    expect(await codeOf(sb('cat >/dev/null').putFiles(h, tarFromFiles({ '../x': 'x' }), 'worktree'))).toBe('bad-tar');
    expect(await codeOf(sb('exit 0').putFiles(h, tarFromFiles({ a: 'a' }), '../x'))).toBe('bad-tar');
  });

  it('getFiles kills a tar over the cap', async () => {
    const s = new PocVmSandbox({ channel: script('head -c 5000 /dev/zero'), maxWorktreeTarBytes: 1000 });
    expect(await codeOf(s.getFiles(h, { kind: 'worktree', srcRel: 'worktree' }))).toBe('bad-tar');
  });
});

describe('utf8Capped', () => {
  it('cuts on a character boundary', () => {
    const s = 'aé€😀';
    for (let cap = 0; cap <= Buffer.byteLength(s); cap += 1) {
      const out = utf8Capped(Buffer.from(s), cap);
      expect(Buffer.byteLength(out)).toBeLessThanOrEqual(cap);
      expect(s.startsWith(out)).toBe(true);
    }
    expect(Buffer.byteLength(utf8Capped(Buffer.alloc(100, 0xff), 10))).toBeLessThanOrEqual(10);
  });
});

describe('PocVmSandbox stats (the machines screen)', () => {
  it('sends the bare verb and parses only validated lines', async () => {
    const out = [
      'os=Example Linux 1.0 (test)',
      'mem_total_bytes=2147483648',
      'mem_available_bytes=1073741824',
      'disk_total_bytes=21474836480',
      'disk_used_bytes=5368709120',
      'uptime_seconds=3600',
    ].join('\\n');
    const s = sb(`[ "$#" = 1 ] && [ "$1" = stats ] || exit 9; printf '${out}\\n'`);
    expect(await s.stats()).toEqual({
      os: 'Example Linux 1.0 (test)',
      memTotalBytes: 2147483648,
      memAvailableBytes: 1073741824,
      diskTotalBytes: 21474836480,
      diskUsedBytes: 5368709120,
      uptimeSeconds: 3600,
    });
  });

  it('an older runner (`unknown verb`, exit 2) fails; a hung channel is cut', async () => {
    expect(await codeOf(sb('echo "asf-runner: unknown verb" >&2; exit 2').stats())).toBe('internal');
    expect(await codeOf(sb('sleep 30', { callTimeoutMs: 300 }).stats())).toBe('transport');
  }, 20_000);
});

describe('parseStats', () => {
  it('keeps the first valid value of each key; drops bad values, unknown keys and markup', () => {
    const v = parseStats(
      [
        'os=<script>',
        'os=Example Linux',
        'mem_total_bytes=-1',
        'mem_total_bytes=12x',
        'mem_total_bytes=100',
        'mem_total_bytes=200',
        'disk_used_bytes=99999999999999999',
        '__proto__=1',
        'constructor=1',
        'uptime_seconds=1.5',
        'garbage',
        '=5',
      ].join('\n'),
    );
    expect(v).toEqual({
      os: 'Example Linux',
      memTotalBytes: 100,
      memAvailableBytes: null,
      diskTotalBytes: null,
      diskUsedBytes: null,
      uptimeSeconds: null,
    });
    expect(parseStats('')).toEqual({
      os: null,
      memTotalBytes: null,
      memAvailableBytes: null,
      diskTotalBytes: null,
      diskUsedBytes: null,
      uptimeSeconds: null,
    });
  });
});
