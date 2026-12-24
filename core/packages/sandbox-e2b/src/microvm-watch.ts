// What the real conformance run needs to know of its microVMs that the `Sandbox` seam does not say:
// their address on this host and the processes inside them. Test support for
// `@asf/service`'s `conformance.real.test.ts`; no run uses it. Needs root on the KVM host.
import { readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs';
import type { EnvdConn } from './client.js';
import { ENVD_PORT, HttpE2bClient } from './http-client.js';

/** What E2B calls the network namespace of a microVM slot, under `/run/netns`. */
const NETNS_RE = /^ns-(\d{1,5})$/;

/** The host side of a slot: E2B gives slot n the n-th address of 10.11.0.0/16 (`HostIP`). */
export function slotAddress(slot: number): string {
  if (!Number.isInteger(slot) || slot < 1 || slot > 0xfffe) throw new Error('not a microVM slot');
  return `10.11.${slot >> 8}.${slot & 255}`;
}

/**
 * The address of a live microVM on this host, through its Firecracker's network namespace; null: no
 * process of it runs. One that runs in no namespace this knows throws: it is there, unseen.
 * `root`: where `/proc` and `/run` are (a test's own folder).
 */
export function microVmAddress(sandboxId: string, root = ''): string | null {
  const slots = new Map<string, number>();
  for (const name of readdirSync(`${root}/run/netns`)) {
    const m = NETNS_RE.exec(name);
    if (m) slots.set(String(statSync(`${root}/run/netns/${name}`).ino), Number(m[1]));
  }
  let runs = false;
  for (const pid of readdirSync(`${root}/proc`).filter((p) => /^\d+$/.test(p))) {
    try {
      if (!readFileSync(`${root}/proc/${pid}/cmdline`, 'utf8').includes(sandboxId)) continue;
      const slot = slots.get(/\[(\d+)\]/.exec(readlinkSync(`${root}/proc/${pid}/ns/net`))?.[1] ?? '');
      if (slot !== undefined) return slotAddress(slot);
      runs = true;
    } catch (e) {
      // The process ended meanwhile; anything else (no right to look) is no answer.
      if (!['ENOENT', 'ESRCH'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
    }
  }
  if (runs) throw new Error('a microVM runs in no network namespace of E2B');
  return null;
}

interface Seen {
  conn: EnvdConn;
  envdUrl: string;
  /** Found on this host while the adapter talked to it. If never, "not found" does not mean gone. */
  located: boolean;
}

/**
 * A `fetch` for the adapter under test that remembers how it reaches each microVM (address and
 * access token, in memory only), so the suite can look inside the same microVMs on its own.
 */
export class MicroVmWatch {
  private readonly seen = new Map<string, Seen>();

  constructor(
    private readonly real: typeof fetch = fetch,
    private readonly addressOf: (sandboxId: string) => string | null = microVmAddress,
  ) {}

  readonly fetch: typeof fetch = (input, init) => {
    const h = new Headers(init?.headers);
    const id = h.get('e2b-sandbox-id');
    if (id) {
      const conn = { sandboxId: id, accessToken: h.get('x-access-token'), domain: null };
      const located = this.seen.get(id)?.located || this.up(id) === 'located';
      this.seen.set(id, { conn, envdUrl: new URL(String(input)).origin, located });
    }
    return this.real(input, init);
  };

  /** For `egressContract`: the address, and what E2B's own guest listens on (ssh, rpcbind, envd). */
  sandboxAddress(sandboxId: string): { host: string; ports: number[]; daemon: number } | null {
    const host = this.addressOf(sandboxId);
    return host === null ? null : { host, ports: [22, 111, ENVD_PORT], daemon: ENVD_PORT };
  }

  private up(id: string): 'located' | 'gone' | 'unknown' {
    try {
      return this.addressOf(id) === null ? 'gone' : 'located';
    } catch {
      return 'unknown';
    }
  }

  /**
   * The command lines in every microVM of this run that still runs, read as root inside it. A
   * microVM counts as gone only when its Firecracker was seen and is no more; one never found on
   * this host, one that runs and does not answer, or a list without envd throws: a list nobody read
   * proves nothing.
   */
  async listProcesses(): Promise<string[]> {
    const out: string[] = [];
    for (const [id, s] of this.seen) {
      if (!s.located) throw new Error('a microVM of this run was never found on this host');
      if (this.up(id) === 'gone') continue;
      const lines = await this.ps(s).catch(async (e: unknown) => {
        // Being taken down just now: its Firecracker goes within a moment, or this is a failure.
        for (let i = 0; i < 20; i += 1) {
          if (this.up(id) === 'gone') return null;
          await new Promise((r) => setTimeout(r, 100));
        }
        throw e;
      });
      if (lines === null) continue;
      if (!lines.some((l) => l.includes('envd'))) throw new Error('the process list of a microVM lacks envd');
      out.push(...lines);
    }
    return out;
  }

  private async ps(s: Seen): Promise<string[]> {
    const client = new HttpE2bClient({ apiUrl: s.envdUrl, envdUrl: () => s.envdUrl, fetch: this.real });
    const spec = { cmd: '/bin/ps', args: ['-eo', 'args'], envs: {}, cwd: '/', user: 'root' as const };
    let text = '';
    for await (const e of client.startProcess(s.conn, spec, AbortSignal.timeout(10_000)))
      if (e.type === 'stdout') text += e.data.toString('utf8');
    return text.split('\n').filter(Boolean);
  }
}
