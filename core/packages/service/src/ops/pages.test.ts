// inv-83's page half and inv-84's structural half (plan-v0.8 §7): every page goes to both
// destinations, one down never stops the other, and each try is a `page.sent` row; pages come only
// from rows written after the run was stopped (the export's own `ERROR` rules); the webhooks are
// write-only (POST, no redirect, the answer never read); `DeployConfig` holds one organisation and,
// of ours, only the write-only page webhook.
import {
  AcceptDeployConfigSchema,
  ChatDeployConfigSchema,
  ClientSecretSchema,
  DeployAskConfigSchema,
  DeployDumpSchema,
  DeployImageSchema,
  type DeployLaunchFields,
  DeployListenSchema,
  DeployPagesSchema,
  DeployTrackerSchema,
  DepWatchConfigSchema,
  type LogEntryInput,
  PAGE_KINDS,
  PresidioRedactorConfigSchema,
  RunCredentialSchema,
  TokenSecretSchema,
} from '@asf/api';
import { describe, expect, it } from 'vitest';
import { createPager, createPageWatcher, PAGE_REPEAT_MS, pageKindOf, pageText } from './pages.js';
import { FakeOpsStore, silentLog } from './testing/fake-ops-store.js';

const OURS = 'https://hooks.ours.example';
const CLIENT = 'https://chat.client.example';
const pages = DeployPagesSchema.parse({ ours: { url: `${OURS}/asf/acme` }, client: { url: `${CLIENT}/hook` } });

interface Call {
  url: string;
  init: RequestInit;
  read: () => boolean;
  cancelled: () => boolean;
}

function fakeFetch(answer: (url: string) => number | 'throw') {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    let read = false;
    let cancelled = false;
    calls.push({ url, init: init ?? {}, read: () => read, cancelled: () => cancelled });
    const a = answer(url);
    if (a === 'throw') throw new TypeError('fetch failed');
    const body = new ReadableStream(
      {
        pull(c) {
          read = true;
          c.enqueue(new TextEncoder().encode('{"please":"read me"}'));
          c.close();
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    return new Response(body, { status: a });
  }) as typeof fetch;
  return { f, calls };
}

const T = new Date('2026-12-01T03:00:00Z');

function row(event: LogEntryInput['event'], data: unknown, decision: LogEntryInput['decision'] = 'failed') {
  return {
    event,
    data,
    decision,
    workItemId: null,
    runId: null,
    stepId: null,
    reason: null,
    actor: 'service',
  } as LogEntryInput;
}

describe('inv-83: every page goes to both destinations', () => {
  it('both up: one POST each, fixed text, no redirect, the answer never read; two ok rows', async () => {
    const store = new FakeOpsStore(() => T);
    const { f, calls } = fakeFetch(() => 200);
    const pager = createPager({ pages, store, now: () => T, log: silentLog, fetch: f });
    expect(await pager.page('isolation.unavailable')).toEqual({ ours: true, client: true });
    expect(calls.map((c) => c.url).sort()).toEqual([`${CLIENT}/hook`, `${OURS}/asf/acme`]);
    for (const c of calls) {
      expect(c.init.method).toBe('POST');
      expect(c.init.redirect).toBe('error');
      expect(JSON.parse(String(c.init.body))).toEqual({
        text: pageText('isolation.unavailable', T),
        kind: 'isolation.unavailable',
        at: T.toISOString(),
      });
      expect(c.read()).toBe(false);
      expect(c.cancelled()).toBe(true);
    }
    expect(store.events('page.sent').map((r) => [r.data, r.decision])).toEqual([
      [{ kind: 'isolation.unavailable', destination: 'ours', ok: true }, 'ok'],
      [{ kind: 'isolation.unavailable', destination: 'client', ok: true }, 'ok'],
    ]);
  });

  it('one destination down (error, 5xx, unreachable): the other still gets it, each recorded', async () => {
    for (const down of [503, 'throw'] as const) {
      for (const which of [OURS, CLIENT]) {
        const store = new FakeOpsStore(() => T);
        const { f, calls } = fakeFetch((u) => (u.startsWith(which) ? down : 200));
        const r = await createPager({ pages, store, now: () => T, log: silentLog, fetch: f }).page('tamper.signal');
        expect(calls).toHaveLength(2);
        expect(r).toEqual({ ours: which !== OURS, client: which !== CLIENT });
        expect(store.events('page.sent').map((x) => x.data.ok)).toEqual([which !== OURS, which !== CLIENT]);
      }
    }
  });

  it('a hanging destination times out alone', async () => {
    const store = new FakeOpsStore(() => T);
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).startsWith(OURS)) {
        return new Promise<Response>((_, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('t'))));
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    const r = await createPager({ pages, store, now: () => T, log: silentLog, fetch: f, timeoutMs: 50 }).page(
      'export.failed',
    );
    expect(r).toEqual({ ours: false, client: true });
  });

  it('a secret webhook URL comes from its file, only on the named origin; no config: both rows fail', async () => {
    const withFile = DeployPagesSchema.parse({
      ours: { url: OURS, file: '/run/secrets/ours' },
      client: { url: CLIENT, file: '/run/secrets/client' },
    });
    const secrets: Record<string, string> = {
      '/run/secrets/ours': `${OURS}/T000/B000/s3cr3t\n`,
      '/run/secrets/client': 'https://elsewhere.example/hook',
    };
    const store = new FakeOpsStore(() => T);
    const { f, calls } = fakeFetch(() => 200);
    const r = await createPager({
      pages: withFile,
      store,
      now: () => T,
      log: silentLog,
      fetch: f,
      readSecret: async (p) => Buffer.from(secrets[p] ?? ''),
    }).page('patch.stale', { component: 'image', ageDays: 15 });
    expect(calls.map((c) => c.url)).toEqual([`${OURS}/T000/B000/s3cr3t`]);
    expect(r).toEqual({ ours: true, client: false });
    // The secret never reaches a row.
    expect(JSON.stringify(store.log)).not.toContain('s3cr3t');

    const none = new FakeOpsStore(() => T);
    const nf = fakeFetch(() => 200);
    expect(
      await createPager({ pages: undefined, store: none, now: () => T, log: silentLog, fetch: nf.f }).page(
        'tamper.signal',
      ),
    ).toEqual({ ours: false, client: false });
    expect(nf.calls).toEqual([]);
    expect(none.events('page.sent').map((x) => x.data)).toEqual([
      { kind: 'tamper.signal', destination: 'ours', ok: false },
      { kind: 'tamper.signal', destination: 'client', ok: false },
    ]);
  });

  it('the text holds the kind, the time and numbers only', () => {
    expect(pageText('patch.stale', T, { component: 'image', ageDays: 15 })).toBe(
      'Factory page: patch.stale (image, offered 15 days ago) at 2026-12-01T03:00:00Z.',
    );
    for (const k of PAGE_KINDS) expect(pageText(k, T)).toMatch(/^Factory page: [a-z.]+ /);
  });
});

describe('inv-83: pages come from rows written after the run was stopped', () => {
  it('classifies by the export rules: the three ERROR cases and patch.stale, nothing else', () => {
    const k = (e: LogEntryInput['event'], data: unknown) => pageKindOf(row(e, data) as never);
    expect(k('run.start_refused', { check: 'sandbox-refused' })).toBe('isolation.unavailable');
    expect(k('run.start_refused', { check: 'paused' })).toBeNull();
    expect(k('sandbox.reaped', { kind: 'proxy' })).toBe('tamper.signal');
    expect(k('proxy.lost', {})).toBe('tamper.signal');
    expect(k('export.failed', { rows: 3, status: 'network' })).toBe('export.failed');
    expect(k('patch.stale', { component: 'image', ageDays: 14 })).toBe('patch.stale');
    expect(k('egress.denied', { host: 'x.example', port: 443, internal: false })).toBeNull();
    expect(k('kill_switch', { scope: 'app', app: 'shop', killLive: true })).toBeNull();
    expect(k('operator.access', { kind: 'unreadable', at: '2026-12-01T03:00:00Z' })).toBeNull();
  });

  it('the watcher starts at the export cursor, pages each new paging row once, and holds repeats', async () => {
    let now = T;
    const store = new FakeOpsStore(() => now);
    await store.appendLog(row('proxy.lost', {}));
    store.exportCursor = 1;
    const sent: string[] = [];
    const pager = {
      async page(kind: (typeof PAGE_KINDS)[number]) {
        sent.push(kind);
        return { ours: true, client: true };
      },
    };
    const w = createPageWatcher({ store, pager, now: () => now, log: silentLog });
    await store.appendLog(row('run.start_refused', { check: 'sandbox-refused', rules: [] }, 'refused'));
    await store.appendLog(row('config.applied', { commit: 'a'.repeat(40) }, 'info'));
    expect(await w.tick()).toBe(1);
    expect(sent).toEqual(['isolation.unavailable']);
    expect(await w.tick()).toBe(0);
    await store.appendLog(row('run.start_refused', { check: 'sandbox-refused', rules: [] }, 'refused'));
    expect(await w.tick()).toBe(0);
    now = new Date(T.getTime() + PAGE_REPEAT_MS + 1);
    await store.appendLog(row('run.start_refused', { check: 'sandbox-refused', rules: [] }, 'refused'));
    await store.appendLog(row('patch.stale', { component: 'image', ageDays: 20 }, 'info'));
    expect(await w.tick()).toBe(2);
    expect(sent).toEqual(['isolation.unavailable', 'isolation.unavailable', 'patch.stale']);
  });
});

describe('inv-84 structural: one organisation, and of ours only a write-only webhook', () => {
  // v0.8 agentic defence (plan-v0.8-security §4): `hooks` (a listener, never an endpoint the service
  // reads) and `depWatch`; v1.x (V1x design §3): `accept`, `schedules`, `ask`, `chat`, `redactor`.
  // Each absent by default. `accept.url` is the accept page's own origin (where people reach it),
  // not an endpoint the service reads.
  const FIELDS = [
    'organisation',
    'credentials',
    'dump',
    'pages',
    'tracker',
    'listen',
    'channel',
    'image',
    'hooks',
    'depWatch',
    'accept',
    'schedules',
    'ask',
    'chat',
    'redactor',
  ] as const;
  // Compile-time: every DeployLaunchFields key is listed here, and no other.
  type Missing = Exclude<keyof DeployLaunchFields, (typeof FIELDS)[number]>;
  const exhaustive: [Missing] extends [never] ? true : false = true;

  it('the v0.8 deploy fields: one organisation string; the URLs are storage the client names and the two page webhooks', () => {
    expect(exhaustive).toBe(true);
    const org: DeployLaunchFields['organisation'] = 'acme';
    expect(typeof org).toBe('string');
    // Every field of every v0.8 schema, and which of them is a URL.
    const urls = (shape: Record<string, unknown>) => Object.keys(shape).filter((k) => /url|endpoint/i.test(k));
    expect(urls(DeployDumpSchema.shape)).toEqual(['endpoint']);
    expect(Object.keys(DeployPagesSchema.shape).sort()).toEqual(['client', 'ours']);
    expect(urls(RunCredentialSchema.shape)).toEqual([]);
    expect(urls(TokenSecretSchema.shape)).toEqual([]);
    expect(urls(DepWatchConfigSchema.shape)).toEqual([]);
    expect(urls(ClientSecretSchema.shape)).toEqual([]);
    expect(urls(AcceptDeployConfigSchema.shape)).toEqual(['url']);
    expect(urls(DeployAskConfigSchema.shape)).toEqual([]);
    expect(urls(DeployTrackerSchema.shape)).toEqual([]);
    expect(urls(DeployListenSchema.shape)).toEqual([]);
    expect(urls(DeployImageSchema.shape)).toEqual([]);
    // v1.x wave 2 and 3: the team door names IDs and registry names only; the redactor's two URLs
    // are the operator's own Presidio on the internal network (PRS-3), never a third party's.
    expect(urls(ChatDeployConfigSchema.shape)).toEqual([]);
    expect(urls(PresidioRedactorConfigSchema.shape)).toEqual(['url', 'anonymizerUrl']);
    // One `ours` destination, never a list (one per client).
    expect(DeployPagesSchema.safeParse({ ours: [{ url: OURS }], client: { url: CLIENT } }).success).toBe(false);
    expect(
      DeployPagesSchema.safeParse({ ours: { url: 'http://hooks.ours.example' }, client: { url: CLIENT } }).success,
    ).toBe(false);
  });
});
