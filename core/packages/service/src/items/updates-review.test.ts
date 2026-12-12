// Whole-release review fixes (agent Q) on the status comments, pure and on stubs:
// - Q-M1: `/approve` is offered only where it can ship the change; otherwise one plain line says
//   why a person must and that they approve and merge it on GitHub (the link).
// - Q-M2: a review wait the service ends by itself (an auto-merge candidate within the risk limit)
//   posts no "needs you"; a later refusal only a person clears posts it (same ref).
// - Q-M6: "stuck, needs you" when the review agent gives up on a head (under `agent-reviewed`) or
//   asks for changes past the fix budget; fixed text, the link, one thing to do.
// - Q-L: the start mark (no backlog on the first switch-on), and the status diagram in `detailed`.
// Second review fixes (agent T): T-Ma one review comment per run and head (a stale `/approve`),
// T-L1 no second comment beside "stuck", T-L2 the tier report not written yet, T-L3 a conflict with
// conflict fixes off, T-L4 `/approve` and `/accept` only where they work, T-L5 an unreadable acceptor.
import type { Brief, EffectiveConfig, Run, RunLogEntry, TrackerUpdateStore, WorkItem } from '@asf/api';
import type { Pr } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { REVIEW_AGENT_TRIES } from '../review/agent-tries.js';
import { approveReplyText, PERSON_WHY_LINES, personWhyOfRefusals } from '../review/merge-path.js';
import { followUpWaitLine } from './follow-up-parent.js';
import {
  type BriefReader,
  claimKindOf,
  postTrackerUpdates,
  renderUpdate,
  reviewRef,
  START_GRACE_MS,
  startMarkOf,
  TIER_REPORT_GRACE_MS,
  type Update,
  type UpdatesDeps,
  updateOf,
} from './updates.js';

const RUN_ID = '00000000-0000-4000-8000-0000000000aa';
const HEAD = 'a'.repeat(40);
const ITEM = {
  id: '00000000-0000-4000-8000-000000000001',
  key: 'WEB-1',
  app: 'web',
  requesterId: 1001,
  state: 'in_review',
  route: 'direct',
  reason: null,
  parentId: null,
  trackerId: '200001',
  gated: false,
  eventKind: null,
} as unknown as WorkItem;
const LOWEST = { tier: 'approve-merge', wouldAutoMerge: true, autoMergeBlockers: [] };
const RUN = {
  id: RUN_ID,
  workItemId: ITEM.id,
  app: 'web',
  briefId: 'b1',
  prNumber: 7,
  headSha: HEAD,
  state: 'waiting',
  waitKind: 'review',
  ...LOWEST,
} as unknown as Run;
const URL = 'https://github.com/o/web/pull/7';

type Policy = Partial<EffectiveConfig['policy']>;
function config(policy: Policy): EffectiveConfig {
  return {
    apps: { web: { repo: { owner: 'o', name: 'web' } } },
    policy: { apps: { web: { triggers: ['request'], reviews: 'optional' } }, ...policy },
  } as unknown as EffectiveConfig;
}
const LOW_RISK: Policy = { autoMerge: { mode: 'low-risk' } as EffectiveConfig['policy']['autoMerge'] };
const AGENT_REVIEWED: Policy = {
  autoMerge: { mode: 'agent-reviewed' } as EffectiveConfig['policy']['autoMerge'],
  reviewAgent: { fixOn: ['high', 'medium'] },
};

function brief(risk?: 'low' | 'high'): Brief {
  return {
    id: 'b1',
    body: {
      title: 'Fix the footer',
      intent: 'Typo',
      acceptance: ['Spelled right'],
      questions: [],
      kind: 'bugfix',
      risk,
    },
  } as unknown as Brief;
}

function deps(o: {
  config: EffectiveConfig;
  run?: Partial<Run>;
  risk?: 'low' | 'high';
  log?: RunLogEntry[];
  // T-L3: the pull request as the forge reads it now (absent: no forge).
  pr?: Partial<Pr>;
  now?: Date;
}) {
  const run = { ...RUN, ...o.run } as Run;
  const created = {
    id: 1,
    event: 'run.created',
    data: { startFrom: 'base' },
    runId: RUN_ID,
    workItemId: ITEM.id,
  } as unknown as RunLogEntry;
  return {
    tracker: { keyPrefix: 'GH' },
    store: {
      itemRef: async () => null,
      getRun: async () => run,
      getBrief: async () => brief(o.risk),
      listLog: async () => [created, ...(o.log ?? [])],
    },
    factory: { current: () => o.config },
    config: { owner: { id: 1001, login: 'owner' }, deploy: { tracker: { updates: 'brief' } } },
    clock: { now: () => o.now ?? new Date() },
    ...(o.pr ? { forge: { getPR: async () => ({ state: 'open', mergeable: true, ...o.pr }) } } : {}),
    log: { info() {}, warn() {} },
  } as unknown as UpdatesDeps;
}
const reader: BriefReader = { byId: async () => brief('low'), latest: async () => brief('low') };

const reviewWait = {
  id: 10,
  event: 'run.transition',
  data: { from: 'waiting', to: 'waiting', waitKind: 'review' },
  runId: RUN_ID,
  workItemId: ITEM.id,
} as unknown as RunLogEntry;

function refused(refusals: string[], id = 20): RunLogEntry {
  return {
    id,
    event: 'merge.auto',
    data: { mode: 'low-risk', merged: false, headSha: HEAD, refusals, blockers: [], mergeSha: null },
    runId: RUN_ID,
    workItemId: ITEM.id,
  } as unknown as RunLogEntry;
}

function agentRow(
  id: number,
  data: Partial<{ verdict: string | null; high: number; low: number; fix: boolean }>,
): RunLogEntry {
  return {
    id,
    event: 'review.agent',
    data: { headSha: HEAD, verdict: null, high: 0, medium: 0, low: 0, posted: false, fix: false, ...data },
    runId: RUN_ID,
    workItemId: ITEM.id,
  } as unknown as RunLogEntry;
}

const lead = (s: string) => s.split('\n')[0];

describe('Q-M2: a review wait the service ends by itself posts no "needs you"', () => {
  it('an auto-merge candidate (low-risk switch, review-optional, lowest tier), no risk limit: nothing', async () => {
    expect(await updateOf(deps({ config: config(LOW_RISK) }), reviewWait, ITEM, 'brief', reader)).toBeNull();
  });

  it('a candidate within the risk limit: nothing; above it: the /approve hint (Q-M1)', async () => {
    const limited = config({ ...LOW_RISK, autoMergeMaxRisk: 'low' });
    expect(await updateOf(deps({ config: limited, risk: 'low' }), reviewWait, ITEM, 'brief', reader)).toBeNull();
    const u = await updateOf(deps({ config: limited, risk: 'high' }), reviewWait, ITEM, 'brief', reader);
    expect(u).toMatchObject({
      kind: 'needs-you',
      ref: `review:${RUN_ID}:${HEAD.slice(0, 12)}`,
      approve: true,
      url: URL,
    });
    expect(u).not.toHaveProperty('person');
    expect(renderUpdate(u as Update)).toContain('needs one approval to ship: Fix the footer. Comment `/approve`');
  });

  it('the review agent has not decided yet under agent-reviewed: nothing at the wait', async () => {
    expect(await updateOf(deps({ config: config(AGENT_REVIEWED) }), reviewWait, ITEM, 'brief', reader)).toBeNull();
  });

  it('a later refusal only a person clears posts it then, with the same ref (one per head)', async () => {
    const d = deps({ config: config(LOW_RISK) });
    const u = await updateOf(d, refused(['check-weakening']), ITEM, 'brief', reader);
    expect(u).toMatchObject({
      kind: 'needs-you',
      ref: `review:${RUN_ID}:${HEAD.slice(0, 12)}`,
      person: 'check-weakening',
      url: URL,
    });
    expect(claimKindOf(u as Update)).toBe('needs-you');
  });

  it('a refusal that may clear by itself posts nothing (CI, a moved head, a read that failed, a conflict)', async () => {
    const d = deps({ config: config(LOW_RISK) });
    for (const r of [['checks-not-green'], ['head-moved'], ['data-unavailable'], ['not-mergeable'], ['killed']]) {
      expect(await updateOf(d, refused(r), ITEM, 'brief', reader)).toBeNull();
    }
    expect(
      await updateOf(
        d,
        { ...refused([]), data: { ...refused([]).data, merged: true } } as RunLogEntry,
        ITEM,
        'brief',
        reader,
      ),
    ).toBeNull();
  });

  it('agent-review-missing is a person’s only when the agent asked for changes on that head', async () => {
    const waiting = deps({ config: config(AGENT_REVIEWED) });
    expect(await updateOf(waiting, refused(['agent-review-missing'], 30), ITEM, 'brief', reader)).toBeNull();
    const asked = deps({ config: config(AGENT_REVIEWED), log: [agentRow(25, { verdict: 'request-changes' })] });
    expect(await updateOf(asked, refused(['agent-review-missing'], 30), ITEM, 'brief', reader)).toMatchObject({
      person: 'agent-changes',
    });
  });

  it('`risk` alone after the wait: the /approve hint', async () => {
    const d = deps({ config: config({ ...LOW_RISK, autoMergeMaxRisk: 'low' }) });
    expect(await updateOf(d, refused(['risk']), ITEM, 'brief', reader)).toMatchObject({ approve: true });
  });

  it('a stale row says nothing: the run merged, is back on CI, or has a new head', async () => {
    const limited = config({ autoMergeMaxRisk: 'low' });
    const merged = deps({ config: limited, risk: 'high', run: { state: 'done' } as Partial<Run> });
    expect(await updateOf(merged, reviewWait, ITEM, 'brief', reader)).toBeNull();
    expect(await updateOf(merged, refused(['protected-path']), ITEM, 'brief', reader)).toBeNull();
    const onCi = deps({ config: limited, risk: 'high', run: { waitKind: 'ci', tier: null } as Partial<Run> });
    expect(await updateOf(onCi, reviewWait, ITEM, 'brief', reader)).toBeNull();
    const pushed = deps({ config: limited, run: { headSha: 'b'.repeat(40) } });
    expect(await updateOf(pushed, refused(['protected-path']), ITEM, 'brief', reader)).toBeNull();
  });
});

describe('Q-M1: /approve only where it can ship the change; else why, and GitHub', () => {
  const above = (p: Policy, run: Partial<Run> = {}, item: WorkItem = ITEM) =>
    updateOf(
      deps({ config: config({ autoMergeMaxRisk: 'low', ...p }), risk: 'high', run }),
      reviewWait,
      item,
      'brief',
      reader,
    );

  it('auto-merge off: a person approves and merges it on GitHub (no /approve)', async () => {
    const u = (await above({})) as Update;
    expect(u).toMatchObject({ kind: 'needs-you', person: 'manual' });
    expect(u).not.toHaveProperty('approve');
    const s = renderUpdate(u);
    expect(lead(s)).toBe('This is ready and needs a person to approve and merge it: Fix the footer.');
    expect(s).toContain(`Why: ${PERSON_WHY_LINES.manual}. Approve and merge the pull request on GitHub: ${URL}`);
    expect(s).not.toContain('/approve');
    expect(s).toMatch(/\n\n<details><summary>Details<\/summary>\n\n- Item: `WEB-1`/);
  });

  it('not the lowest tier, a repo that requires reviews, onboarding: each names its reason', async () => {
    expect(await above(LOW_RISK, { tier: 'full-review', wouldAutoMerge: false } as Partial<Run>)).toMatchObject({
      person: 'not-lowest-tier',
    });
    const required = config({ ...LOW_RISK, autoMergeMaxRisk: 'low' });
    (required.policy.apps as Record<string, { reviews: string }>).web = { reviews: 'required' } as never;
    expect(await updateOf(deps({ config: required, risk: 'high' }), reviewWait, ITEM, 'brief', reader)).toMatchObject({
      person: 'reviews-required',
    });
    expect(await above(LOW_RISK, {}, { ...ITEM, route: 'onboard' } as WorkItem)).toMatchObject({
      person: 'never-auto',
    });
  });

  it('a run that builds on unmerged work (session head) is a person’s', async () => {
    const d = deps({ config: config({ ...LOW_RISK, autoMergeMaxRisk: 'low' }), risk: 'high' });
    (d.store as unknown as { listLog: () => Promise<RunLogEntry[]> }).listLog = async () =>
      [
        { id: 1, event: 'run.created', data: { startFrom: 'session-head' }, runId: RUN_ID, workItemId: ITEM.id },
      ] as unknown as RunLogEntry[];
    expect(await updateOf(d, reviewWait, ITEM, 'brief', reader)).toMatchObject({ person: 'builds-on-other-work' });
  });

  it('other waits keep their line (answer, accept, level)', async () => {
    const answer = { ...reviewWait, data: { ...reviewWait.data, waitKind: 'answer' } } as RunLogEntry;
    const u = await updateOf(deps({ config: config(LOW_RISK) }), answer, ITEM, 'brief', reader);
    expect(lead(renderUpdate(u as Update))).toBe('This needs someone before it can go on: Fix the footer.');
  });

  it('the reply to an /approve that cannot act: fixed words and the link', () => {
    expect(approveReplyText('reviews-required', URL)).toBe(
      `\`/approve\` cannot ship this change: ${PERSON_WHY_LINES['reviews-required']}. A person approves and merges the pull request on GitHub: ${URL}`,
    );
    expect(approveReplyText('manual', null)).toMatch(/on GitHub$/);
  });

  it('refusals: person-only reasons, by priority; transient ones and risk alone: none', () => {
    expect(personWhyOfRefusals(['risk', 'protected-path'], false)).toBe('protected-path');
    expect(personWhyOfRefusals(['branch-rules'], false)).toBe('reviews-required');
    expect(personWhyOfRefusals(['report-blocked'], false)).toBe('blocked');
    expect(personWhyOfRefusals(['risk'], false)).toBeNull();
    expect(personWhyOfRefusals(['agent-review-missing'], false)).toBeNull();
    expect(personWhyOfRefusals(['agent-review-missing'], true)).toBe('agent-changes');
  });
});

describe('Q-M6: stuck, needs you', () => {
  it(`the agent gave up (${REVIEW_AGENT_TRIES} tries, no verdict) under agent-reviewed: one stuck comment`, async () => {
    const tries = [agentRow(30, {}), agentRow(31, {})];
    const d = deps({ config: config(AGENT_REVIEWED), log: tries });
    // The first try alone is not giving up (the agent is tried once more).
    expect(await updateOf(d, tries[0] as RunLogEntry, ITEM, 'brief', reader)).toBeNull();
    const u = await updateOf(d, tries[1] as RunLogEntry, ITEM, 'brief', reader);
    expect(u).toEqual({
      kind: 'stuck',
      ref: `stuck:${RUN_ID}:${HEAD.slice(0, 12)}`,
      key: 'WEB-1',
      title: 'Fix the footer',
      why: 'agent-failed',
      url: URL,
    });
    expect(claimKindOf(u as Update)).toBe('needs-you');
    const s = renderUpdate(u as Update);
    expect(lead(s)).toBe('This is stuck and needs you: Fix the footer.');
    expect(s).toContain('Why: the review agent could not review this version of the change (it was tried twice).');
    expect(s).toContain(`Review the pull request yourself and merge it on GitHub: ${URL}`);
    expect(`stuck:${RUN_ID}:${HEAD.slice(0, 12)}`).toMatch(/^[a-z0-9][a-z0-9:-]{0,63}$/);
  });

  it('under low-risk a missing verdict holds nothing: no stuck comment', async () => {
    const tries = [agentRow(30, {}), agentRow(31, {})];
    const d = deps({ config: config({ ...LOW_RISK, reviewAgent: { fixOn: ['high'] } }), log: tries });
    expect(await updateOf(d, tries[1] as RunLogEntry, ITEM, 'brief', reader)).toBeNull();
  });

  it('a request for changes past the fix budget is stuck (any mode); a fix that started is not', async () => {
    const past = agentRow(40, { verdict: 'request-changes', high: 1, fix: false });
    const d = deps({ config: config({ ...LOW_RISK, reviewAgent: { fixOn: ['high'] } }), log: [past] });
    const u = await updateOf(d, past, ITEM, 'brief', reader);
    expect(u).toMatchObject({ kind: 'stuck', why: 'fix-budget' });
    expect(renderUpdate(u as Update)).toContain('the factory used all its fix attempts');
    const fixing = agentRow(41, { verdict: 'request-changes', high: 1, fix: true });
    expect(await updateOf(d, fixing, ITEM, 'brief', reader)).toBeNull();
    const lowOnly = { ...past, data: { ...past.data, high: 0, low: 2 } } as RunLogEntry;
    expect(await updateOf(d, lowOnly, ITEM, 'brief', reader)).toBeNull();
  });

  it('nothing once the run moved on (merged, a new head), or when a person ships it anyway', async () => {
    const tries = [agentRow(30, {}), agentRow(31, {})];
    const moved = deps({ config: config(AGENT_REVIEWED), log: tries, run: { headSha: 'b'.repeat(40) } });
    expect(await updateOf(moved, tries[1] as RunLogEntry, ITEM, 'brief', reader)).toBeNull();
    const done = deps({ config: config(AGENT_REVIEWED), log: tries, run: { state: 'done' } as Partial<Run> });
    expect(await updateOf(done, tries[1] as RunLogEntry, ITEM, 'brief', reader)).toBeNull();
    const person = deps({
      config: config(AGENT_REVIEWED),
      log: tries,
      run: { tier: 'full-review', wouldAutoMerge: false } as Partial<Run>,
    });
    expect(await updateOf(person, tries[1] as RunLogEntry, ITEM, 'brief', reader)).toBeNull();
  });
});

describe('Q-L: the status diagram in detailed, and the start mark', () => {
  const opened = {
    id: 3,
    event: 'publish.done',
    data: { commit: HEAD, changedPaths: 1, prNumber: 7 },
    runId: RUN_ID,
    workItemId: ITEM.id,
  } as unknown as RunLogEntry;

  it('detailed: the fixed-shape diagram inside the folded details; brief: none', async () => {
    const d = deps({ config: config(LOW_RISK) });
    const detailed = renderUpdate((await updateOf(d, opened, ITEM, 'detailed', reader)) as Update);
    expect(lead(detailed)).toBe('A change is ready for review: Fix the footer.');
    const folded = detailed.slice(detailed.indexOf('<details>'));
    expect(folded).toContain('```mermaid\nflowchart LR\n');
    expect(folded).toContain('s4["In review"]:::now');
    expect(folded.trimEnd().endsWith('</details>')).toBe(true);
    // No brief or agent text in the diagram: only the path's fixed words.
    expect(folded.slice(folded.indexOf('```mermaid'))).not.toContain('Fix the footer');
    const brief = renderUpdate((await updateOf(d, opened, ITEM, 'brief', reader)) as Update);
    expect(brief).not.toContain('mermaid');
  });

  it('the mark: the first claim ever made, else this process’s first sweep; less the grace', async () => {
    const t0 = new Date('2026-12-05T10:00:00Z');
    let first: Date | null = null;
    const port = { firstUpdateAt: async () => first } as unknown as TrackerUpdateStore;
    const store = { trackerUpdates: port };
    const d = { store } as unknown as UpdatesDeps;
    // No claim yet: this process's first sweep, kept across sweeps.
    expect((await startMarkOf(d, t0)).getTime()).toBe(t0.getTime() - START_GRACE_MS);
    const later = new Date(t0.getTime() + 3_600_000);
    expect((await startMarkOf(d, later)).getTime()).toBe(t0.getTime() - START_GRACE_MS);
    // A claim older than this process (a restart): that one, so a restart loses nothing.
    first = new Date(t0.getTime() - 6 * 3_600_000);
    expect((await startMarkOf(d, later)).getTime()).toBe(first.getTime() - START_GRACE_MS);
    // Unreadable: this process's mark.
    const broken = {
      store: { trackerUpdates: { firstUpdateAt: async () => Promise.reject(new Error('down')) } },
    } as unknown as UpdatesDeps;
    expect((await startMarkOf(broken, t0)).getTime()).toBe(t0.getTime() - START_GRACE_MS);
  });
});

// ---- second review fixes (agent T) ----

const HEAD_B = 'b'.repeat(40);
const LIMITED: Policy = { ...LOW_RISK, autoMergeMaxRisk: 'low' };

/** A sweep on stubs: the log rows, the run as it is now, the claims and the comments posted. */
function sweepWorld(c: EffectiveConfig, risk: 'low' | 'high') {
  let run = { ...RUN } as Run;
  const rows: RunLogEntry[] = [];
  const claims = new Set<string>();
  const said: string[] = [];
  const created = { id: 1, event: 'run.created', data: { startFrom: 'base' }, runId: RUN_ID, workItemId: ITEM.id };
  const claimKey = (x: { kind: string; ref: string }) => `${x.kind}:${x.ref}`;
  const store = {
    trackerUpdates: {
      firstUpdateAt: async () => null,
      followUpOf: async () => null,
      claimUpdate: async (x: { kind: string; ref: string }) => {
        if (claims.has(claimKey(x))) return false;
        claims.add(claimKey(x));
        return true;
      },
      releaseUpdate: async (x: { kind: string; ref: string }) => {
        claims.delete(claimKey(x));
      },
    },
    digestRows: async () => rows,
    getWorkItem: async () => ITEM,
    getLatestBrief: async () => brief(risk),
    getBrief: async () => brief(risk),
    getRun: async () => run,
    listLog: async () => [created, ...rows],
    itemRef: async () => null,
  };
  const d = {
    tracker: {
      keyPrefix: 'GH',
      comment: async (_key: string, text: string) => {
        said.push(text);
      },
    },
    store,
    factory: { current: () => c },
    config: { owner: { id: 1001, login: 'owner' }, deploy: { tracker: { updates: 'brief' } } },
    clock: { now: () => new Date() },
    log: { info() {}, warn() {} },
  } as unknown as UpdatesDeps;
  return {
    said,
    sweep: () => postTrackerUpdates(d),
    add: (...r: RunLogEntry[]) => rows.push(...r),
    setRun: (p: Partial<Run>) => {
      run = { ...run, ...p } as Run;
    },
  };
}

function refusedAt(refusals: string[], id: number, headSha: string): RunLogEntry {
  const r = refused(refusals, id);
  return { ...r, data: { ...r.data, headSha } } as RunLogEntry;
}

describe('T-Ma: one review comment per run and head', () => {
  it('a stale /approve: the hint on head A, a fix pushes head B, the risk gate holds: a new hint for B', async () => {
    const w = sweepWorld(config(LIMITED), 'high');
    // Head A waits for review: the /approve hint.
    w.add(reviewWait);
    expect((await w.sweep()).posted).toBe(1);
    // The same head refused `risk` (no approval yet): nothing more.
    w.add(refusedAt(['risk'], 20, HEAD));
    expect((await w.sweep()).posted).toBe(0);
    // The owner approves head A; the review agent asks for changes, a fix pushes head B; the
    // approval of A is stale, so the risk gate holds B.
    w.setRun({ headSha: HEAD_B });
    w.add({ ...reviewWait, id: 30 } as RunLogEntry, refusedAt(['risk'], 40, HEAD_B));
    expect((await w.sweep()).posted).toBe(1);
    expect((await w.sweep()).posted).toBe(0);
    expect(w.said).toHaveLength(2);
    for (const s of w.said) expect(s).toContain('needs one approval to ship: Fix the footer. Comment `/approve`');
  });

  it('a person-only refusal on a later head posts too; a head that did not change posts once', async () => {
    // An auto-merge candidate: nothing at the review wait; a refusal only a person clears posts.
    const w = sweepWorld(config(LOW_RISK), 'low');
    w.add(reviewWait, refusedAt(['protected-path'], 20, HEAD), refusedAt(['protected-path', 'risk'], 21, HEAD));
    expect((await w.sweep()).posted).toBe(1);
    // A new head waits for review again and is refused again: its own comment.
    w.setRun({ headSha: HEAD_B });
    w.add({ ...reviewWait, id: 30 } as RunLogEntry, refusedAt(['protected-path'], 40, HEAD_B));
    expect((await w.sweep()).posted).toBe(1);
    expect((await w.sweep()).posted).toBe(0);
    expect(w.said).toHaveLength(2);
    expect(w.said[1]).toContain(`Why: ${PERSON_WHY_LINES['protected-path']}.`);
  });

  it('the ref is the run and the head’s first 12 characters, within the claim ref limit', () => {
    expect(reviewRef(RUN_ID, HEAD)).toBe(`review:${RUN_ID}:${HEAD.slice(0, 12)}`);
    expect(reviewRef(RUN_ID, HEAD)).toMatch(/^[a-z0-9][a-z0-9:-]{0,63}$/);
  });
});

describe('T-L1: no second comment beside "stuck"', () => {
  it('a low-risk candidate whose agent asked for changes past the fix budget: the stuck comment only', async () => {
    const w = sweepWorld(config({ ...LOW_RISK, reviewAgent: { fixOn: ['high'] } }), 'low');
    w.add(agentRow(25, { verdict: 'request-changes', high: 1, fix: false }));
    w.add(refusedAt(['agent-review-missing'], 30, HEAD));
    expect((await w.sweep()).posted).toBe(1);
    expect(w.said[0]?.split('\n')[0]).toBe('This is stuck and needs you: Fix the footer.');
    expect(w.said[0]).toContain('the factory used all its fix attempts');
  });

  it('a change request outside the fix budget (agent-reviewed, no fixOn finding) still says agent-changes', async () => {
    const d = deps({ config: config(AGENT_REVIEWED), log: [agentRow(25, { verdict: 'request-changes', low: 1 })] });
    expect(await updateOf(d, refused(['agent-review-missing'], 30), ITEM, 'brief', reader)).toMatchObject({
      person: 'agent-changes',
    });
  });
});

describe('T-L2: a review wait whose tier report is not written yet', () => {
  const now = new Date('2026-12-05T10:00:00Z');
  const chosen = (id: number, at: Date) =>
    ({
      id,
      at,
      event: 'tier.chosen',
      data: { tier: 'approve-merge', reasons: [] },
      runId: RUN_ID,
      workItemId: ITEM.id,
    }) as unknown as RunLogEntry;
  const report = (id: number) =>
    ({
      id,
      at: now,
      event: 'automerge.report',
      data: { would: true, blockers: [], at: 'tier' },
      runId: RUN_ID,
      workItemId: ITEM.id,
    }) as unknown as RunLogEntry;
  // The run still carries the last head's report (not the lowest tier) until the new one is written.
  const stale = { tier: 'approve-merge', wouldAutoMerge: false, autoMergeBlockers: ['coverage-unknown'] };

  it('is read on a later sweep: no false "not-lowest-tier" in between', async () => {
    const pending = deps({ config: config(LOW_RISK), run: stale as Partial<Run>, log: [chosen(8, now)], now });
    expect(await updateOf(pending, reviewWait, ITEM, 'brief', reader)).toBeNull();
    // Written: read as it is (here still not the lowest tier: a person's).
    const written = deps({
      config: config(LOW_RISK),
      run: stale as Partial<Run>,
      log: [chosen(8, now), report(9)],
      now,
    });
    expect(await updateOf(written, reviewWait, ITEM, 'brief', reader)).toMatchObject({ person: 'not-lowest-tier' });
  });

  it('a report that never came (a failed write) is not waited for past the grace', async () => {
    const old = new Date(now.getTime() - TIER_REPORT_GRACE_MS - 1);
    const d = deps({ config: config(LOW_RISK), run: stale as Partial<Run>, log: [chosen(8, old)], now });
    expect(await updateOf(d, reviewWait, ITEM, 'brief', reader)).toMatchObject({ person: 'not-lowest-tier' });
  });
});

// GH-104: a run parked by an incomplete verify gets no tier report, so its comment is not held.
describe('GH-104: a review wait parked by an incomplete verify', () => {
  const now = new Date('2026-12-05T10:00:00Z');
  const chosen = {
    id: 8,
    at: now,
    event: 'tier.chosen',
    data: { tier: 'full-review', reasons: ['verify-incomplete'] },
    runId: RUN_ID,
    workItemId: ITEM.id,
  } as unknown as RunLogEntry;
  const parked = (cause: 'max-turns' | 'time-limit' | null) =>
    ({ tier: 'full-review', wouldAutoMerge: null, autoMergeBlockers: null, verifyIncomplete: cause }) as Partial<Run>;

  it('gets its "needs you" update at once, with no tier report after a fresh tier.chosen', async () => {
    for (const cause of ['max-turns', 'time-limit'] as const) {
      const on = deps({ config: config(LOW_RISK), run: parked(cause), log: [chosen], now });
      expect(await updateOf(on, reviewWait, ITEM, 'brief', reader)).toMatchObject({
        kind: 'needs-you',
        person: 'not-lowest-tier',
      });
      const off = deps({ config: config({}), run: parked(cause), log: [chosen], now });
      expect(await updateOf(off, reviewWait, ITEM, 'brief', reader)).toMatchObject({
        kind: 'needs-you',
        person: 'manual',
      });
    }
  });

  it('the same run without verifyIncomplete is still held for its tier report', async () => {
    const d = deps({ config: config(LOW_RISK), run: parked(null), log: [chosen], now });
    expect(await updateOf(d, reviewWait, ITEM, 'brief', reader)).toBeNull();
  });
});

describe('T-L3: a conflict with conflict fixes off is a person’s', () => {
  const conflicting = { mergeable: false };

  it('fixes off and the forge says it conflicts: "the change conflicts with the main branch"', async () => {
    const d = deps({ config: config(LOW_RISK), pr: conflicting });
    const u = await updateOf(d, refused(['not-mergeable']), ITEM, 'brief', reader);
    expect(u).toMatchObject({ kind: 'needs-you', person: 'conflict', url: URL });
    expect(renderUpdate(u as Update)).toContain('Why: the change conflicts with the main branch.');
  });

  it('still computing (null), no forge, or conflict fixes on (the conflict comment covers it): nothing', async () => {
    const computing = deps({ config: config(LOW_RISK), pr: { mergeable: null } });
    expect(await updateOf(computing, refused(['not-mergeable']), ITEM, 'brief', reader)).toBeNull();
    const noForge = deps({ config: config(LOW_RISK) });
    expect(await updateOf(noForge, refused(['not-mergeable']), ITEM, 'brief', reader)).toBeNull();
    for (const on of [{ conflictSteps: 1 }, { fixSteps: 3 }]) {
      const d = deps({ config: config({ ...LOW_RISK, ...on } as Policy), pr: conflicting });
      expect(await updateOf(d, refused(['not-mergeable']), ITEM, 'brief', reader)).toBeNull();
    }
  });

  it('personWhyOfRefusals: not-mergeable is a person’s only when told it conflicts', () => {
    expect(personWhyOfRefusals(['not-mergeable'], false)).toBeNull();
    expect(personWhyOfRefusals(['not-mergeable'], false, true)).toBe('conflict');
    expect(personWhyOfRefusals(['protected-path', 'not-mergeable'], false, true)).toBe('protected-path');
  });
});

describe('T-L4: /approve and /accept only where they work', () => {
  const picked = {
    kind: 'picked-up' as const,
    ref: 'v1',
    key: 'WEB-1',
    title: 'Fix the footer',
    route: 'direct' as const,
    questions: [] as string[],
    again: false,
    detail: null,
  };

  it('medium risk a rule starts: /approve where it ships the change; else a person approves and merges', () => {
    const risk = { line: 'feature, risk medium', waits: false, mergeWaits: true };
    expect(renderUpdate({ ...picked, risk: { ...risk, approveShips: true } })).toContain(
      'the change waits for one `/approve` before it is merged.',
    );
    const person = renderUpdate({ ...picked, risk: { ...risk, approveShips: false } });
    expect(person).toContain(
      'This starts on its own; the change then waits for a person to approve and merge the pull request.',
    );
    expect(person).not.toContain('/approve');
  });

  it('the draft’s risk says whether /approve ships it (auto-merge on and a review-optional repo)', async () => {
    const drafted = {
      id: 5,
      event: 'brief.drafted',
      data: { briefId: 'b1', version: 1, route: 'direct' },
      runId: null,
      workItemId: ITEM.id,
    } as unknown as RunLogEntry;
    const high = { byId: async () => brief('high'), latest: async () => brief('high') };
    // The standing rules read the lane and the areas (none here: the accept waits for a person).
    const full = (p: Policy) =>
      ({ ...config({ areas: [], ...p }), lane: { triggers: ['request'] } }) as EffectiveConfig;
    const on = await updateOf(deps({ config: full(LIMITED) }), drafted, ITEM, 'brief', high);
    const off = await updateOf(deps({ config: full({ autoMergeMaxRisk: 'low' }) }), drafted, ITEM, 'brief', high);
    expect(on).toMatchObject({ risk: { mergeWaits: true, approveShips: true }, acceptHere: false });
    expect(off).toMatchObject({ risk: { mergeWaits: true, approveShips: false } });
  });

  // GH-121 spec 2: the issue comment does not list network sources, so it never offers `/accept` for them.
  it('a draft with network sources offers `factory accept`, never /accept, even with acceptFromTracker', async () => {
    const drafted = {
      id: 5,
      event: 'brief.drafted',
      data: { briefId: 'b1', version: 1, route: 'direct' },
      runId: null,
      workItemId: ITEM.id,
    } as unknown as RunLogEntry;
    const withNetwork = (): Brief => {
      const b = brief('high');
      return {
        ...b,
        body: { ...b.body, network: { sources: [{ url: 'https://example.org/lib.tgz', pin: '1.2.3' }] } },
      } as Brief;
    };
    const full = {
      ...config({ areas: [], acceptFromTracker: true }),
      lane: { triggers: ['request'] },
    } as EffectiveConfig;
    const plain = { byId: async () => brief('high'), latest: async () => brief('high') };
    const net = { byId: async () => withNetwork(), latest: async () => withNetwork() };
    expect(await updateOf(deps({ config: full }), drafted, ITEM, 'brief', plain)).toMatchObject({ acceptHere: true });
    expect(await updateOf(deps({ config: full }), drafted, ITEM, 'brief', net)).toMatchObject({ acceptHere: false });
  });

  it('the accept line: /accept with acceptFromTracker; else `factory accept <key>`', () => {
    const risk = { line: 'feature, risk high', waits: true };
    expect(renderUpdate({ ...picked, risk })).toContain('comment `/accept` here');
    const cli = renderUpdate({ ...picked, risk, acceptHere: false });
    expect(cli).toContain('This needs one approval before the work starts: accept it with `factory accept WEB-1`.');
    expect(cli).not.toContain('/accept');
    expect(followUpWaitLine({ why: 'parent-unmerged', prNumber: 12 }, { tracker: false, key: 'WEB-2' })).toBe(
      'This builds on pull request #12, which is not merged yet, so a person starts it: accept it with `factory accept WEB-2`.',
    );
    expect(followUpWaitLine({ why: 'change-request' }, { tracker: true, key: 'WEB-2' })).toContain(
      'comment `/accept` here',
    );
  });
});

describe('T-L5: an acceptor that could not be read is transient', () => {
  it('not-accepted beside data-unavailable: no post; not-accepted alone: the plan was not approved', async () => {
    expect(personWhyOfRefusals(['data-unavailable', 'not-accepted'], false)).toBeNull();
    expect(personWhyOfRefusals(['not-accepted'], false)).toBe('not-accepted');
    const d = deps({ config: config(AGENT_REVIEWED) });
    expect(await updateOf(d, refused(['data-unavailable', 'not-accepted']), ITEM, 'brief', reader)).toBeNull();
  });
});
