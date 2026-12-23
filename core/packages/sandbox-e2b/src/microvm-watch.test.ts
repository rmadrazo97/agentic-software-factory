// The conformance run's own eyes on its microVMs, over a scripted envd: a list that was not read
// must fail the run, never pass as an empty one.
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { connectEnvelope } from './http-client.js';
import { MicroVmWatch, microVmAddress, slotAddress } from './microvm-watch.js';

const HEADERS = { 'e2b-sandbox-id': 'i1', 'x-access-token': 'fake-token' };

/** Envd that answers `ps` with `lines`, or 502 when null. */
function envd(lines: string[] | null) {
  const calls: { url: string; user: string | null; token: string | null }[] = [];
  const f: typeof fetch = async (input, init) => {
    const h = new Headers(init?.headers);
    calls.push({ url: String(input), user: h.get('authorization'), token: h.get('x-access-token') });
    if (lines === null) return new Response('', { status: 502 });
    const stdout = Buffer.from(`${lines.join('\n')}\n`).toString('base64');
    const body = Buffer.concat([
      connectEnvelope(0, { event: { data: { stdout } } }),
      connectEnvelope(0, { event: { end: { exited: true } } }),
      connectEnvelope(2, {}),
    ]);
    return new Response(new Uint8Array(body), { status: 200 });
  };
  return { f, calls };
}

describe('MicroVmWatch', () => {
  it('reads as root, with the adapter’s own address and token, only inside microVMs that still run', async () => {
    const { f, calls } = envd(['/usr/bin/envd', 'sleep 60']);
    let up = true;
    const w = new MicroVmWatch(f, () => (up ? '10.11.0.5' : null));
    expect(await w.listProcesses()).toEqual([]);
    await w.fetch('http://127.0.0.1:3002/files?path=/x', { headers: HEADERS });
    expect(await w.listProcesses()).toEqual(['/usr/bin/envd', 'sleep 60']);
    expect(calls.at(-1)).toEqual({
      url: 'http://127.0.0.1:3002/process.Process/Start',
      user: `Basic ${Buffer.from('root:').toString('base64')}`,
      token: 'fake-token',
    });
    up = false;
    expect(await w.listProcesses()).toEqual([]);
  });

  it('a microVM that runs and does not answer, or a list without envd: throws', async () => {
    for (const lines of [null, ['sleep 60']]) {
      const w = new MicroVmWatch(envd(lines).f, () => '10.11.0.5');
      await w.fetch('http://127.0.0.1:3002/x', { headers: HEADERS }).catch(() => {});
      await expect(w.listProcesses()).rejects.toThrow();
    }
  });

  it('one that goes down while it is asked is gone, not a failure', async () => {
    let looks = 0;
    const w = new MicroVmWatch(envd(null).f, () => {
      looks += 1;
      return looks > 3 ? null : '10.11.0.5'; // the fetch, then twice in the list
    });
    await w.fetch('http://127.0.0.1:3002/x', { headers: HEADERS });
    expect(await w.listProcesses()).toEqual([]);
  });

  it('one never found on this host throws: "not found" is then no proof that it is gone', async () => {
    const w = new MicroVmWatch(envd(['/usr/bin/envd']).f, () => null);
    await w.fetch('http://127.0.0.1:3002/x', { headers: HEADERS });
    await expect(w.listProcesses()).rejects.toThrow('never found');
  });

  it('one that runs where its address is not known is asked, and throws when it does not answer', async () => {
    let known = true;
    const lost = () => {
      if (!known) throw new Error('a microVM runs in no network namespace of E2B');
      return '10.11.0.5';
    };
    for (const [lines, ok] of [
      [['/usr/bin/envd', 'sleep 60'], true],
      [null, false],
    ] as const) {
      known = true;
      const w = new MicroVmWatch(envd(lines ? [...lines] : null).f, lost);
      await w.fetch('http://127.0.0.1:3002/x', { headers: HEADERS });
      known = false;
      if (ok) expect(await w.listProcesses()).toContain('sleep 60');
      else await expect(w.listProcesses()).rejects.toThrow();
    }
  });

  it('the ports from outside include envd’s', () => {
    expect(new MicroVmWatch(fetch, () => '10.11.0.5').sandboxAddress('i1')).toEqual({
      host: '10.11.0.5',
      ports: [22, 111, 49983],
      daemon: 49983,
    });
    expect(new MicroVmWatch(fetch, () => null).sandboxAddress('i1')).toBeNull();
    expect([slotAddress(5), slotAddress(256), slotAddress(300)]).toEqual(['10.11.0.5', '10.11.1.0', '10.11.1.44']);
    expect(() => slotAddress(0)).toThrow();
  });
});

describe('microVmAddress', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
  });
  /** A host with slot 5's namespace and one process that names microVM `i1`, in namespace `ino`. */
  function hostWith(ino: (slot5: number) => number): string {
    const root = mkdtempSync(join(tmpdir(), 'asf-watch-'));
    roots.push(root);
    mkdirSync(join(root, 'run/netns'), { recursive: true });
    writeFileSync(join(root, 'run/netns/ns-5'), '');
    mkdirSync(join(root, 'proc/77/ns'), { recursive: true });
    writeFileSync(join(root, 'proc/77/cmdline'), 'firecracker\0--id\0i1\0');
    symlinkSync(`net:[${ino(statSync(join(root, 'run/netns/ns-5')).ino)}]`, join(root, 'proc/77/ns/net'));
    return root;
  }

  it('finds the address through the namespace; null when no process names the microVM', () => {
    const root = hostWith((slot5) => slot5);
    expect(microVmAddress('i1', root)).toBe('10.11.0.5');
    expect(microVmAddress('i2', root)).toBeNull();
  });

  it('a live one in a namespace it does not know throws, never null', () => {
    expect(() =>
      microVmAddress(
        'i1',
        hostWith((slot5) => slot5 + 1),
      ),
    ).toThrow('no network namespace');
  });
});
