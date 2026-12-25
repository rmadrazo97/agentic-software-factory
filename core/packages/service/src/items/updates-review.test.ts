// The hand-over's comment (V1 plan, item 4) on stubs, and what stays of the earlier review fixes:
// - V1: one comment per head once the factory is done with it, in the sentence every door uses.
// - Q-M1: `/approve` is offered only where it can ship the change; the details say why the factory
//   does not merge it by itself.
// - Q-M2: a change the service merges by itself (an auto-merge candidate within the risk limit) gets
//   no comment; a later refusal only a person clears posts it (same ref).
// - Q-L: the start mark (no backlog on the first switch-on), and the status diagram in `detailed`.
// Second review fixes (agent T): T-Ma one comment per run and head (a stale `/approve`), T-L2 the
// tier report not written yet, T-L3 a conflict with conflict fixes off, T-L4 `/approve` and `/accept`
// only where they work, T-L5 an unreadable acceptor.
import type { Brief, EffectiveConfig, Run, RunLogEntry, TrackerUpdateStore, WorkItem } from '@asf/api';
import type { Pr } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { DECISIONS, type DecisionWhy } from '../plain/table.js';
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

/** Verify passed on the head: without it nothing is handed over as ready. */
const verified = {
  id: 2,
  event: 'verify.done',
  data: { verdict: 'pass', allMet: true, diffTruncated: false, statusSet: 'success', open: [] },
  runId: RUN_ID,
  workItemId: ITEM.id,
} as unknown as RunLogEntry;

/** As the store's: the run's newest row of one event, out of the rows the same fake's `listLog` serves. */
async function latestRunLog(
  this: { listLog: () => Promise<RunLogEntry[]> },
  f: { runId: string; event: string },
): Promise<RunLogEntry | null> {
  const rows = (await this.listLog()).filter((e) => e.runId === f.runId && e.event === f.event);
  return rows.sort((a, b) => b.id - a.id)[0] ?? null;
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
      listLog: async () => [created, verified, ...(o.log ?? [])],
      listSteps: async () => [],
      latestRunLog,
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

describe('Q-M2: a change the service merges by itself posts no hand-over', () => {
  it('an auto-merge candidate (low-risk switch, review-optional, lowest tier), no risk limit: nothing', async () => {
    expect(await updateOf(deps({ config: config(LOW_RISK) }), reviewWait, ITEM, 'brief', reader)).toBeNull();
  });

  it('a candidate within the risk limit: nothing; above it: the /approve hint (Q-M1)', async () => {
    const limited = config({ ...LOW_RISK, autoMergeMaxRisk: 'low' });
    expect(await updateOf(deps({ config: limited, risk: 'low' }), reviewWait, ITEM, 'brief', reader)).toBeNull();
    const u = await updateOf(deps({ config: limited, risk: 'high' }), reviewWait, ITEM, 'brief', reader);
    expect(u).toMatchObject({
      kind: 'hand-over',
      why: 'ready',
      ref: `review:${RUN_ID}:${HEAD.slice(0, 12)}`,
      approve: true,
      url: URL,
    });
    expect(u).not.toHaveProperty('person');
    expect(renderUpdate(u as Update)).toContain('A comment `/approve` here or on the pull request works too.');
  });

  it('the review agent has not decided yet under agent-reviewed: nothing at the wait', async () => {
    expect(await updateOf(deps({ config: config(AGENT_REVIEWED) }), reviewWait, ITEM, 'brief', reader)).toBeNull();
  });

  it('a later refusal only a person clears posts it then, with the same ref (one per head)', async () => {
    const d = deps({ config: config(LOW_RISK) });
    const u = await updateOf(d, refused(['check-weakening']), ITEM, 'brief', reader);
    expect(u).toMatchObject({
      kind: 'hand-over',
      why: 'ready',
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

  it('agent-review-missing is a person’s only once the agent is done with that head', async () => {
    const waiting = deps({ config: config(AGENT_REVIEWED) });
    expect(await updateOf(waiting, refused(['agent-review-missing'], 30), ITEM, 'brief', reader)).toBeNull();
    const asked = deps({ config: config(AGENT_REVIEWED), log: [agentRow(25, { verdict: 'request-changes' })] });
    expect(await updateOf(asked, refused(['agent-review-missing'], 30), ITEM, 'brief', reader)).toMatchObject({
      why: 'review-changes',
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
    const pushed = deps({ config: config(LOW_RISK), run: { headSha: 'b'.repeat(40) } });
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

  it('auto-merge off: ready for the owner to approve on GitHub, no /approve and nothing to explain', async () => {
    const u = (await above({})) as Update;
    expect(u).toMatchObject({ kind: 'hand-over', why: 'ready' });
    expect(u).not.toHaveProperty('approve');
    expect(u).not.toHaveProperty('person');
    expect(renderUpdate(u)).toBe(
      [
        'Ready for you: approve it on GitHub.',
        '',
        '- Request: Fix the footer',
        `- Change: ${URL}`,
        '',
        '<details><summary>Details</summary>',
        '',
        '- Item: `WEB-1` (`factory status WEB-1`)',
        '',
        '</details>',
      ].join('\n'),
    );
  });

  it('asked by somebody else: the issue says who is waited for, the pull request still speaks to the owner', async () => {
    const u = (await above({}, {}, { ...ITEM, requesterId: 4242 } as WorkItem)) as Update;
    expect(lead(renderUpdate(u))).toBe('Ready. Waiting for the owner to approve.');
    expect(u).toMatchObject({
      pr: {
        repo: { owner: 'o', name: 'web' },
        number: 7,
        runId: RUN_ID,
        headSha: HEAD,
        text: 'Ready for you: approve it on GitHub',
      },
    });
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
    const onboard = await above(LOW_RISK, {}, { ...ITEM, route: 'onboard' } as WorkItem);
    expect(onboard).toMatchObject({ person: 'never-auto' });
    expect(renderUpdate(onboard as Update)).toContain(
      `- Why the factory does not merge it by itself: ${PERSON_WHY_LINES['never-auto']}`,
    );
  });

  it('a run that builds on unmerged work (session head) is a person’s', async () => {
    const d = deps({ config: config({ ...LOW_RISK, autoMergeMaxRisk: 'low' }), risk: 'high' });
    (d.store as unknown as { listLog: () => Promise<RunLogEntry[]> }).listLog = async () =>
      [
        { id: 1, event: 'run.created', data: { startFrom: 'session-head' }, runId: RUN_ID, workItemId: ITEM.id },
        verified,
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

describe('V1 plan, item 4: a change that needs a decision', () => {
  const by = (o: Parameters<typeof deps>[0], row: RunLogEntry) => updateOf(deps(o), row, ITEM, 'brief', reader);

  it(`the agent gave up (${REVIEW_AGENT_TRIES} tries, no verdict): one comment with the reason, after the last try`, async () => {
    const tries = [agentRow(30, {}), agentRow(31, {})];
    const c = config({ reviewAgent: { fixOn: ['high'] } });
    // The first try alone is not giving up (the agent is tried once more).
    expect(await by({ config: c, log: tries.slice(0, 1) }, tries[0] as RunLogEntry)).toBeNull();
    const u = await by({ config: c, log: tries }, tries[1] as RunLogEntry);
    expect(u).toMatchObject({
      kind: 'hand-over',
      why: 'review-failed',
      ref: reviewRef(RUN_ID, HEAD, 'review-failed'),
      url: URL,
    });
    expect(lead(renderUpdate(u as Update))).toBe('Needs your decision: the review could not be finished.');
  });

  it('auto-merge on: a decision waits for the refusal, as the service may still merge the change', async () => {
    const tries = [agentRow(30, {}), agentRow(31, {})];
    const o = { config: config({ ...LOW_RISK, reviewAgent: { fixOn: ['high'] } }), log: tries };
    expect(await by(o, tries[1] as RunLogEntry)).toBeNull();
    const held = { config: config(AGENT_REVIEWED), log: tries };
    expect(await by(held, refused(['agent-review-missing'], 40))).toMatchObject({ why: 'review-failed' });
  });

  it('auto-merge on: a merge refused on the owner’s approval is said at once (no `merge.auto` row comes)', async () => {
    const rows = [
      { id: 30, event: 'checks.finished', data: { headSha: HEAD, green: true, failed: 0, pending: 0 } },
      { id: 31, event: 'merge.decision', data: { merged: false, check: 'checks-not-green', mergeSha: null } },
    ].map((r) => ({ ...r, runId: RUN_ID, workItemId: ITEM.id })) as unknown as RunLogEntry[];
    const o = { config: config(AGENT_REVIEWED), log: rows };
    expect(await by(o, rows[1] as RunLogEntry)).toMatchObject({ kind: 'hand-over', why: 'check-unfinished' });
  });

  it('the agent still asks for changes, a fix that started puts the change back to work', async () => {
    const c = config({ reviewAgent: { fixOn: ['high'] } });
    const past = agentRow(40, { verdict: 'request-changes', high: 1, fix: false });
    expect(await by({ config: c, log: [past] }, past)).toMatchObject({ why: 'review-changes' });
    const fixing = agentRow(41, { verdict: 'request-changes', high: 1, fix: true });
    const run = { state: 'running', waitKind: null } as Partial<Run>;
    expect(await by({ config: c, log: [fixing], run }, fixing)).toBeNull();
  });

  it('a conflict handed to a person is said whatever the run waits for', async () => {
    const conflict = {
      id: 50,
      event: 'conflict.needs_you',
      data: { headSha: HEAD, baseSha: null, why: 'budget', conflictSteps: 1 },
      runId: RUN_ID,
      workItemId: ITEM.id,
    } as unknown as RunLogEntry;
    const run = { waitKind: 'ci', tier: null } as Partial<Run>;
    const u = await by({ config: config(LOW_RISK), log: [conflict], run }, conflict);
    expect(u).toMatchObject({ kind: 'hand-over', why: 'conflict', url: URL });
    expect(lead(renderUpdate(u as Update))).toBe(
      'Needs your decision: the change clashes with newer work and could not be fixed.',
    );
  });

  it('a failed request says why, and red tests are named', async () => {
    const failedRow = {
      id: 60,
      event: 'item.transition',
      data: { from: 'running', to: 'failed' },
      reason: 'checks',
      runId: RUN_ID,
      workItemId: ITEM.id,
    } as unknown as RunLogEntry;
    const d = deps({ config: config({}) });
    const tests = { id: 55, event: 'checks.finished', data: { headSha: HEAD, green: false, failed: 2, pending: 0 } };
    Object.assign(d.store, {
      listRuns: async () => [{ ...RUN, state: 'failed', waitKind: null, reason: 'checks' }],
      latestRunLog: async (f: { event: string }) => (f.event === 'checks.finished' ? tests : null),
    });
    const u = await updateOf(d, failedRow, ITEM, 'brief', reader);
    expect(lead(renderUpdate(u as Update))).toBe(
      'Needs your decision: the tests still fail after the last fix. Approving its change on GitHub does nothing.',
    );
  });
});

describe('R5: the hand-over says why an earlier approval ended', () => {
  const OLD = 'c'.repeat(40);
  const OWNER = '00000000-0000-4000-8000-000000001001';
  type Row = [event: string, data: Record<string, unknown>, actor?: string];
  const said = (state: string, commitSha = OLD, reviewId = 5, actor = `person:${OWNER}`): Row => [
    'review.received',
    { reviewId, state, commitSha, onHead: true },
    actor,
  ];
  const fix = (cause: string, by?: 'agent'): Row => ['fix.started', { cause, fixSteps: 1, ...(by ? { by } : {}) }];
  const pushed = (commit = HEAD): Row => ['publish.done', { commit, changedPaths: 1, prNumber: 7 }];
  const tested = (headSha = HEAD): Row => ['checks.finished', { headSha, green: true, failed: 0, pending: 0 }];
  const about = async (rows: Row[], item = ITEM) => {
    const log = rows.map(([event, data, actor], i) => ({ id: 30 + i, event, data, actor })) as unknown as RunLogEntry[];
    const d = deps({ config: config({}), log });
    Object.assign(d.store, { forgeIdOf: async (id: string) => (id === OWNER ? 1001 : 777) });
    const u = await updateOf(d, reviewWait, item, 'brief', reader);
    return u?.kind === 'hand-over' ? u : null;
  };
  const ENDED = 'Your earlier approval no longer counts, because the change was updated after it';

  it.each<[string, Row[], string]>([
    ['a conflict fix', [said('approved'), fix('conflict'), tested()], ': it clashed with newer work.'],
    ['a fix of red tests', [tested(OLD), said('approved'), fix('checks'), tested()], ': the tests failed.'],
    ['the review agent', [said('approved'), fix('review', 'agent'), tested()], ': the review asked for changes.'],
    [
      'two fixes: the first one ended it',
      [said('approved'), fix('conflict'), tested('d'.repeat(40)), fix('checks'), tested()],
      ': it clashed with newer work.',
    ],
    ['somebody’s push, then a fix', [said('approved'), tested('d'.repeat(40)), fix('checks'), tested()], '.'],
    ['no reason on record', [fix('conflict'), tested(), said('approved')], '.'],
    [
      'approved while a conflict fix ran',
      [fix('conflict'), said('approved'), pushed()],
      ': it clashed with newer work.',
    ],
    ['approved while a fix of red tests ran', [fix('checks'), said('approved'), tested()], ': the tests failed.'],
    [
      'approved while the review agent’s fix ran',
      [fix('review', 'agent'), said('approved'), pushed(), tested()],
      ': the review asked for changes.',
    ],
    [
      'approved while a second fix ran, before the first one’s tests ended',
      [fix('checks'), pushed(OLD), fix('conflict'), said('approved'), pushed(), tested()],
      ': it clashed with newer work.',
    ],
    ['approved after a fix was lost to a crash', [fix('checks'), ['fix.lost', { fixSteps: 0 }], said('approved')], '.'],
    [
      'approved through a door',
      [said('approved', OLD, 5, `person:${OWNER}@console`), fix('checks')],
      ': the tests failed.',
    ],
  ])('%s', async (_label, rows, end) => {
    const u = await about(rows);
    const text = `Ready for you: approve it on GitHub.\n\n${ENDED}${end}`;
    expect(u).toMatchObject({ text, pr: { text } });
    expect(renderUpdate(u as Update).startsWith(`${text}\n\n- Request: Fix the footer\n`)).toBe(true);
  });

  it.each<[string, Row[]]>([
    [
      'somebody else approved',
      [said('approved', OLD, 5, 'person:00000000-0000-4000-8000-000000000777'), fix('conflict'), tested()],
    ],
    ['the owner asked for changes after it', [said('approved'), said('changes_requested', OLD, 6), fix('review')]],
    ['the same, recorded the other way round', [said('changes_requested', OLD, 6), said('approved'), fix('review')]],
    ['an actor that names no person', [said('approved', OLD, 5, 'service'), fix('conflict'), tested()]],
    ['a comment only', [said('commented'), fix('conflict'), tested()]],
  ])('says nothing: %s', async (_label, rows) => {
    expect((await about(rows))?.text).toBe('Ready for you: approve it on GitHub');
  });

  it('an approval of this very head asks for nothing: the factory merges it', async () => {
    expect(await about([tested(), said('approved', HEAD)])).toBeNull();
  });

  it('the issue of somebody else’s request says whose approval it was', async () => {
    const u = await about([said('approved'), fix('conflict')], { ...ITEM, requesterId: 4242 } as WorkItem);
    expect(u?.text).toContain("The owner's earlier approval no longer counts");
    expect(u?.pr?.text).toContain('Your earlier approval no longer counts');
  });
});

describe('Q-L: the status diagram in detailed, and the start mark', () => {
  it('detailed: the fixed-shape diagram inside the folded details; brief: none', async () => {
    const d = deps({ config: config({}) });
    const detailed = renderUpdate((await updateOf(d, reviewWait, ITEM, 'detailed', reader)) as Update);
    expect(lead(detailed)).toBe('Ready for you: approve it on GitHub.');
    const folded = detailed.slice(detailed.indexOf('<details>'));
    expect(folded).toContain('```mermaid\nflowchart LR\n');
    expect(folded).toContain('s4["In review"]:::now');
    expect(folded.trimEnd().endsWith('</details>')).toBe(true);
    // No brief or agent text in the diagram: only the path's fixed words.
    expect(folded.slice(folded.indexOf('```mermaid'))).not.toContain('Fix the footer');
    const brief = renderUpdate((await updateOf(d, reviewWait, ITEM, 'brief', reader)) as Update);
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
    listLog: async () => [created, verified, ...rows],
    listSteps: async () => [],
    latestRunLog,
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

describe('T-Ma: one hand-over comment per run and head', () => {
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
    for (const s of w.said) expect(s).toContain('- Request: Fix the footer');
    for (const s of w.said) expect(s).toContain('A comment `/approve` here');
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
    expect(w.said[1]).toContain(`does not merge it by itself: ${PERSON_WHY_LINES['protected-path']}`);
  });

  it('the ref is the answer and the head’s first 12 characters, within the claim ref limit', () => {
    expect(reviewRef(RUN_ID, HEAD, 'ready')).toBe(`review:${RUN_ID}:${HEAD.slice(0, 12)}`);
    expect(reviewRef(RUN_ID, HEAD, 'conflict')).toBe(`conflict:${HEAD.slice(0, 12)}`);
    for (const why of ['ready', ...(Object.keys(DECISIONS) as DecisionWhy[])] as const) {
      expect(`pr:${reviewRef(RUN_ID, HEAD, why)}`).toMatch(/^[a-z0-9][a-z0-9:-]{0,63}$/);
    }
  });
});

describe('T-L1: one comment for the agent’s request and the merge it holds', () => {
  it('a low-risk candidate whose agent asked for changes past the fix budget', async () => {
    const w = sweepWorld(config({ ...LOW_RISK, reviewAgent: { fixOn: ['high'] } }), 'low');
    w.add(agentRow(25, { verdict: 'request-changes', high: 1, fix: false }));
    w.add(refusedAt(['agent-review-missing'], 30, HEAD));
    expect((await w.sweep()).posted).toBe(1);
    expect(w.said[0]?.split('\n')[0]).toBe('Needs your decision: the review still asks for changes.');
  });

  it('a change request with no fixOn finding (agent-reviewed) is a decision too', async () => {
    const d = deps({ config: config(AGENT_REVIEWED), log: [agentRow(25, { verdict: 'request-changes', low: 1 })] });
    expect(await updateOf(d, refused(['agent-review-missing'], 30), ITEM, 'brief', reader)).toMatchObject({
      why: 'review-changes',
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

  it('is handed over for a decision at once, with no tier report after a fresh tier.chosen', async () => {
    for (const cause of ['max-turns', 'time-limit'] as const) {
      const on = deps({ config: config(LOW_RISK), run: parked(cause), log: [chosen], now });
      expect(await updateOf(on, reviewWait, ITEM, 'brief', reader)).toMatchObject({ why: 'check-unfinished' });
      const off = deps({ config: config({}), run: parked(cause), log: [chosen], now });
      expect(await updateOf(off, reviewWait, ITEM, 'brief', reader)).toMatchObject({ why: 'check-unfinished' });
    }
  });

  it('the same run without verifyIncomplete is still held for its tier report', async () => {
    const d = deps({ config: config(LOW_RISK), run: parked(null), log: [chosen], now });
    expect(await updateOf(d, reviewWait, ITEM, 'brief', reader)).toBeNull();
  });
});

describe('T-L3: a conflict with conflict fixes off is a person’s', () => {
  const conflicting = { mergeable: false };

  it('fixes off and the forge says it conflicts: a decision', async () => {
    const d = deps({ config: config(LOW_RISK), pr: conflicting });
    const u = await updateOf(d, refused(['not-mergeable']), ITEM, 'brief', reader);
    expect(u).toMatchObject({ kind: 'hand-over', why: 'conflict', url: URL });
    expect(renderUpdate(u as Update)).toContain('the change clashes with newer work');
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

  // The issue comment lists neither network sources nor assumptions, so it never offers `/accept` for them.
  it('a draft with network sources or assumptions offers `factory accept`, never /accept, even with acceptFromTracker', async () => {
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
    const assuming = { ...brief('high'), body: { ...brief('high').body, assumptions: ['English only.'] } } as Brief;
    const read = { byId: async () => assuming, latest: async () => assuming };
    expect(await updateOf(deps({ config: full }), drafted, ITEM, 'brief', read)).toMatchObject({ acceptHere: false });
  });

  it('SW-3, access.fromGitHub on: an issue filed in the tracker says that the owner accepts; a door’s item, and off, as before', async () => {
    const drafted = {
      id: 5,
      event: 'brief.drafted',
      data: { briefId: 'b1', version: 1, route: 'direct' },
      runId: null,
      workItemId: ITEM.id,
    } as unknown as RunLogEntry;
    const high = { byId: async () => brief('high'), latest: async () => brief('high') };
    const said = async (on: boolean, requesterId: number | null, acceptFromTracker = true) => {
      const access = on ? { access: { fromGitHub: true } } : {};
      const c = {
        ...config({ areas: [], acceptFromTracker, ...access } as Policy),
        lane: { triggers: ['request'] },
      } as EffectiveConfig;
      const u = await updateOf(deps({ config: c }), drafted, { ...ITEM, requesterId } as WorkItem, 'brief', high);
      if (!u) throw new Error('no update');
      return renderUpdate(u);
    };
    expect(await said(true, null)).toContain(
      "This needs the owner's approval before the work starts: the owner comments `/accept` here, or accepts it with `factory accept`.",
    );
    const cli = await said(true, null, false);
    expect(cli).toContain("This needs the owner's approval before the work starts: the owner accepts it with `factory");
    expect(cli).not.toContain('/accept');
    const open = 'This needs one approval before the work starts: comment `/accept` here, or accept it';
    expect(await said(true, 1001)).toContain(open);
    expect(await said(false, null)).toContain(open);
    expect(renderUpdate({ ...picked, ownerAccepts: true })).toContain('Next, the owner approves the plan;');
    expect(renderUpdate({ ...picked })).toContain('Next, someone approves the plan;');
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
    const d = deps({ config: config(AGENT_REVIEWED), log: [agentRow(15, { verdict: 'approve' })] });
    expect(await updateOf(d, refused(['data-unavailable', 'not-accepted']), ITEM, 'brief', reader)).toBeNull();
  });
});
