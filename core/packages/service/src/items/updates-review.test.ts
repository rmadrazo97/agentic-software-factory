// Whole-release review fixes (agent Q) on the status comments, pure and on stubs:
// - Q-M1: `/approve` is offered only where it can ship the change; otherwise one plain line says
//   why a person must and that they approve and merge it on GitHub (the link).
// - Q-M2: a review wait the service ends by itself (an auto-merge candidate within the risk limit)
//   posts no "needs you"; a later refusal only a person clears posts it (same ref).
// - Q-M6: "stuck, needs you" when the review agent gives up on a head (under `agent-reviewed`) or
//   asks for changes past the fix budget; fixed text, the link, one thing to do.
// - Q-L: the start mark (no backlog on the first switch-on), and the status diagram in `detailed`.
import type { Brief, EffectiveConfig, Run, RunLogEntry, TrackerUpdateStore, WorkItem } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { REVIEW_AGENT_TRIES } from '../review/agent-tries.js';
import { approveReplyText, PERSON_WHY_LINES, personWhyOfRefusals } from '../review/merge-path.js';
import {
  type BriefReader,
  claimKindOf,
  renderUpdate,
  START_GRACE_MS,
  startMarkOf,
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

function deps(o: { config: EffectiveConfig; run?: Partial<Run>; risk?: 'low' | 'high'; log?: RunLogEntry[] }) {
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
    clock: { now: () => new Date() },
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

function agentRow(id: number, data: Partial<{ verdict: string | null; high: number; fix: boolean }>): RunLogEntry {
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
    expect(u).toMatchObject({ kind: 'needs-you', ref: `review:${RUN_ID}`, approve: true, url: URL });
    expect(u).not.toHaveProperty('person');
    expect(renderUpdate(u as Update)).toContain('needs one approval to ship: Fix the footer. Comment `/approve`');
  });

  it('the review agent has not decided yet under agent-reviewed: nothing at the wait', async () => {
    expect(await updateOf(deps({ config: config(AGENT_REVIEWED) }), reviewWait, ITEM, 'brief', reader)).toBeNull();
  });

  it('a later refusal only a person clears posts it then, with the same ref (one per run)', async () => {
    const d = deps({ config: config(LOW_RISK) });
    const u = await updateOf(d, refused(['check-weakening']), ITEM, 'brief', reader);
    expect(u).toMatchObject({ kind: 'needs-you', ref: `review:${RUN_ID}`, person: 'check-weakening', url: URL });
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
