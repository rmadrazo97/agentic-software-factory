// V6-8 on Postgres: `collect` over a real store (`addDenials`, V6-1): the run's total, one
// `egress.denied` row per new pair, and no second row when the same pair is denied again.
import { randomBytes } from 'node:crypto';
import { briefSha256, type DraftBrief, mask, ownerActor, type Store } from '@asf/api';
import type { ProxyDenial, ProxyHandle, Proxy as ProxySeam } from '@asf/seams';
import { migrate, openStore } from '@asf/store';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../context.js';
import { createEgress } from './index.js';

const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');

function urlFor(database: string): string {
  const url = new URL(baseUrl ?? '');
  url.pathname = `/${database}`;
  return url.toString();
}

async function admin(sql: string): Promise<void> {
  const c = new pg.Client({ connectionString: urlFor('postgres') });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

const OWNER = { login: 'owner', id: 1001 };
const ACTOR = ownerActor(OWNER.id, 'cli');
const BRIEF: DraftBrief = { route: 'direct', title: 'x', intent: 'y', acceptance: ['z'], questions: [] };

describe.skipIf(!baseUrl)('collect on Postgres', () => {
  const name = `asf_v68_${randomBytes(5).toString('hex')}`;
  let store: Store;
  let runId: string;
  let denials: ProxyDenial[] = [];

  beforeAll(async () => {
    await admin(`CREATE DATABASE ${name}`);
    await migrate({ databaseUrl: urlFor(name) });
    store = await openStore({ databaseUrl: urlFor(name), poolMax: 4 });
    const item = await store.createWorkItem({
      app: 'my-app',
      requesterId: OWNER.id,
      requesterLogin: OWNER.login,
      maskedRequestText: 'x',
      textExpiresAt: new Date(Date.now() + 86_400_000),
      actor: ACTOR,
    });
    const draft = await store.insertDraftBrief({
      workItemId: item.id,
      body: BRIEF,
      sha256: briefSha256(BRIEF),
      expiresAt: new Date(Date.now() + 86_400_000),
      actor: 'service',
    });
    const { run } = await store.acceptBrief({
      briefId: draft.id,
      version: draft.version,
      sha256: draft.sha256,
      acceptedBy: OWNER.id,
      at: new Date(),
      run: {
        workItemId: item.id,
        app: 'my-app',
        lane: 'development',
        agent: 'core:implementer',
        route: 'seat',
        spendNote: 'seat, uncounted',
        isolationDelivered: 'vm',
        egressDelivered: 'package-mirrors',
        harnessType: 'claude-code',
        harnessVersion: '2.1.332',
        modelTier: 'tier/coding-mid',
        modelId: 'claude-model-mid',
        factoryCommit: 'c'.repeat(40),
        appCommit: 'd'.repeat(40),
        branch: 'factory/x-pending',
      },
      actor: ACTOR,
    });
    runId = run.id;
  }, 60_000);

  afterAll(async () => {
    await store?.close().catch(() => undefined);
    await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  });

  it('stores totals and one egress.denied row per new pair', async () => {
    const proxy: ProxySeam = {
      adapter: 'scripted',
      start: async () => {
        throw new Error('unused');
      },
      stop: async () => {},
      list: async () => [],
      onExit: () => {},
      denials: async () => denials.map((d) => ({ ...d })),
    };
    const egress = createEgress({
      proxy,
      store,
      mask,
      log: { info() {}, warn() {}, error() {} },
      config: { postgres: { url: 'postgresql:///asf' } },
    } as unknown as Pick<ServiceContext, 'proxy' | 'store' | 'mask' | 'log' | 'config'>);
    const h: ProxyHandle = { id: 'px-1', runId, sandbox: { url: 'http://127.0.0.1:1', caPem: '' }, seat: null };

    denials = [
      { host: 'unlisted.example', port: 443, count: 1 },
      { host: '169.254.169.254', port: 80, count: 1 },
      { host: '127.0.0.1', port: 7461, count: 1 },
    ];
    await egress.collect(h, runId);
    denials = [
      { host: 'unlisted.example', port: 443, count: 4 },
      { host: '169.254.169.254', port: 80, count: 1 },
      { host: '127.0.0.1', port: 7461, count: 1 },
    ];
    await egress.collect(h, runId);

    expect((await store.getRun(runId))?.egressDenied).toBe(6);
    const rows = (await store.listLog({ runId })).filter((e) => e.event === 'egress.denied');
    expect(rows.map((r) => r.data).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual([
      { host: '127.0.0.1', port: 7461, internal: true },
      { host: '169.254.169.254', port: 80, internal: true },
      { host: 'unlisted.example', port: 443, internal: false },
    ]);
  });
});
