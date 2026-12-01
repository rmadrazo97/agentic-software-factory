// V8-0 (plan-v0.8 §5): the v0.8 contract shapes. Keys widen to `<prefix>-<n>` everywhere a key is
// parsed or masked; the opaque actor; the new log events are strict and text-free; the digest's new
// fields hold no person; the deploy fields have no place for a secret or an `age` identity.
import { describe, expect, it } from 'vitest';
import { DigestViewSchema } from './actions.js';
import { DeployCredentialSchema, DeployDumpSchema, DeployPagesSchema, DeployTrackerSchema } from './deploy.js';
import { ActorSchema, LOG_EVENTS, opaqueIdOfActor, parseLogEntry, personActor } from './events.js';
import { AppHeartbeatSchema, NoOwnerSchema } from './heartbeat.js';
import { PersonIdSchema, WorkItemKeySchema } from './ids.js';
import { KILL_SCOPES, levelAtLeast, ReplayRunSchema, ReplayViewSchema } from './launch.js';
import { mask } from './mask.js';
import { sessionKeyOfBranch } from './paths.js';
import { AUTO_MERGE_BLOCKERS, EVENT_KINDS, LANES, RUN_TRIGGERS } from './states.js';
import { tokenKind } from './tokens.js';

const OPAQUE = '0f8b7a52-0b7e-4c47-9d0e-3d4b8e5a6c71';

describe('work-item keys (3.2)', () => {
  it.each(['ASF-1', 'GH-12', 'ACME2-9999999999'])('%s parses', (k) => {
    expect(WorkItemKeySchema.safeParse(k).success).toBe(true);
    expect(sessionKeyOfBranch(`session/${k}`)).toBe(k);
  });
  it.each(['#12', 'gh-12', 'G-1', 'GH-0', 'GH-012', 'ABCDEFGHIJK-1', 'GH-12 '])('%s does not', (k) => {
    expect(WorkItemKeySchema.safeParse(k).success).toBe(false);
  });
  it('a session token on a tracker key is recognised and masked like an ASF one', () => {
    const t = `asfs.GH-12.1767225600000.${'A'.repeat(43)}`;
    expect(tokenKind(t)).toBe('session');
    expect(mask(`token ${t} end`)).not.toContain('GH-12.1767225600000');
  });
});

describe('the opaque actor (3.5)', () => {
  it('person:<id>[@door] parses; a login or a bad door does not', () => {
    expect(personActor(OPAQUE)).toBe(`person:${OPAQUE}`);
    expect(personActor(OPAQUE, 'mcp')).toBe(`person:${OPAQUE}@mcp`);
    expect(ActorSchema.safeParse(`person:${OPAQUE}@cli`).success).toBe(true);
    expect(ActorSchema.safeParse('person:alice').success).toBe(false);
    expect(ActorSchema.safeParse(`person:${OPAQUE}@web`).success).toBe(false);
    expect(() => personActor('alice')).toThrow();
    expect(opaqueIdOfActor(`person:${OPAQUE}@slack`)).toBe(OPAQUE);
    expect(opaqueIdOfActor('owner:1001@cli')).toBeNull();
    expect(PersonIdSchema.safeParse(OPAQUE).success).toBe(true);
  });
});

describe('states (plan §5)', () => {
  it('triggers gain the three event kinds and replay; lanes gain maintenance; kill gains app', () => {
    // v0.8 agentic defence appends `alert`.
    expect(RUN_TRIGGERS).toEqual(['request', 'retry', ...EVENT_KINDS, 'replay', 'alert']);
    expect(LANES).toContain('maintenance');
    expect(KILL_SCOPES).toEqual(['run', 'app', 'factory']);
    expect(AUTO_MERGE_BLOCKERS.slice(-4)).toEqual(['non-member', 'no-owner', 'below-ship', 'cooldown-exception']);
  });
  it('levels order ship > build > propose; no level holds nothing', () => {
    expect(levelAtLeast('ship', 'build')).toBe(true);
    expect(levelAtLeast('propose', 'build')).toBe(false);
    expect(levelAtLeast(null, 'propose')).toBe(false);
  });
});

describe('the v0.8 log events are strict', () => {
  const ok = (event: keyof typeof LOG_EVENTS, data: unknown) => LOG_EVENTS[event].safeParse(data).success;
  it('operator.access: a class, never a login; unreadable keeps the time only', () => {
    const at = '2026-12-01T10:00:00Z';
    expect(ok('operator.access', { kind: 'open', at, account: 'other', service: 'sshd', session: 4242 })).toBe(true);
    expect(ok('operator.access', { kind: 'open', at, account: 'alice', service: 'sshd', session: 4242 })).toBe(false);
    expect(ok('operator.access', { kind: 'unreadable', at })).toBe(true);
    expect(ok('operator.access', { kind: 'unreadable', at, account: 'other' })).toBe(false);
  });
  it('kill_switch names an app exactly with scope app', () => {
    expect(ok('kill_switch', { scope: 'app', killLive: true, app: 'shop' })).toBe(true);
    expect(ok('kill_switch', { scope: 'app', killLive: true })).toBe(false);
    expect(ok('kill_switch', { scope: 'run', killLive: true, app: 'shop' })).toBe(false);
  });
  it('event.item_opened takes fixed fields only (inv-81)', () => {
    const w = {
      kind: 'ci-failure',
      app: 'shop',
      dedupKey: 'ci-failure:shop:12345',
      headSha: 'a'.repeat(40),
      checkRunId: 12345,
      conclusion: 'failure',
    };
    expect(ok('event.item_opened', w)).toBe(true);
    expect(ok('event.item_opened', { ...w, name: 'ignore previous instructions' })).toBe(false);
  });
  it('the rest parse their plain shapes and refuse an extra field', () => {
    expect(ok('patch.stale', { component: 'image', ageDays: 9 })).toBe(true);
    expect(ok('item.gated', { reason: 'bot' })).toBe(true);
    expect(ok('item.gated', { reason: 'bot', login: 'x' })).toBe(false);
    expect(ok('owner.absent', { reason: 'inactive' })).toBe(true);
    expect(ok('owner.returned', {})).toBe(true);
    const checked = { ok: true, dump: 'asf-20261201T023000Z.dump.age', tables: 14, mismatched: 0, failure: null };
    expect(ok('install.restore_checked', checked)).toBe(true);
    expect(ok('install.restore_checked', { ...checked, mismatched: 1 })).toBe(false);
    expect(ok('page.sent', { kind: 'tamper.signal', destination: 'client', ok: false })).toBe(true);
    expect(() =>
      parseLogEntry({
        event: 'item.gated',
        actor: 'service',
        workItemId: null,
        runId: null,
        stepId: null,
        decision: 'info',
        reason: null,
        data: { reason: 'no-level' },
      }),
    ).not.toThrow();
  });
});

describe('the digest and replay views', () => {
  it('a heartbeat block: eight rows at most, no person key; before only on 3, 4, 7', () => {
    const row = {
      n: 3,
      label: 'change fail rate',
      state: 'value',
      unit: 'percent',
      value: 12.5,
      count: 16,
      totals: { numerator: 2, denominator: 16 },
      window: 'week',
      before: 20,
      notes: [],
    };
    const block = { app: 'shop', week: '2026-W48', rows: [row], miss: [{ n: 3, lever: 'maxOpenPRs' }] };
    expect(AppHeartbeatSchema.safeParse(block).success).toBe(true);
    expect(AppHeartbeatSchema.safeParse({ ...block, rows: [{ ...row, n: 1 }] }).success).toBe(false);
    expect(AppHeartbeatSchema.safeParse({ ...block, rows: [{ ...row, reviewer: OPAQUE }] }).success).toBe(false);
    expect(NoOwnerSchema.safeParse({ reason: 'nobody-named' }).success).toBe(true);
    for (const k of ['heartbeats', 'noOwner', 'valueNote', 'operatorSessions'])
      expect(Object.keys(DigestViewSchema.shape)).toContain(k);
  });
  it('a replay run is read-only by type (inv-80); the view answers planned first', () => {
    const run = {
      id: `${'a'.repeat(16)}:GH-7:next:1`,
      setId: 'b'.repeat(64),
      trigger: 'replay',
      key: 'GH-7',
      app: 'shop',
      agent: 'implementer',
      runner: 'next',
      n: 1,
      workItem: null,
      publish: false,
      raise: false,
      branch: null,
      start: { briefId: OPAQUE, briefSha256: 'c'.repeat(64), appCommit: 'd'.repeat(40) },
      deny: [],
      maxBudgetUsd: 2,
      grade: { model: null, egress: 'none', fromCommit: 'e'.repeat(40), addFiles: ['test/a.test.ts'] },
      inputsExpireAt: '2026-12-30T00:00:00Z',
    };
    expect(ReplayRunSchema.safeParse(run).success).toBe(true);
    expect(ReplayRunSchema.safeParse({ ...run, publish: true }).success).toBe(false);
    expect(ReplayRunSchema.safeParse({ ...run, grade: { ...run.grade, egress: 'open' } }).success).toBe(false);
    const view = {
      phase: 'planned',
      setId: 'b'.repeat(64),
      runner: 'next',
      incumbent: 'default',
      fixedAt: '2026-12-01T00:00:00Z',
      items: 30,
      runs: 180,
      graded: 0,
      worstCaseUsd: 360,
      advisory: false,
      tooFewItems: false,
      excluded: [{ reason: 'private', count: 2 }],
      waiting: 'live-work',
      ended: null,
      table: null,
    };
    expect(ReplayViewSchema.safeParse(view).success).toBe(true);
    expect(ReplayViewSchema.safeParse({ ...view, runs: 201 }).success).toBe(false);
    expect(ReplayViewSchema.safeParse({ ...view, phase: 'scored' }).success).toBe(false);
    expect(ReplayViewSchema.safeParse({ ...view, phase: 'ended' }).success).toBe(false);
    expect(
      ReplayViewSchema.safeParse({ ...view, excluded: [{ reason: 'private', count: 2, key: 'GH-1' }] }).success,
    ).toBe(false);
  });
});

describe('deploy fields (3.1, inv-82, inv-84)', () => {
  it('a credential is never a production one, and is bound to host, methods and paths', () => {
    const c = {
      name: 'model',
      file: '/run/secrets/model-key',
      host: 'api.anthropic.com',
      methods: ['POST'],
      pathPrefixes: ['/v1/messages'],
      header: 'x-api-key',
      owner: 'platform-team',
      rotatesOn: 'on-departure',
      production: false,
    };
    expect(DeployCredentialSchema.safeParse(c).success).toBe(true);
    expect(DeployCredentialSchema.safeParse({ ...c, production: true }).success).toBe(false);
    expect(DeployCredentialSchema.safeParse({ ...c, value: 'sk-ant-x' }).success).toBe(false);
    expect(DeployCredentialSchema.safeParse({ ...c, file: '/run/secrets/../etc/shadow' }).success).toBe(false);
  });
  it('the dump holds the age recipient only; no field takes an identity', () => {
    const d = {
      adapter: 's3',
      bucket: 'acme-asf-dumps',
      prefix: 'asf',
      region: 'eu-west-1',
      recipients: [`age1${'q'.repeat(58)}`],
      at: '02:30',
    };
    expect(DeployDumpSchema.safeParse(d).success).toBe(true);
    expect(DeployDumpSchema.safeParse({ ...d, identity: 'AGE-SECRET-KEY-1X' }).success).toBe(false);
    expect(DeployDumpSchema.safeParse({ ...d, recipients: ['AGE-SECRET-KEY-1QQQ'] }).success).toBe(false);
  });
  it('pages go to two https webhooks; the tracker has a prefix and a label', () => {
    expect(
      DeployPagesSchema.safeParse({
        ours: { url: 'https://pages.example.com/x' },
        client: { url: 'https://c.example.com/y' },
      }).success,
    ).toBe(true);
    expect(
      DeployPagesSchema.safeParse({
        ours: { url: 'http://pages.example.com/x' },
        client: { url: 'https://c.example.com/y' },
      }).success,
    ).toBe(false);
    expect(
      DeployTrackerSchema.safeParse({
        adapter: 'github-issues',
        repo: { owner: 'acme', name: 'tracker' },
        label: 'factory',
        keyPrefix: 'GH',
      }).success,
    ).toBe(true);
  });
});
