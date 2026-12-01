// FakeProxy (plan-v0.6 §5): a `Proxy` for service tests. Each started plan gets real listeners on
// 127.0.0.1 (a sandbox one, and a seat one when the plan has a seat) that refuse every request with
// `403` and count it as a denial by host and port: it never forwards anything, so it is a proxy
// that denies all, not a reference (that is `@asf/proxy`'s `NodeProxy`; it does not pass
// `proxyContract`'s allow cases). It records every `start` (plan and the secret names, never their
// values), can refuse the next start, and can crash a proxy (its `onExit` callbacks run once).
import { randomUUID } from 'node:crypto';
import net, { type AddressInfo } from 'node:net';
import { ProxyRefused } from '../errors.js';
import { EGRESS_PLAN_RULES } from '../rules.js';
import type { EgressPlan, ModelBinding, ProxyDenial, ProxyHandle, Proxy as ProxySeam, Refusal } from '../types.js';

interface Live {
  handle: ProxyHandle;
  servers: net.Server[];
  sockets: Set<net.Socket>;
  denials: Map<string, ProxyDenial>;
  exitCbs: (() => void)[];
  /** v0.7: the names of the secrets it holds (values are never kept). */
  secretNames: Set<string>;
}

export class FakeProxy implements ProxySeam {
  readonly adapter = 'fake-proxy';
  readonly carriesModelRule = true;
  private readonly live = new Map<string, Live>();
  private refuseNext: Refusal[] | null = null;
  /**
   * Every `start`: the plan, the names of the secrets it got (values are never kept) and, v0.7,
   * the model binding's step IDs and route name (null without one).
   */
  readonly starts: {
    plan: EgressPlan;
    secretNames: string[];
    handle: ProxyHandle | null;
    /** v0.7: present only when a binding was given. */
    model?: { route: string; runId: string | null; stepId: string };
  }[] = [];
  /** Every `stop` call's handle ID, in order. */
  readonly stops: string[] = [];
  /** v0.7: every accepted `renew`: the handle ID and the renewed names (values are never kept). */
  readonly renewals: { id: string; secretNames: string[] }[] = [];
  /** Review fix S6: handles whose secrets were revoked (the lease ended), in order. */
  readonly revoked: string[] = [];

  /** The next `start` throws `ProxyRefused(refusals)`. */
  refuseNextStart(refusals: Refusal[]): void {
    this.refuseNext = refusals;
  }

  async start(plan: EgressPlan, secrets: Record<string, string>, model?: ModelBinding): Promise<ProxyHandle> {
    const record: FakeProxy['starts'][number] = {
      plan,
      secretNames: Object.keys(secrets).sort(),
      handle: null,
      ...(model ? { model: { route: model.route.name, runId: model.runId, stepId: model.stepId } } : {}),
    };
    this.starts.push(record);
    if (this.refuseNext) {
      const r = this.refuseNext;
      this.refuseNext = null;
      throw new ProxyRefused(r);
    }
    // v0.7 (inv-64, §5): a key rule never shares a run with a seat listener; a rule needs its binding.
    const refusals: Refusal[] = [];
    if (plan.model && plan.seat) refusals.push({ rule: EGRESS_PLAN_RULES.modelWithSeat, message: 'model and seat' });
    if (Boolean(plan.model) !== Boolean(model)) {
      refusals.push({ rule: EGRESS_PLAN_RULES.modelUnbound, message: 'model rule and binding go together' });
    }
    if (plan.model && !Object.hasOwn(secrets, plan.model.secretRef)) {
      refusals.push({ rule: EGRESS_PLAN_RULES.missingSecret, message: 'model.secretRef' });
    }
    if (refusals.length > 0) throw new ProxyRefused(refusals);
    const l: Live = {
      handle: { id: `fake-proxy-${randomUUID()}`, runId: plan.runId, sandbox: { url: '', caPem: '' }, seat: null },
      servers: [],
      sockets: new Set(),
      denials: new Map(),
      exitCbs: [],
      secretNames: new Set(Object.keys(secrets)),
    };
    l.handle.sandbox = { url: `http://127.0.0.1:${await this.listen(l)}`, caPem: '' };
    if (plan.seat) l.handle.seat = { url: `http://127.0.0.1:${await this.listen(l)}`, caPem: '' };
    this.live.set(l.handle.id, l);
    record.handle = l.handle;
    return l.handle;
  }

  private async listen(l: Live): Promise<number> {
    const server = net.createServer((s) => {
      l.sockets.add(s);
      s.on('close', () => l.sockets.delete(s));
      s.on('error', () => {});
      let head = '';
      s.on('data', (d: Buffer) => {
        if (head.includes('\r\n\r\n')) return;
        head += d.toString('latin1');
        if (!head.includes('\r\n\r\n') && head.length < 8192) return;
        const target = /^[A-Z]+ (\S+) HTTP\/1\.[01]\r\n/.exec(head)?.[1] ?? '';
        const dest = destination(target);
        if (dest) this.count(l, dest.host, dest.port, 1);
        s.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      });
    });
    l.servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    return (server.address() as AddressInfo).port;
  }

  private count(l: Live, host: string, port: number, n: number): void {
    const k = `${host}:${port}`;
    const d = l.denials.get(k) ?? { host, port, count: 0 };
    d.count += n;
    l.denials.set(k, d);
  }

  /** Adds `count` denials of `host:port` to a live proxy (scripted denials). */
  addDenial(h: ProxyHandle, host: string, port: number, count = 1): void {
    const l = this.live.get(h.id);
    if (l) this.count(l, host, port, count);
  }

  /** The proxy exits by itself: its listeners close and its `onExit` callbacks run once. */
  async crash(h: ProxyHandle): Promise<void> {
    const l = this.live.get(h.id);
    if (!l) return;
    this.live.delete(h.id);
    await close(l);
    for (const cb of l.exitCbs.splice(0)) cb();
  }

  /** v0.7: a renewed lease; only names this proxy holds, each a non-empty one-line value. */
  async renew(h: ProxyHandle, secrets: Record<string, string>): Promise<void> {
    const l = this.live.get(h.id);
    const names = Object.keys(secrets);
    const bad = names.filter(
      (n) => !l?.secretNames.has(n) || typeof secrets[n] !== 'string' || !/^[^\r\n\0]{1,4096}$/.test(secrets[n] ?? ''),
    );
    if (!l || names.length === 0 || bad.length > 0) {
      throw new ProxyRefused([{ rule: EGRESS_PLAN_RULES.missingSecret, message: 'renew: unknown or unusable secret' }]);
    }
    this.renewals.push({ id: h.id, secretNames: names.sort() });
  }

  /** Review fix S6: the lease ended; a renewal after it is refused. Idempotent. */
  async revoke(h: ProxyHandle): Promise<void> {
    if (!this.revoked.includes(h.id)) this.revoked.push(h.id);
    const l = this.live.get(h.id);
    if (l) l.secretNames.clear();
  }

  async stop(h: ProxyHandle): Promise<void> {
    this.stops.push(h.id);
    const l = this.live.get(h.id);
    if (!l) return;
    this.live.delete(h.id);
    l.exitCbs.length = 0;
    await close(l);
  }

  async list(runId?: string): Promise<ProxyHandle[]> {
    return [...this.live.values()].map((l) => l.handle).filter((h) => runId === undefined || h.runId === runId);
  }

  onExit(h: ProxyHandle, cb: () => void): void {
    this.live.get(h.id)?.exitCbs.push(cb);
  }

  async denials(h: ProxyHandle): Promise<ProxyDenial[]> {
    const l = this.live.get(h.id);
    return l ? [...l.denials.values()].map((d) => ({ ...d })) : [];
  }

  /** Stops every live proxy. */
  async cleanup(): Promise<void> {
    for (const l of [...this.live.values()]) await this.stop(l.handle);
  }
}

/** `host:port` of a CONNECT authority or an absolute-form URL; null for anything else. */
function destination(target: string): { host: string; port: number } | null {
  const m = /^\[?([^\]\s/]+?)\]?:(\d{1,5})$/.exec(target);
  if (m) return { host: (m[1] ?? '').toLowerCase(), port: Number(m[2]) };
  try {
    const u = new URL(target);
    return { host: u.hostname.toLowerCase(), port: Number(u.port || (u.protocol === 'https:' ? 443 : 80)) };
  } catch {
    return null;
  }
}

async function close(l: Live): Promise<void> {
  for (const s of l.sockets) s.destroy();
  await Promise.all(l.servers.map((s) => new Promise<void>((r) => s.close(() => r()))));
}
