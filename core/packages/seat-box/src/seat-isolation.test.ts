import {
  generateRunToken,
  SANDBOX_CREATE_RULES,
  SandboxError,
  SandboxRefused,
  type SeatListener,
  STEP_DIRS,
  tarFromFiles,
} from '@asf/seams';
import { sandboxContract } from '@asf/seams/contract';
import { FakeSandbox } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkSandboxProxy,
  isProxyVar,
  mentionsSeatListener,
  proxyEndpoint,
  SeatGuardedSandbox,
  seatHarnessEnv,
  secretForms,
} from './seat-isolation.js';
import { RecordingSandbox, WithProxy } from './testing/recording-sandbox.js';

const SEAT: SeatListener = { host: '10.0.2.2', port: 7470 };
const SANDBOX_PROXY = { url: 'http://10.0.2.2:7471', caPem: 'CA' };
const PATH = '/usr/local/bin:/usr/bin:/bin';

describe('checkSandboxProxy (inv-48: the microVM never gets the seat listener)', () => {
  it('accepts the sandbox listener on another port', () => {
    expect(checkSandboxProxy(SANDBOX_PROXY, SEAT)).toEqual([]);
  });

  it.each([
    ['missing', undefined, SANDBOX_CREATE_RULES.proxyRequired],
    ['the seat listener', { url: 'http://10.0.2.2:7470', caPem: '' }, SANDBOX_CREATE_RULES.seatListener],
    [
      'the seat port on another address',
      { url: 'http://192.168.5.2:7470', caPem: '' },
      SANDBOX_CREATE_RULES.seatListener,
    ],
    ['the seat port, https', { url: 'https://proxy.internal:7470/', caPem: '' }, SANDBOX_CREATE_RULES.seatListener],
    ['no explicit port', { url: 'http://10.0.2.2', caPem: '' }, SANDBOX_CREATE_RULES.badProxy],
    ['credentials', { url: 'http://u:p@10.0.2.2:7471', caPem: '' }, SANDBOX_CREATE_RULES.badProxy],
    ['socks', { url: 'socks5://10.0.2.2:7471', caPem: '' }, SANDBOX_CREATE_RULES.badProxy],
    ['a path', { url: 'http://10.0.2.2:7471/x', caPem: '' }, SANDBOX_CREATE_RULES.badProxy],
    ['garbage', { url: 'not a url', caPem: '' }, SANDBOX_CREATE_RULES.badProxy],
  ])('refuses %s', (_n, spec, rule) => {
    expect(checkSandboxProxy(spec, SEAT).map((r) => r.rule)).toEqual([rule]);
  });

  it('proxyEndpoint reads IPv6 literals', () => {
    expect(proxyEndpoint('http://[::1]:7471')).toEqual({ host: '[::1]', port: 7471 });
  });
});

describe('seat listener in environments', () => {
  it('mentionsSeatListener finds host:port forms only', () => {
    expect(mentionsSeatListener('http://10.0.2.2:7470', SEAT)).toBe(true);
    expect(mentionsSeatListener('http://localhost:7470/', SEAT)).toBe(true);
    expect(mentionsSeatListener('http://[::1]:7470', SEAT)).toBe(true);
    expect(mentionsSeatListener('http://10.0.2.2:74701', SEAT)).toBe(false);
    expect(mentionsSeatListener('7470', SEAT)).toBe(false);
    expect(mentionsSeatListener('http://10.0.2.2:7471', SEAT)).toBe(false);
  });

  it('seatHarnessEnv points every proxy variable at the seat listener, loopback excepted', () => {
    const env = seatHarnessEnv(SEAT);
    expect(env.HTTPS_PROXY).toBe('http://10.0.2.2:7470');
    expect(env.https_proxy).toBe(env.HTTPS_PROXY);
    expect(env.NO_PROXY).toContain('127.0.0.1');
    expect(Object.keys(env).every(isProxyVar)).toBe(true);
    expect(seatHarnessEnv({ host: '::1', port: 7470 }).HTTPS_PROXY).toBe('http://[::1]:7470');
  });

  it('rejects a bad seat listener', () => {
    expect(() => seatHarnessEnv({ host: 'a b', port: 1 })).toThrow(TypeError);
    expect(() => checkSandboxProxy(SANDBOX_PROXY, { host: 'x', port: 70000 })).toThrow(TypeError);
  });
});

describe('SeatGuardedSandbox', () => {
  let fake: FakeSandbox;
  afterEach(async () => {
    await fake.cleanup();
  });

  function guarded() {
    fake = new FakeSandbox();
    const rec = new RecordingSandbox(fake);
    return { rec, guard: new SeatGuardedSandbox(rec, { seat: SEAT }) };
  }

  it('create: refused before the adapter is called when the proxy is the seat listener or missing', async () => {
    const { rec, guard } = guarded();
    for (const proxy of [undefined, { url: 'http://10.0.2.2:7470', caPem: '' }]) {
      const err = await guard.create('r1', 's1', proxy ? { proxy } : {}).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(SandboxRefused);
    }
    expect(rec.log.creates).toEqual([]);
    await guard.create('r1', 's1', { proxy: SANDBOX_PROXY });
    expect(rec.log.creates).toHaveLength(1);
  });

  it('exec: refused when the environment names the seat listener, in any variable', async () => {
    const { rec, guard } = guarded();
    const h = await guard.create('r1', 's1', { proxy: SANDBOX_PROXY });
    const envs: Record<string, string>[] = [
      { PATH, HTTPS_PROXY: 'http://10.0.2.2:7470' },
      { PATH, npm_config_proxy: 'http://127.0.0.1:7470/' },
      { PATH, ...seatHarnessEnv(SEAT) },
    ];
    for (const env of envs) {
      await expect(
        guard.exec(h, { argv: ['/bin/true'], env, cwdRel: STEP_DIRS.worktree, timeoutMs: 5000 }),
      ).rejects.toThrow(SandboxError);
    }
    expect(rec.log.execs).toEqual([]);
    const ok = await guard.exec(h, {
      argv: ['/bin/true'],
      env: { PATH, HTTPS_PROXY: SANDBOX_PROXY.url },
      cwdRel: STEP_DIRS.worktree,
      timeoutMs: 5000,
    });
    expect(ok.exitCode).toBe(0);
  });

  it('exec: a protected run token is refused in argv, environment and stdin until released', async () => {
    const { rec, guard } = guarded();
    const h = await guard.create('r1', 's1', { proxy: SANDBOX_PROXY });
    const token = generateRunToken();
    const release = guard.protect(token);
    const base = { env: { PATH }, cwdRel: STEP_DIRS.worktree, timeoutMs: 5000 };
    await expect(guard.exec(h, { ...base, argv: ['/bin/echo', `x${token}y`] })).rejects.toThrow(/protected secret/);
    await expect(guard.exec(h, { ...base, argv: ['/bin/true'], env: { PATH, T: token } })).rejects.toThrow(
      /protected secret/,
    );
    await expect(guard.exec(h, { ...base, argv: ['/bin/cat'], stdin: token })).rejects.toThrow(/protected secret/);
    expect(rec.log.execs).toEqual([]);
    release();
    release();
    expect((await guard.exec(h, { ...base, argv: ['/bin/echo', token] })).stdout.trim()).toBe(token);
    expect(() => guard.protect('short')).toThrow(TypeError);
  });

  it('review m8: the token hex- or base64-encoded (at any alignment in a blob) is refused too', async () => {
    const { rec, guard } = guarded();
    const h = await guard.create('r1', 's1', { proxy: SANDBOX_PROXY });
    const token = generateRunToken();
    const release = guard.protect(token);
    const base = { env: { PATH }, cwdRel: STEP_DIRS.worktree, timeoutMs: 5000 };
    const raw = Buffer.from(token, 'utf8');
    const encoded = [
      raw.toString('hex'),
      raw.toString('hex').toUpperCase(),
      raw.toString('base64'),
      raw.toString('base64url'),
      // Inside a longer base64 blob, one and two bytes in.
      Buffer.concat([Buffer.from('x'), raw, Buffer.from('tail')]).toString('base64'),
      Buffer.concat([Buffer.from('xy'), raw, Buffer.from('z')]).toString('base64'),
    ];
    for (const e of encoded) {
      await expect(guard.exec(h, { ...base, argv: ['/bin/echo', e] }), e).rejects.toThrow(/protected secret/);
    }
    await expect(
      guard.putFiles(h, tarFromFiles({ 'leak.b64': `${'a'.repeat(70_000)}${encoded[4]}` }), STEP_DIRS.worktree),
    ).rejects.toThrow(/protected secret/);
    expect(rec.log.execs).toEqual([]);
    release();
    for (const f of secretForms(token)) expect(f.length).toBeGreaterThanOrEqual(16);
  });

  it('protect counts holders', async () => {
    const { guard } = guarded();
    const h = await guard.create('r1', 's1', { proxy: SANDBOX_PROXY });
    const token = generateRunToken();
    const a = guard.protect(token);
    const b = guard.protect(token);
    a();
    const base = { env: { PATH }, cwdRel: STEP_DIRS.worktree, timeoutMs: 5000 };
    await expect(guard.exec(h, { ...base, argv: ['/bin/echo', token] })).rejects.toThrow(/protected secret/);
    b();
    await expect(guard.exec(h, { ...base, argv: ['/bin/echo', token] })).resolves.toBeTruthy();
  });

  it('putFiles: never into the harness folder; a tar carrying the run token fails', async () => {
    const { rec, guard } = guarded();
    const h = await guard.create('r1', 's1', { proxy: SANDBOX_PROXY });
    for (const dest of [STEP_DIRS.harness, `${STEP_DIRS.harness}/x`, '../harness', '/abs']) {
      await expect(guard.putFiles(h, tarFromFiles({ 'mcp.json': '{}' }), dest)).rejects.toThrow(SandboxError);
    }
    await expect(
      guard.exec(h, { argv: ['/bin/true'], env: { PATH }, cwdRel: STEP_DIRS.harness, timeoutMs: 5000 }),
    ).rejects.toThrow(SandboxError);
    const token = generateRunToken();
    const release = guard.protect(token);
    // Large enough that the token straddles chunk edges of the stream.
    const big = `${'a'.repeat(70_000)}${token}${'b'.repeat(70_000)}`;
    await expect(guard.putFiles(h, tarFromFiles({ 'leak.txt': big }), STEP_DIRS.worktree)).rejects.toThrow(
      /protected secret/,
    );
    await guard.putFiles(h, tarFromFiles({ 'ok.txt': 'fine' }), STEP_DIRS.worktree);
    release();
    expect(rec.log.puts.map((p) => p.destRel)).toEqual([STEP_DIRS.worktree]);
    expect(rec.text()).not.toContain(token);
  });
});

// The guard is a full `Sandbox`: the seam's own suite passes through it.
sandboxContract('SeatGuardedSandbox over FakeSandbox', async () => {
  const fake = new FakeSandbox();
  const sandbox = new WithProxy(new SeatGuardedSandbox(fake, { seat: SEAT }), SANDBOX_PROXY);
  // v0.6 (V6-0): FakeSandbox cannot close the network: the escape case is skipped, never passed.
  return { sandbox, pathOf: (h) => fake.pathOf(h), boundary: fake.boundary, cleanup: () => fake.cleanup() };
});
