// v0.6 (V6-10): the sandbox fields in `status`, `config` and the digest. Acceptance: no post holds
// a denied host name; denied egress is only ever a count. The config block's hosts are counts too.
import { type ActionOutput, ConfigViewSchema, type DigestView, DigestViewSchema, INJECTION_MODE } from '@asf/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { startDoor } from './door.js';
import { createNotifier } from './notifier.js';
import * as t from './templates.js';
import { FakeSlack, ownerMessage, PIN } from './testing/fake-slack.js';
import {
  configView,
  digestView,
  factoryStatus,
  itemStatus,
  memoryLogger,
  needsYou,
  openItem,
  RUN_ID,
  rawLogger,
  T0,
} from './testing/fixtures.js';
import { createStubApi, type StubApi } from './testing/stub-api.js';

/** A destination a hostile run chose: it must reach no post. */
const DENIED_HOST = 'exfil-canary-5d1e.example.net';
const MIRROR_HOST = 'mirror-canary.example.org';
const ALLOWED_HOST = 'allowed-canary.example.com';

type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;
type Sandbox = NonNullable<ActionOutput<'config'>['sandbox']>;

const SANDBOX: Sandbox = {
  adapter: 'e2b',
  delivers: { isolation: 'vm', egress: 'package-mirrors' },
  containment: 'candidate-a',
  lane: { isolation: 'vm', egress: 'package-mirrors', allowHosts: [ALLOWED_HOST] },
  mirrors: [
    { host: MIRROR_HOST, readOnly: true },
    { host: 'pypi.org', readOnly: false },
  ],
  injection: INJECTION_MODE,
};

function run(over: Partial<NonNullable<ItemStatus['run']>> = {}): NonNullable<ItemStatus['run']> {
  return {
    id: RUN_ID,
    state: 'running',
    waitKind: null,
    reason: null,
    branch: 'factory/ASF-41-0b0d7a52',
    prNumber: null,
    prUrl: null,
    tier: null,
    fixSteps: 0,
    turns: 3,
    harnessVersion: '2.1.0',
    modelId: 'claude-sonnet-x',
    createdAt: T0,
    elapsedMs: 1000,
    ...over,
  };
}

/** Scenario (bc): three denials, one row each in the run log (the item status carries them). */
function deniedItem(): ItemStatus {
  const events = [DENIED_HOST, '169.254.169.254', 'service.internal'].map((host, n) => ({
    id: n + 1,
    at: T0,
    event: 'egress.denied' as const,
    decision: 'refused' as const,
    reason: null,
    actor: 'service',
    runId: RUN_ID,
    stepId: null,
    data: { host, port: n === 0 ? 443 : 80, internal: n > 0 },
  }));
  return itemStatus({
    item: { key: 'ASF-41', state: 'running', title: 'Add a flag', deniedEgress: 3 },
    run: run({ isolation: 'vm', egress: 'package-mirrors', containment: 'candidate-a', deniedEgress: 3 }),
    events,
    lastLogId: 3,
  });
}

describe('status: the sandbox line', () => {
  it('scenario (bc): isolation, egress, containment and denied egress 3; never a denied host', () => {
    const out = t.itemStatus(deniedItem());
    expect(out).toContain('isolation vm · egress package-mirrors · containment candidate-a · denied egress 3');
    expect(out).not.toContain(DENIED_HOST);
    expect(out).not.toContain('169.254');
    expect(out).not.toContain('service.internal');
  });

  it('the item copy when the run carries none; nothing from an older service', () => {
    const copy = itemStatus({
      item: { isolation: 'vm', egress: 'none', containment: 'candidate-a', deniedEgress: 0 },
      run: run(),
    });
    expect(t.itemStatus(copy)).toContain('isolation vm · egress none · containment candidate-a · denied egress 0');
    expect(t.itemStatus(itemStatus({ run: run() }))).not.toContain('egress');
    expect(t.sandboxText({ isolation: null, egress: null, containment: 'candidate-a', deniedEgress: 0 })).toBe(
      'isolation not delivered yet · containment candidate-a · denied egress 0',
    );
  });

  it('the open-items list shows a count only when there is one', () => {
    const out = t.factoryStatus(
      factoryStatus({
        items: [
          openItem({ key: 'ASF-41', state: 'running', runState: 'running', title: 'Add a flag', deniedEgress: 3 }),
          openItem({ key: 'ASF-42', state: 'running', runState: 'running', title: 'Docs', deniedEgress: 0 }),
        ],
      }),
      new Date(T0),
    );
    expect(out).toContain('• ASF-41 running · run running · denied egress 3 · “Add a flag”');
    expect(out).toContain('• ASF-42 running · run running · “Docs”');
  });

  it('scenario (bd): isolation-unavailable is posted with its fixed note', () => {
    const out = t.stateChanged({
      key: 'ASF-43',
      state: 'failed',
      runState: 'failed',
      waitKind: null,
      reason: 'isolation-unavailable',
      tier: null,
      prNumber: null,
      prUrl: null,
    });
    expect(out).toBe(
      'ASF-43 → failed · run failed · reason isolation-unavailable (no microVM isolation on this host; nothing started)',
    );
    expect(t.itemStatus(itemStatus({ item: { state: 'failed', reason: 'proxy-lost' } }))).toContain(
      "reason proxy-lost (the run's egress proxy stopped and the restarts ran out)",
    );
  });
});

describe('the door: `status <key>` and `config` post no denied or configured host', () => {
  let slack: FakeSlack;
  let stub: StubApi;
  beforeEach(async () => {
    slack = new FakeSlack();
    stub = createStubApi();
    stub.on('status', () => deniedItem());
    stub.on('config', () => ({ ...configView(), sandbox: SANDBOX }));
    await startDoor({ port: slack, api: stub.client(), pin: PIN, logger: rawLogger() });
  });

  it('status ASF-41', async () => {
    await slack.deliver(ownerMessage('status ASF-41'));
    expect(slack.posts).toHaveLength(1);
    expect(slack.posts[0]).toContain('denied egress 3');
    for (const host of [DENIED_HOST, '169.254.169.254', 'service.internal']) {
      expect(slack.posts[0]).not.toContain(host);
    }
  });

  it('config: the sandbox block as codes and counts', async () => {
    expect(ConfigViewSchema.safeParse({ ...configView(), sandbox: SANDBOX }).success).toBe(true);
    await slack.deliver(ownerMessage('config'));
    const post = slack.posts[0] ?? '';
    expect(post).toContain(
      'Sandbox e2b · delivers vm, egress package-mirrors · containment candidate-a · lane vm, egress package-mirrors, 1 allowed host · 2 mirrors (1 read-only) · injection off',
    );
    expect(post).not.toContain(MIRROR_HOST);
    expect(post).not.toContain(ALLOWED_HOST);
  });
});

describe('config: the sandbox block', () => {
  it('none configured, no lane, no mirror, an older service', () => {
    expect(t.sandboxConfig(null)).toBe('Sandbox: none configured; no run starts (isolation-unavailable).');
    expect(t.sandboxConfig({ ...SANDBOX, lane: null, mirrors: [] })).toBe(
      'Sandbox e2b · delivers vm, egress package-mirrors · containment candidate-a · no lane sandbox applied · 0 mirrors · injection off',
    );
    expect(t.sandboxConfig(undefined)).toBe('');
    expect(t.config(configView())).not.toContain('Sandbox');
  });
});

describe('notifier: a new denial is not a notice', () => {
  it('a growing denied count posts nothing; a state change posts no count and no host', async () => {
    const stub = createStubApi();
    const posts: string[] = [];
    let items = [openItem({ key: 'ASF-41', state: 'running', runState: 'running', deniedEgress: 0 })];
    stub.on('needsYou', () => needsYou([]));
    stub.on('status', () => factoryStatus({ items }));
    const n = createNotifier({
      api: stub.client(),
      post: async (p) => {
        posts.push(p);
        return true;
      },
      logger: memoryLogger(),
    });
    await n.tick();
    posts.length = 0;
    items = [openItem({ key: 'ASF-41', state: 'running', runState: 'running', deniedEgress: 3 })];
    await n.tick();
    expect(posts).toEqual([]);
    items = [openItem({ key: 'ASF-41', state: 'failed', runState: 'failed', reason: 'proxy-lost', deniedEgress: 3 })];
    await n.tick();
    expect(posts).toEqual([
      "ASF-41 → failed · run failed · reason proxy-lost (the run's egress proxy stopped and the restarts ran out)",
    ]);
  });
});

describe('digest: denied egress as counts', () => {
  const v: DigestView = digestView({ deniedEgress: { total: 5, internal: 2, runs: 1 } });

  it('the fixture is a valid DigestView', () => {
    expect(DigestViewSchema.safeParse(v).success).toBe(true);
  });

  it('requests, of them internal, runs; none; absent from an older service', () => {
    expect(t.digest(v)).toContain('\nDenied egress: 5 requests · 2 to an internal address · in 1 run\n');
    expect(t.deniedDigest({ total: 0, internal: 0, runs: 0 })).toBe('Denied egress: none');
    expect(t.digest(digestView())).not.toContain('Denied egress');
  });

  it('the Monday post carries the same line', async () => {
    expect(t.weeklyDigest(v)).toContain('Denied egress: 5 requests');
  });
});
