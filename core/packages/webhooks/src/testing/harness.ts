// Test helpers: fixtures, signed deliveries, an intake wired to fakes, and bodies that record how
// much of them was read. Test code only (dependency-cruiser's `testing/` rule).
import { readFileSync } from 'node:fs';
import { FakeClock, RecordingTelemetry } from '@asf/seams/fakes';
import type { CapNotice, DeliveryLedger, WakeUp } from '../contract.js';
import { createHookIntake, type HookIntake, type HookIntakeOptions, type InboundDelivery } from '../intake.js';
import { MemoryDeliveryLedger } from '../ledger.js';
import { signAlert, signGithub } from '../verify.js';

export const GH_SECRET = 'gh-test-secret-0123456789abcdef-0123456789abcdef';
export const ALERT_SECRET = 'alert-test-secret-fedcba9876543210-fedcba9876543210';
export const OTHER_SECRET = 'other-test-secret-00112233445566778899aabbccddeeff';

export const ALERT_FIELDS = {
  alert_id: { kind: 'id', required: true },
  service: { kind: 'id', required: true },
  commit: { kind: 'hex' },
  error_rate: { kind: 'number' },
  count: { kind: 'number' },
  firing: { kind: 'bool', required: true },
} as const;

/** v0.8 agentic defence: a token-auth log-watch source (the six fixed fields filled in by default). */
export const LOGS_SOURCE = {
  name: 'shop-logs',
  kind: 'alert',
  auth: 'token',
  secret: 'hooks.shop-logs',
  app: 'shop',
  lane: 'log-watch',
} as const;
export const LOGS_TOKEN = 'b7c1e0f4a9d2c3b4a5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c';

export function baseConfig(
  over: { github?: Record<string, unknown>; alert?: Record<string, unknown>; logs?: Record<string, unknown> } = {},
) {
  return {
    listen: { host: '127.0.0.1', port: 8790 },
    sources: [
      { name: 'github', kind: 'github', secret: 'hooks.github', ...over.github },
      {
        name: 'sensor',
        kind: 'alert',
        secret: 'hooks.sensor',
        app: 'shop',
        lane: 'sensor',
        fields: ALERT_FIELDS,
        ...over.alert,
      },
      {
        name: 'other',
        kind: 'alert',
        secret: 'hooks.other',
        app: 'shop',
        lane: 'other',
        fields: { alert_id: { kind: 'id' } },
      },
      ...(over.logs ? [{ ...LOGS_SOURCE, ...over.logs }] : []),
    ],
  };
}

export const REGISTRY: Record<string, string> = {
  'hooks.github': GH_SECRET,
  'hooks.sensor': ALERT_SECRET,
  'hooks.other': OTHER_SECRET,
  'hooks.shop-logs': LOGS_TOKEN,
};

export function fixture(path: string): Buffer {
  return readFileSync(new URL(`../../fixtures/${path}`, import.meta.url));
}

export interface GithubCase {
  file: string;
  event: string;
  delivery: string;
  expect: { outcome: string; lookup?: { repositoryId?: number; number?: number } };
}

export function githubCases(): GithubCase[] {
  return (JSON.parse(fixture('github/cases.json').toString('utf8')) as { cases: GithubCase[] }).cases;
}

/** A body that counts the bytes pulled from it and whether it was closed early. */
export class TrackedBody implements AsyncIterable<Uint8Array> {
  pulled = 0;
  returned = false;
  constructor(
    private readonly chunks: Uint8Array[],
    private readonly opts: { endless?: boolean; failAfter?: number; delayMs?: number } = {},
  ) {}
  static of(buf: Uint8Array | string, chunkSize = 1024): TrackedBody {
    const b = typeof buf === 'string' ? Buffer.from(buf, 'utf8') : Buffer.from(buf);
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < b.length; i += chunkSize) chunks.push(b.subarray(i, i + chunkSize));
    return new TrackedBody(chunks);
  }
  [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
    let i = 0;
    return {
      next: async () => {
        if (this.opts.delayMs) await new Promise((r) => setTimeout(r, this.opts.delayMs));
        if (this.opts.failAfter !== undefined && i >= this.opts.failAfter) throw new Error('socket hang up');
        if (this.opts.endless) {
          // Never yields: a sender that opened the body and went quiet.
          return new Promise<IteratorResult<Uint8Array>>(() => {});
        }
        const c = this.chunks[i++];
        if (!c) return { done: true, value: undefined };
        this.pulled += c.length;
        return { done: false, value: c };
      },
      return: async () => {
        this.returned = true;
        return { done: true, value: undefined };
      },
    };
  }
}

export function githubDelivery(i: {
  body: Buffer;
  event: string;
  delivery: string;
  secret?: string;
  source?: string;
  headers?: Record<string, string | undefined>;
  bodyIter?: AsyncIterable<Uint8Array>;
  method?: string;
}): InboundDelivery & { tracked: TrackedBody } {
  const tracked = TrackedBody.of(i.body);
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'content-length': String(i.body.length),
    'user-agent': 'GitHub-Hookshot/7c1a2b3',
    'x-github-event': i.event,
    'x-github-delivery': i.delivery,
    'x-github-hook-id': '470000001',
    'x-hub-signature-256': signGithub(i.secret ?? GH_SECRET, i.body),
  };
  for (const [k, v] of Object.entries(i.headers ?? {})) {
    if (v === undefined) delete headers[k];
    else headers[k] = v;
  }
  return {
    method: i.method ?? 'POST',
    source: i.source ?? 'github',
    headers,
    body: i.bodyIter ?? tracked,
    tracked,
  };
}

export function alertDelivery(i: {
  body: Buffer | string;
  delivery: string;
  timestamp: number;
  source?: string;
  signAs?: string;
  secret?: string;
  headers?: Record<string, string | undefined>;
}): InboundDelivery & { tracked: TrackedBody } {
  const body = typeof i.body === 'string' ? Buffer.from(i.body, 'utf8') : i.body;
  const tracked = TrackedBody.of(body);
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'content-length': String(body.length),
    ...signAlert(i.secret ?? ALERT_SECRET, {
      source: i.signAs ?? i.source ?? 'sensor',
      timestamp: i.timestamp,
      deliveryId: i.delivery,
      body,
    }),
  };
  for (const [k, v] of Object.entries(i.headers ?? {})) {
    if (v === undefined) delete headers[k];
    else headers[k] = v;
  }
  return { method: 'POST', source: i.source ?? 'sensor', headers, body: tracked, tracked };
}

/** Records every claim so tests can assert that only IDs and digests reach the ledger. */
export class RecordingLedger implements DeliveryLedger {
  readonly claims: { source: string; keys: readonly string[]; expiresAt: Date }[] = [];
  readonly releases: { source: string; keys: readonly string[] }[] = [];
  constructor(
    private readonly inner: DeliveryLedger & { release?(source: string, keys: readonly string[]): Promise<void> },
  ) {}
  claim(source: string, keys: readonly string[], expiresAt: Date) {
    this.claims.push({ source, keys, expiresAt });
    return this.inner.claim(source, keys, expiresAt);
  }
  async release(source: string, keys: readonly string[]): Promise<void> {
    this.releases.push({ source, keys });
    await this.inner.release?.(source, keys);
  }
}

export interface Rig {
  intake: HookIntake;
  wakes: WakeUp[];
  notices: CapNotice[];
  telemetry: RecordingTelemetry;
  clock: FakeClock;
  ledger: RecordingLedger;
  resolved: string[];
}

export async function rig(over: Partial<HookIntakeOptions> & { config?: unknown } = {}): Promise<Rig> {
  const clock = (over.clock as FakeClock | undefined) ?? new FakeClock('2026-11-30T10:30:00Z');
  const telemetry = new RecordingTelemetry();
  const ledger = new RecordingLedger(over.ledger ?? new MemoryDeliveryLedger({ clock }));
  const wakes: WakeUp[] = [];
  const notices: CapNotice[] = [];
  const resolved: string[] = [];
  const intake = await createHookIntake({
    secrets: async (n) => {
      resolved.push(n);
      return REGISTRY[n];
    },
    onWake: (w) => {
      wakes.push(w);
    },
    onCapNotice: (n) => {
      notices.push(n);
    },
    telemetry,
    ...over,
    clock,
    ledger,
    config: 'config' in over ? over.config : baseConfig(),
  });
  if (!intake) throw new Error('rig: hooks are off');
  return { intake, wakes, notices, telemetry, clock, ledger, resolved };
}

export function tamperEvents(t: RecordingTelemetry) {
  return t.calls.flatMap((c) => (c.kind === 'event' && c.a.event === 'tamper.signal' ? [c.a] : []));
}

export function nowSeconds(clock: FakeClock): number {
  return Math.floor(clock.now().getTime() / 1000);
}

/** A log-watch alert as a monitoring tool sends it: one Bearer header and the JSON body. */
export function tokenDelivery(i: {
  body: Buffer | string | Record<string, unknown>;
  token?: string | null;
  authorization?: string;
  source?: string;
  method?: string;
  contentType?: string;
  headers?: Record<string, string | undefined>;
}): InboundDelivery & { tracked: TrackedBody } {
  const raw = typeof i.body === 'string' || Buffer.isBuffer(i.body) ? i.body : JSON.stringify(i.body);
  const body = typeof raw === 'string' ? Buffer.from(raw, 'utf8') : raw;
  const tracked = TrackedBody.of(body);
  const headers: Record<string, string> = {
    'content-type': i.contentType ?? 'application/json',
    'content-length': String(body.length),
  };
  const token = i.token === undefined ? LOGS_TOKEN : i.token;
  if (i.authorization !== undefined) headers.authorization = i.authorization;
  else if (token !== null) headers.authorization = `Bearer ${token}`;
  for (const [k, v] of Object.entries(i.headers ?? {})) {
    if (v === undefined) delete headers[k];
    else headers[k] = v;
  }
  return { method: i.method ?? 'POST', source: i.source ?? 'shop-logs', headers, body: tracked, tracked };
}

/** A well-formed log-watch body for `shop`. */
export function logAlert(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    app: 'shop',
    rule: 'login-failures',
    severity: 'high',
    count: 412,
    window: 300,
    alert_id: 'mon-17-1796000000',
    ...over,
  };
}
