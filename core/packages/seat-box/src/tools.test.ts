import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FILE_MAX_BYTES,
  generateRunToken,
  hashRunToken,
  readTar,
  type SeatListener,
  SH_STDOUT_MAX_BYTES,
  SH_TIMEOUT_MAX_S,
  STEP_DIRS,
  type StepKind,
  tarFromFiles,
} from '@asf/seams';
import { FakeSandbox } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SeatGuardedSandbox } from './seat-isolation.js';
import { SandboxTools } from './tools.js';

const SEAT: SeatListener = { host: '127.0.0.1', port: 7470 };
const PROXY = { url: 'http://127.0.0.1:7471', caPem: 'CA' };
const ENV = { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/nonexistent', LANG: 'C.UTF-8', HTTPS_PROXY: PROXY.url };
const NODE = process.execPath;

let fake: FakeSandbox;
let tools: SandboxTools;

beforeEach(() => {
  fake = new FakeSandbox({ delivers: { isolation: 'vm', egress: 'package-mirrors' } });
  tools = new SandboxTools({ sandbox: new SeatGuardedSandbox(fake, { seat: SEAT }) });
});
afterEach(async () => {
  await fake.cleanup();
});

async function step(kind: StepKind = 'build', files: Record<string, string> = { 'a.txt': 'alpha\n' }) {
  // Directly on the fake (its v0.1 signature takes no proxy); the guard's create is tested elsewhere.
  const handle = await fake.create(`r${randomBytes(4).toString('hex')}`, 's1', {});
  await fake.putFiles(handle, tarFromFiles(files), STEP_DIRS.worktree);
  const token = generateRunToken();
  const hash = hashRunToken(token);
  const unbind = tools.bind(hash, { handle, kind, env: ENV });
  return { handle, hash, unbind, dir: join(fake.pathOf(handle), STEP_DIRS.worktree) };
}

function value<T>(r: { ok: true; value: T } | { ok: false; refusal: string }): T {
  if (!r.ok) throw new Error(`refused: ${r.refusal}`);
  return r.value;
}

describe('sh: argv only, the step environment, in the run microVM', () => {
  it('words are never read by a shell', async () => {
    const s = await step();
    const out = value(await tools.sh(s.hash, { argv: ['/bin/echo', '$HOME; echo pwned', '`id`', '*'] }));
    expect(out.stdout).toBe('$HOME; echo pwned `id` *\n');
    expect(out.exitCode).toBe(0);
  });

  it('the environment is exactly the binding’s, and there is no way to add to it', async () => {
    const s = await step();
    const out = value(await tools.sh(s.hash, { argv: ['/usr/bin/env'] }));
    expect(out.stdout.split('\n').filter(Boolean).sort()).toEqual(
      Object.entries(ENV)
        .map(([k, v]) => `${k}=${v}`)
        .sort(),
    );
    expect(await tools.sh(s.hash, { argv: ['/usr/bin/env'], env: { X: '1' } })).toEqual({
      ok: false,
      refusal: 'bad-input',
    });
  });

  it('runs in the worktree or a folder of it; stdin passes', async () => {
    const s = await step('build', { 'sub/b.txt': 'b' });
    expect(value(await tools.sh(s.hash, { argv: ['/bin/ls'] })).stdout).toBe('sub\n');
    expect(value(await tools.sh(s.hash, { argv: ['/bin/ls'], cwd: 'sub' })).stdout).toBe('b.txt\n');
    expect(value(await tools.sh(s.hash, { argv: ['/bin/cat'], stdin: 'piped' })).stdout).toBe('piped');
    expect(await tools.sh(s.hash, { argv: ['/bin/ls'], cwd: '../..' })).toEqual({ ok: false, refusal: 'bad-path' });
    value(await tools.sh(s.hash, { argv: ['/bin/ln', '-s', '/', 'root'] }));
    expect(await tools.sh(s.hash, { argv: ['/bin/ls'], cwd: 'root' })).toEqual({
      ok: false,
      refusal: 'outside-worktree',
    });
  });

  it('timeout is capped and ends the command', async () => {
    const s = await step();
    const out = value(await tools.sh(s.hash, { argv: ['/bin/sleep', '5'], timeoutS: 1 }));
    expect(out.timedOut).toBe(true);
    expect(out.exitCode).toBeNull();
    expect(await tools.sh(s.hash, { argv: ['/bin/true'], timeoutS: SH_TIMEOUT_MAX_S + 1 })).toEqual({
      ok: false,
      refusal: 'bad-input',
    });
  });

  it('output over the cap is cut and flagged', async () => {
    const s = await step();
    const out = value(
      await tools.sh(s.hash, { argv: [NODE, '-e', `process.stdout.write('x'.repeat(${SH_STDOUT_MAX_BYTES + 5000}))`] }),
    );
    expect(out.stdoutCut).toBe(true);
    expect(out.stdout.length).toBe(SH_STDOUT_MAX_BYTES);
  });

  it.each([
    { argv: [] },
    { argv: 'ls -la' },
    { cmd: 'ls' },
    { argv: ['/bin/echo', 'a\0b'] },
    { argv: ['/bin/cat'], stdin: 'a\0b' },
    { argv: ['/bin/true'], timeoutS: 0 },
    null,
  ])('bad input %#', async (input) => {
    const s = await step();
    expect(await tools.sh(s.hash, input)).toEqual({ ok: false, refusal: 'bad-input' });
  });
});

describe('tokens and step kinds (inv-56)', () => {
  it('an unknown, malformed or session-shaped token, and an ended step, are not running', async () => {
    const s = await step();
    const sessionHash = createHash('sha256').update('asfs.ASF-1.9999999999.mac').digest('hex');
    for (const h of [sessionHash, 'nothex', '', s.hash.toUpperCase()]) {
      expect(await tools.read(h, { path: 'a.txt' })).toEqual({ ok: false, refusal: 'not-running' });
    }
    expect(value(await tools.read(s.hash, { path: 'a.txt' })).content).toBe('alpha\n');
    s.unbind();
    expect(await tools.read(s.hash, { path: 'a.txt' })).toEqual({ ok: false, refusal: 'not-running' });
  });

  it('a destroyed sandbox reads as not running', async () => {
    const s = await step();
    await fake.destroy(s.handle);
    expect(await tools.sh(s.hash, { argv: ['/bin/true'] })).toEqual({ ok: false, refusal: 'not-running' });
  });

  it('verify reads only; triage has no tool', async () => {
    const v = await step('verify');
    expect(value(await tools.read(v.hash, { path: 'a.txt' })).content).toBe('alpha\n');
    expect(await tools.sh(v.hash, { argv: ['/bin/true'] })).toEqual({ ok: false, refusal: 'not-allowed' });
    expect(await tools.write(v.hash, { path: 'a.txt', content: 'x' })).toEqual({ ok: false, refusal: 'not-allowed' });
    expect(await tools.edit(v.hash, { path: 'a.txt', oldText: 'a', newText: 'b' })).toEqual({
      ok: false,
      refusal: 'not-allowed',
    });
    const t = await step('triage');
    expect(await tools.read(t.hash, { path: 'a.txt' })).toEqual({ ok: false, refusal: 'not-allowed' });
  });

  it('a token reaches only its own run’s microVM', async () => {
    const a = await step('build', { 'a.txt': 'run A' });
    const b = await step('build', { 'b.txt': 'run B' });
    value(await tools.write(a.hash, { path: 'secret-of-a.txt', content: 'A only' }));
    expect(await tools.read(b.hash, { path: 'secret-of-a.txt' })).toEqual({ ok: false, refusal: 'not-found' });
    expect(value(await tools.sh(b.hash, { argv: ['/bin/ls'] })).stdout).toBe('b.txt\n');
    expect(readFileSync(join(a.dir, 'secret-of-a.txt'), 'utf8')).toBe('A only');
  });

  it('serves only a bound token, and no longer after unbind (inv-69)', async () => {
    const s = await step();
    expect(tools.serves(s.hash)).toBe(true);
    expect(tools.serves(hashRunToken(generateRunToken()))).toBe(false);
    s.unbind();
    expect(tools.serves(s.hash)).toBe(false);
  });

  it('one token, one sandbox', async () => {
    const s = await step();
    expect(() => tools.bind(s.hash, { handle: s.handle, kind: 'build', env: ENV })).toThrow(TypeError);
    expect(() => tools.bind(hashRunToken(generateRunToken()), { handle: s.handle, kind: 'build', env: ENV })).toThrow(
      TypeError,
    );
  });
});

describe('read, write, edit: the worktree only', () => {
  it('round trip, parents created, a leading dash is a name', async () => {
    const s = await step();
    expect(value(await tools.write(s.hash, { path: 'deep/er/-n', content: 'dash\n' })).bytes).toBe(5);
    expect(value(await tools.read(s.hash, { path: 'deep/er/-n' })).content).toBe('dash\n');
    expect(readFileSync(join(s.dir, 'deep/er/-n'), 'utf8')).toBe('dash\n');
    const tar = await readTar(await fake.getFiles(s.handle, { kind: 'worktree', srcRel: STEP_DIRS.worktree }));
    expect(tar.map((e) => e.path)).toContain('deep/er/-n');
  });

  it('read: offset, missing, a folder, and the cap', async () => {
    const s = await step();
    expect(value(await tools.read(s.hash, { path: 'a.txt', offset: 2 })).content).toBe('pha\n');
    expect(await tools.read(s.hash, { path: 'nope.txt' })).toEqual({ ok: false, refusal: 'not-found' });
    value(await tools.sh(s.hash, { argv: ['/bin/mkdir', 'd'] }));
    expect(await tools.read(s.hash, { path: 'd' })).toEqual({ ok: false, refusal: 'not-found' });
    value(
      await tools.sh(s.hash, {
        argv: [NODE, '-e', `require('fs').writeFileSync('big', 'y'.repeat(${FILE_MAX_BYTES + 10}))`],
      }),
    );
    const big = value(await tools.read(s.hash, { path: 'big' }));
    expect(big).toEqual({ content: 'y'.repeat(FILE_MAX_BYTES), bytes: FILE_MAX_BYTES, cut: true });
    expect(await tools.write(s.hash, { path: 'w', content: 'z'.repeat(FILE_MAX_BYTES + 1) })).toEqual({
      ok: false,
      refusal: 'too-large',
    });
  });

  it.each(['../escape.txt', '/etc/passwd', '.git/config', 'a/../../x', 'a\nb'])('refuses path %j', async (path) => {
    const s = await step();
    for (const r of [
      await tools.read(s.hash, { path }),
      await tools.write(s.hash, { path, content: 'x' }),
      await tools.edit(s.hash, { path, oldText: 'a', newText: 'b' }),
    ]) {
      expect(r).toEqual({ ok: false, refusal: 'bad-path' });
    }
  });

  it('a symlink anywhere on the path is refused, escaping or not, and nothing outside changes', async () => {
    const s = await step();
    const outside = join(fake.pathOf(s.handle), 'outside.txt');
    value(
      await tools.sh(s.hash, { argv: [NODE, '-e', `require('fs').writeFileSync(${JSON.stringify(outside)}, 'keep')`] }),
    );
    value(await tools.sh(s.hash, { argv: ['/bin/ln', '-s', outside, 'out'] }));
    value(await tools.sh(s.hash, { argv: ['/bin/ln', '-s', '..', 'up'] }));
    value(await tools.sh(s.hash, { argv: ['/bin/ln', '-s', 'a.txt', 'alias'] }));
    value(await tools.sh(s.hash, { argv: ['/bin/ln', '-s', 'loop', 'loop'] }));
    for (const path of ['out', 'up/outside.txt', 'alias']) {
      expect(await tools.read(s.hash, { path })).toEqual({ ok: false, refusal: 'outside-worktree' });
      expect(await tools.write(s.hash, { path, content: 'pwned' })).toEqual({ ok: false, refusal: 'outside-worktree' });
      expect(await tools.edit(s.hash, { path, oldText: 'keep', newText: 'pwned' })).toEqual({
        ok: false,
        refusal: 'outside-worktree',
      });
    }
    // A link loop resolves nowhere: `realpath -m` keeps it as is, and the kernel will not follow it either.
    for (const path of ['loop', 'loop/x']) {
      expect((await tools.read(s.hash, { path })).ok).toBe(false);
      expect((await tools.write(s.hash, { path, content: 'pwned' })).ok).toBe(false);
    }
    expect(readFileSync(outside, 'utf8')).toBe('keep');
  });

  it('edit: unique match, no match, several, replaceAll, not text', async () => {
    const s = await step('fix', { 'f.txt': 'one two two\n' });
    expect(value(await tools.edit(s.hash, { path: 'f.txt', oldText: 'one', newText: '1' }))).toEqual({
      replacements: 1,
    });
    expect(await tools.edit(s.hash, { path: 'f.txt', oldText: 'zzz', newText: '1' })).toEqual({
      ok: false,
      refusal: 'no-match',
    });
    expect(await tools.edit(s.hash, { path: 'f.txt', oldText: 'two', newText: '2' })).toEqual({
      ok: false,
      refusal: 'not-unique',
    });
    expect(value(await tools.edit(s.hash, { path: 'f.txt', oldText: 'two', newText: '2', replaceAll: true }))).toEqual({
      replacements: 2,
    });
    expect(readFileSync(join(s.dir, 'f.txt'), 'utf8')).toBe('1 2 2\n');
    value(
      await tools.sh(s.hash, { argv: [NODE, '-e', "require('fs').writeFileSync('bin', Buffer.from([0x61, 0xff]))"] }),
    );
    expect(await tools.edit(s.hash, { path: 'bin', oldText: 'a', newText: 'b' })).toEqual({
      ok: false,
      refusal: 'not-text',
    });
    expect(await tools.edit(s.hash, { path: 'f.txt', oldText: '', newText: 'x' })).toEqual({
      ok: false,
      refusal: 'bad-input',
    });
  });

  it('calls of one step are serialised: no command runs between a check and its write', async () => {
    const s = await step();
    const w = tools.write(s.hash, { path: 'later.txt', content: 'x' });
    const sh = tools.sh(s.hash, { argv: ['/bin/sleep', '0.3'] });
    await Promise.all([w, sh]);
    const argv0 = fake.execLog.filter((e) => e.handle.id === s.handle.id).map((e) => e.req.argv[0]);
    expect(argv0.slice(-3)).toEqual(['/usr/bin/realpath', '/usr/bin/tee', '/bin/sleep']);
  });
});

describe('no direct host access (structural)', () => {
  // `runner-call.ts` is the one module that starts a process: the seat runner's channel (ssh in
  // wiring), with a fixed argv; the tools never reach it (they import only the sandbox seam).
  const shipped = [
    'tools.ts',
    'seat-isolation.ts',
    'worktree-path.ts',
    'harness-host.ts',
    'runner-protocol.ts',
    'runner-channel.ts',
    'index.ts',
  ];
  it('the tools import no seat-box module but the path rule', () => {
    const src = readFileSync(join(import.meta.dirname, 'tools.ts'), 'utf8');
    const local = [...src.matchAll(/from '(\.[^']+)'/g)].map((m) => m[1]);
    expect(local).toEqual(['./worktree-path.js']);
  });
  it('only runner-call.ts starts a process, and it imports nothing else of the host', () => {
    const src = readFileSync(join(import.meta.dirname, 'runner-call.ts'), 'utf8');
    expect([...src.matchAll(/from '([^']+)'/g)].map((m) => m[1])).toEqual(['node:child_process']);
  });
  it.each(shipped)('%s imports nothing that reaches files, processes or the network', (f) => {
    const src = readFileSync(join(import.meta.dirname, f), 'utf8');
    const imports = [...src.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    for (const i of imports) {
      expect(i).not.toMatch(/^node:(fs|fs\/promises|child_process|net|dgram|http|https|http2|tls|worker_threads|vm)$/);
      expect(i).not.toMatch(/^(fs|child_process|net|dgram|http|https)$/);
    }
  });
});
