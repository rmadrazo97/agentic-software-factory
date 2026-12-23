// What the real conformance run needs to know of its microVMs that the `Sandbox` seam does not say:
// their address on this host and the processes inside them. Test support for
// `@asf/service`'s `conformance.real.test.ts`; no run uses it. Needs root on the KVM host.
import { readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs';
import type { EnvdConn } from './client.js';
import { ENVD_PORT, HttpE2bClient } from './http-client.js';

/** Where E2B keeps one network namespace per microVM slot, and what it calls them. */
const NETNS_DIR = '/run/netns';
const NETNS_RE = /^ns-(\d{1,5})$/;

/** The host side of a slot: E2B gives slot n the n-th address of 10.11.0.0/16 (`HostIP`). */
export function slotAddress(slot: number): string {
  if (!Number.isInteger(slot) || slot < 1 || slot > 0xfffe) throw new Error('not a microVM slot');
  return `10.11.${slot >> 8}.${slot & 255}`;
}

/** The address of a live microVM on this host, through its Firecracker's network namespace; null: none runs. */
export function microVmAddress(sandboxId: string): string | null {
  const slots = new Map<string, number>();
  for (const name of readdirSync(NETNS_DIR)) {
    const m = NETNS_RE.exec(name);
    if (m) slots.set(String(statSync(`${NETNS_DIR}/${name}`).ino), Number(m[1]));
  }
  for (const pid of readdirSync('/proc').filter((p) => /^\d+$/.test(p))) {
    try {
      if (!readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(sandboxId)) continue;
      const slot = slots.get(/\[(\d+)\]/.exec(readlinkSync(`/proc/${pid}/ns/net`))?.[1] ?? '');
      if (slot !== undefined) return slotAddress(slot);
    } catch {
      // The process ended meanwhile.
    }
  }
  return null;
}

interface Seen {
  conn: EnvdConn;
  envdUrl: string;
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
      this.seen.set(id, { conn, envdUrl: new URL(String(input)).origin });
    }
    return this.real(input, init);
  };

  /** For `egressContract`: the address, and the ports E2B's own guest listens on (ssh, envd). */
  sandboxAddress(sandboxId: string): { host: string; ports: number[] } | null {
    const host = this.addressOf(sandboxId);
    return host === null ? null : { host, ports: [22, ENVD_PORT] };
  }

  /**
   * The command lines in every microVM of this run that still runs, read as root inside it. A
   * microVM counts as gone only when its Firecracker is; one that runs and does not answer, or
   * whose list lacks envd, throws: a list nobody read proves nothing.
   */
  async listProcesses(): Promise<string[]> {
    const out: string[] = [];
    for (const [id, s] of this.seen) {
      if (this.addressOf(id) === null) continue;
      const lines = await this.ps(s).catch(async (e: unknown) => {
        // Being taken down just now: its Firecracker goes within a moment, or this is a failure.
        for (let i = 0; i < 20; i += 1) {
          if (this.addressOf(id) === null) return null;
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
