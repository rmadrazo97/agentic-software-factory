// AU-16 (plan-autonomy §3 "Autopilot", §4.4, §4.5, §4.7): the service's half. Pure: a rule's
// `kinds`/`maxRisk` as the service reads a brief (the floor raises the model's risk), the merge
// gate's head time and refusal, and the gate itself on stubs (who may `/approve`, stale heads, fail
// closed). On the real store: an offered classification rides on the draft and logs
// `brief.classified`; not offered, triage is exactly as before (X-1); the preset accepts a low-risk
// brief by itself and leaves a high-risk one for a person.
import {
  type AutoAcceptRule,
  type Brief,
  type BriefBody,
  type DraftBrief,
  type EffectiveConfig,
  expandAutopilot,
  type ItemComment,
  type Run,
  type RunLogEntry,
  type WorkItem,
} from '@asf/api';
import type { Repo } from '@asf/seams';
import { FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { autoAcceptRuleFor, standingAccepts } from '../intake/auto-accept.js';
import { intakeModule } from '../intake/index.js';
import {
  caller,
  effectiveConfig,
  freshDatabase,
  hasDatabase,
  makeCtx,
  RecordingHttp,
  type TestCtx,
  type TestDb,
} from '../intake/testing/harness.js';
import { classifiedDraft, triageNext } from '../intake/triage.js';
import { renderUpdate } from '../items/updates.js';
import { withRiskRefusal } from '../review/auto-merge.js';
import { headSinceOf, type RiskGateDeps, riskGate } from './merge-gate.js';

const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Fix the footer typo',
  intent: 'The footer says "Copyrite"; it should say "Copyright".',
  acceptance: ['The footer says Copyright'],
  questions: [],
};
const RULE: AutoAcceptRule = { app: 'my-app', routes: ['direct'], requesters: ['owner'], expires: '2027-01-01' };
const NOW = new Date('2026-11-30T09:00:00Z');

function withPolicy(config: EffectiveConfig, more: Partial<EffectiveConfig['policy']>): EffectiveConfig {
  return { ...config, policy: { ...config.policy, ...more } };
}

type RuleItem = Parameters<typeof autoAcceptRuleFor>[0]['item'];
const ownerItem: RuleItem = {
  app: 'my-app',
  requestOrigin: 'owner',
  origin: 'person',
  eventKind: null,
  gated: false,
  raise: null,
  parentId: null,
};

describe('AU-16 autoAcceptRuleFor: the service’s floor decides, not the model alone', () => {
  const repo = fakeRepo();
  const base = effectiveConfig({ 'my-app': repo });
  const decide = (body: Partial<BriefBody>, rules: AutoAcceptRule[], over: Partial<EffectiveConfig['policy']> = {}) =>
    autoAcceptRuleFor({
      brief: { body: { ...BRIEF, ...body } } as Pick<Brief, 'body'>,
      item: ownerItem,
      config: withPolicy(base, { autoAccept: rules, ...over }),
      now: NOW,
    });
  const low = { ...RULE, maxRisk: 'low' as const };

  it('a low-risk bugfix is accepted by a maxRisk: low rule; the same rule without filters is AU-1', () => {
    expect(decide({ kind: 'bugfix', risk: 'low' }, [low])).toMatchObject({ index: 0 });
    expect(decide({}, [RULE])).toMatchObject({ index: 0 });
  });

  it('the model says low, the words say login: high, refused', () => {
    expect(decide({ kind: 'bugfix', risk: 'low', title: 'Fix the login redirect' }, [low])).toEqual({
      refused: 'no-matching-rule',
    });
  });

  it('a capped area raises it too; a feature the model calls low is medium', () => {
    const areas = [{ apps: null, paths: ['footer/**'], maxTier: 'full-review' }] as EffectiveConfig['policy']['areas'];
    expect(decide({ kind: 'bugfix', risk: 'low' }, [low], { areas })).toEqual({ refused: 'no-matching-rule' });
    expect(decide({ kind: 'feature', risk: 'low' }, [low])).toEqual({ refused: 'no-matching-rule' });
    expect(decide({ kind: 'feature', risk: 'low' }, [{ ...RULE, maxRisk: 'medium' }])).toMatchObject({ index: 0 });
  });

  it('unclassified never matches a filtered rule (fail closed)', () => {
    expect(decide({}, [low])).toEqual({ refused: 'no-matching-rule' });
    expect(decide({}, [{ ...RULE, kinds: ['bugfix'] }])).toEqual({ refused: 'no-matching-rule' });
  });
});

describe('AU-16 classifiedDraft (pure)', () => {
  it('none: the body untouched (same object, so the same hash)', () => {
    expect(classifiedDraft(BRIEF, null, null, 'my-app')).toEqual({ body: BRIEF, classified: null });
    expect(classifiedDraft(BRIEF, null, null, 'my-app').body).toBe(BRIEF);
  });
  it('classified: rides on the body; the floor and effective risk beside it, never below the model', () => {
    const d = classifiedDraft(
      { ...BRIEF, title: 'Rotate the API key' },
      { kind: 'maintenance', risk: 'medium' },
      null,
      'a',
    );
    expect(d.body).toMatchObject({ kind: 'maintenance', risk: 'medium' });
    expect(d.classified).toEqual({ floor: 'high', risk: 'high', classes: ['secrets'] });
    const h = classifiedDraft(BRIEF, { kind: 'bugfix', risk: 'high' }, null, 'a');
    expect(h.classified).toEqual({ floor: 'low', risk: 'high', classes: [] });
  });
});

describe('AU-16 merge gate pieces (pure)', () => {
  const run = { id: 'r1' } as Pick<Run, 'id'>;
  const row = (over: Partial<RunLogEntry>): RunLogEntry =>
    ({
      id: 1,
      at: new Date('2026-12-05T10:00:00Z'),
      runId: 'r1',
      event: 'publish.done',
      data: { commit: 'a'.repeat(40) },
      ...over,
    }) as RunLogEntry;

  it('headSinceOf: the publish.done row of exactly this run and head', () => {
    const rows = [
      row({}),
      row({ at: new Date('2026-12-05T11:00:00Z'), data: { commit: 'b'.repeat(40) } }),
      row({ runId: 'r2', data: { commit: 'c'.repeat(40) } }),
    ];
    expect(headSinceOf(rows, run, 'a'.repeat(40))).toEqual(new Date('2026-12-05T10:00:00Z'));
    expect(headSinceOf(rows, run, 'b'.repeat(40))).toEqual(new Date('2026-12-05T11:00:00Z'));
    expect(headSinceOf(rows, run, 'c'.repeat(40))).toBeNull();
    expect(headSinceOf(rows, run, 'd'.repeat(40))).toBeNull();
  });

  it('withRiskRefusal: off adds nothing; on adds risk once, in catalogue order', () => {
    expect(withRiskRefusal(['checks-not-green'], false)).toEqual(['checks-not-green']);
    expect(withRiskRefusal([], true)).toEqual(['risk']);
    expect(withRiskRefusal(['checks-not-green'], true)).toContain('risk');
    expect(withRiskRefusal(['checks-not-green'], true).filter((r) => r === 'risk')).toHaveLength(1);
  });
});

describe('AU-16 riskGate on stubs', () => {
  const OWNER_ID = 1001;
  const SHIP_ID = 2002;
  const BUILD_ID = 3003;
  const HEAD = 'a'.repeat(40);
  const PUBLISHED = new Date('2026-12-05T10:00:00Z');
  const repo = { owner: 'octocat', name: 'app' } as Repo;
  const run = { id: 'r1', briefId: 'b1', app: 'my-app', workItemId: 'w1' } as Run;
  const item = { id: 'w1', key: 'ASF-1', app: 'my-app', origin: 'person' } as unknown as WorkItem;

  function world(body: Partial<BriefBody> | null, limit: 'low' | 'medium' | 'high' | undefined) {
    const prTalk: ItemComment[] = [];
    const logged: { event: string; data: unknown }[] = [];
    const policy = { ...effectiveConfig({ 'my-app': repo }).policy };
    if (limit !== undefined) policy.autoMergeMaxRisk = limit;
    else delete policy.autoMergeMaxRisk;
    const config = { ...effectiveConfig({ 'my-app': repo }), policy } as EffectiveConfig;
    const d = {
      store: {
        getBrief: async () => (body === null ? null : { body: { ...BRIEF, ...body } }),
        listLog: async () => [
          { id: 1, at: PUBLISHED, runId: 'r1', event: 'publish.done', data: { commit: HEAD } } as RunLogEntry,
        ],
        appendLog: async (e: { event: string; data: unknown }) => void logged.push(e),
      },
      forge: { prComments: async (_r: Repo, _n: number, since: Date) => prTalk.filter((c) => c.createdAt >= since) },
      tracker: {},
      people: {
        levelOf: async (id: number) =>
          id === SHIP_ID
            ? { kind: 'level', level: 'ship' }
            : id === BUILD_ID
              ? { kind: 'level', level: 'build' }
              : { kind: 'none' },
      },
      config: { owner: { id: OWNER_ID, login: 'octocat' } },
      log: { warn: () => undefined, info: () => undefined, error: () => undefined },
    } as unknown as RiskGateDeps;
    let nextId = 1;
    const say = (author: ItemComment['author'], body: string, at = new Date('2026-12-05T10:05:00Z')) =>
      prTalk.push({ id: nextId++, author, createdAt: at, body, truncated: false } as ItemComment);
    const gate = (headSha = HEAD) =>
      riskGate(d, { run, item, pr: { number: 7, headSha, files: ['src/footer.tsx'] }, repo, config });
    return { gate, say, logged };
  }
  const person = (forgeId: number) => ({ forgeId, reason: 'user' }) as ItemComment['author'];

  it('no limit (switch absent): never holds, reads nothing', async () => {
    const w = world({ kind: 'feature', risk: 'high' }, undefined);
    expect(await w.gate()).toEqual({ hold: false, risk: null, approval: null });
  });

  it('within the limit: no hold, no approval needed', async () => {
    const g = await world({ kind: 'bugfix', risk: 'low' }, 'low').gate();
    expect(g.hold).toBe(false);
    expect(g.risk?.risk).toBe('low');
  });

  it('above the limit and no approval: held; unclassified is held too (fail closed)', async () => {
    expect((await world({ kind: 'feature', risk: 'high' }, 'low').gate()).hold).toBe(true);
    expect((await world({}, 'high').gate()).hold).toBe(true);
    expect((await world(null, 'high').gate()).hold).toBe(true);
  });

  it('the owner’s /approve of the current head lifts the hold, logged once', async () => {
    const w = world({ kind: 'feature', risk: 'high' }, 'low');
    w.say(person(OWNER_ID), '/approve');
    const g = await w.gate();
    expect(g).toMatchObject({ hold: false, approval: { approverId: OWNER_ID, source: 'pr' } });
    await w.gate();
    expect(w.logged.filter((e) => e.event === 'merge.approval')).toHaveLength(1);
    expect(w.logged[0]?.data).toMatchObject({ headSha: HEAD, risk: 'high', approverId: OWNER_ID, source: 'pr' });
  });

  it('a Ship member counts; Build, a non-member, a bot and any App (ours too) never do', async () => {
    const ship = world({ kind: 'feature', risk: 'high' }, 'low');
    ship.say(person(SHIP_ID), '/approve');
    expect((await ship.gate()).hold).toBe(false);
    const w = world({ kind: 'feature', risk: 'high' }, 'low');
    w.say(person(BUILD_ID), '/approve');
    w.say(person(4242), '/approve');
    w.say({ forgeId: null, reason: 'bot' } as ItemComment['author'], '/approve');
    w.say({ forgeId: null, reason: 'app' } as ItemComment['author'], '/approve');
    w.say(person(OWNER_ID), 'looks fine, /approve when ready');
    expect((await w.gate()).hold).toBe(true);
    expect(w.logged).toEqual([]);
  });

  it('a stale approval (before the head was published) does not count; a new head has no publish row yet', async () => {
    const w = world({ kind: 'feature', risk: 'high' }, 'low');
    w.say(person(OWNER_ID), '/approve', new Date('2026-12-05T09:59:00Z'));
    expect((await w.gate()).hold).toBe(true);
    const fresh = world({ kind: 'feature', risk: 'high' }, 'low');
    fresh.say(person(OWNER_ID), '/approve');
    expect((await fresh.gate('b'.repeat(40))).hold).toBe(true);
  });
});

describe('AU-16 issue comments say what happens next (fixed words)', () => {
  const picked = {
    kind: 'picked-up' as const,
    ref: 'v1',
    key: 'WEB-1',
    title: 'Fix the footer typo',
    route: 'direct' as const,
    questions: [] as string[],
    again: false,
    detail: null,
  };

  it('unclassified: as before (X-1)', () => {
    const s = renderUpdate(picked);
    expect(s).toContain('Next, someone approves the plan; then the work starts.');
    expect(s).not.toContain('Kind and risk');
  });

  it('low risk taken by a rule starts on its own; higher risk asks for one /accept', () => {
    const low = renderUpdate({ ...picked, risk: { line: 'bugfix, risk low', waits: false } });
    expect(low).toContain('This is low risk: the work starts on its own.');
    expect(low).toContain('- Kind and risk: bugfix, risk low');
    const high = renderUpdate({ ...picked, risk: { line: 'feature, risk high (sensitive: payments)', waits: true } });
    expect(high).toContain('needs one approval before the work starts: comment `/accept` here');
  });

  it('a finished change above the merge limit offers the /approve comment; any other does not', () => {
    const ready = {
      kind: 'hand-over' as const,
      ref: 'x',
      key: 'WEB-1',
      title: 'Fix it',
      why: 'ready' as const,
      text: 'Ready for you: approve it on GitHub',
      url: null,
      pr: null,
    };
    expect(renderUpdate(ready)).not.toContain('/approve');
    expect(renderUpdate({ ...ready, approve: true })).toContain('A comment `/approve` here');
  });
});

// ---- on the real store ----

describe.skipIf(!hasDatabase)('AU-16 classification through triage, and the preset at accept', () => {
  let db: TestDb;
  let t: TestCtx;
  let http: RecordingHttp;
  let base: EffectiveConfig;
  let forge: FakeForge;

  beforeAll(async () => {
    db = await freshDatabase('autopilot');
    forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'README.md': '# app\n' });
    base = effectiveConfig({ 'my-app': repo });
    t = makeCtx({ store: db.store, forge, config: base, controlRepo: repo });
    http = new RecordingHttp();
    intakeModule.register(t.ctx, http);
  });
  afterAll(async () => {
    await db?.drop();
    await forge?.cleanup();
  });

  async function triaged(structured: unknown, offered: boolean) {
    const { key } = await http.call('request', { app: 'my-app', text: 'Fix it' }, caller());
    t.steps.push({
      result: { ok: true, turns: 1, permissionDenials: 0, structured },
      ...(offered ? { classificationOffered: true as const } : {}),
    });
    expect(await triageNext(t.ctx)).toBe(key);
    const item = await db.store.getWorkItemByKey(key);
    if (!item) throw new Error('no item');
    const brief = await db.store.getLatestBrief(item.id);
    const rows = await db.store.listLog({ workItemId: item.id, limit: 1000 });
    return { key, item, brief, rows };
  }

  it('X-1: not offered, a plain draft has no kind or risk and logs no classification', async () => {
    t.state.config = base;
    const { brief, rows } = await triaged(BRIEF, false);
    expect(brief?.body).not.toHaveProperty('kind');
    expect(brief?.body).not.toHaveProperty('risk');
    expect(rows.some((r) => r.event === 'brief.classified')).toBe(false);
  });

  it('X-1: not offered, a `kind` field fails the item as any extra field does today', async () => {
    t.state.config = base;
    const { key } = await http.call('request', { app: 'my-app', text: 'Fix it' }, caller());
    t.steps.push({
      result: { ok: true, turns: 1, permissionDenials: 0, structured: { ...BRIEF, kind: 'bugfix', risk: 'low' } },
    });
    expect(await triageNext(t.ctx)).toBe(key);
    const item = await db.store.getWorkItemByKey(key);
    expect([item?.state, item?.reason]).toEqual(['failed', 'harness']);
  });

  it('offered: the classification rides on the draft; brief.classified logs the floor (never lower)', async () => {
    t.state.config = withPolicy(base, { autoMergeMaxRisk: 'low' });
    const { brief, rows } = await triaged(
      { ...BRIEF, title: 'Fix the password reset email', kind: 'bugfix', risk: 'low' },
      true,
    );
    expect(brief?.body).toMatchObject({ kind: 'bugfix', risk: 'low' });
    const row = rows.find((r) => r.event === 'brief.classified');
    expect(row?.data).toMatchObject({
      kind: 'bugfix',
      modelRisk: 'low',
      floor: 'high',
      risk: 'high',
      classes: ['auth'],
    });
  });

  it('offered but missing or invalid: the draft is kept unclassified (it then waits for a person)', async () => {
    t.state.config = withPolicy(base, { autoMergeMaxRisk: 'low' });
    const { brief, rows } = await triaged({ ...BRIEF, kind: 'chore', risk: 'low' }, true);
    expect(brief).not.toBeNull();
    expect(brief?.body).not.toHaveProperty('kind');
    expect(rows.some((r) => r.event === 'brief.classified')).toBe(false);
  });

  // R-L (owner call): medium starts on its own too (its merge waits for `/approve`); high waits.
  it('the preset accepts a low- and a medium-risk brief by itself and leaves a high-risk one for a person', async () => {
    const policy = expandAutopilot(
      { autopilot: true },
      { apps: ['my-app'], scheduleLanes: [], alertLanes: [], securityPack: false },
    ).spec;
    t.state.config = withPolicy(base, {
      autoAccept: policy.autoAccept,
      acceptFromTracker: policy.acceptFromTracker,
      autoMergeMaxRisk: policy.autoMergeMaxRisk,
    });
    const lowRisk = await triaged({ ...BRIEF, kind: 'bugfix', risk: 'low' }, true);
    // A feature is at least medium (the floor), whatever the model said.
    const mediumRisk = await triaged({ ...BRIEF, kind: 'feature', risk: 'low' }, true);
    const highRisk = await triaged(
      { ...BRIEF, title: 'Change the billing page copy', kind: 'small-feature', risk: 'low' },
      true,
    );
    const out = await standingAccepts(t.ctx);
    expect(out.byRule).toContain(lowRisk.key);
    expect(out.byRule).toContain(mediumRisk.key);
    expect(out.byRule).not.toContain(highRisk.key);
    expect(await db.store.listRuns({ workItemId: lowRisk.item.id })).toHaveLength(1);
    expect(await db.store.listRuns({ workItemId: mediumRisk.item.id })).toHaveLength(1);
    expect(await db.store.listRuns({ workItemId: highRisk.item.id })).toHaveLength(0);
    // The medium one's merge waits for one approval: above the preset's merge limit (low).
    expect(policy.autoMergeMaxRisk).toBe('low');
  });
});
