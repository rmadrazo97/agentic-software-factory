// V1 plan, item 8 (S3): `factory status` prints the service's sentence, who acts next and the
// percentage as they came, in the list and for one request, short and with `--detail`. A request
// without them (an older service) reads as before: `topdown.test.ts`.
import type { ActionOutput, OpenItemRow } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderFactoryStatus, renderItemHeader } from './render.js';
import { summarizeFactoryStatus, summarizeItemStatus } from './render-topdown.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';
import { briefView, factoryStatus, itemStatus, run, T0 } from './testing/fixtures.js';

type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;
const NOW = new Date(T0);
const row = (over: Partial<OpenItemRow>): OpenItemRow => ({
  key: 'GH-1',
  app: 'shop',
  state: 'queued',
  reason: null,
  title: 'Dark mode',
  runState: 'queued',
  waitKind: null,
  tier: null,
  prNumber: null,
  prUrl: null,
  updatedAt: T0,
  ...over,
});
const QUEUED: Partial<OpenItemRow> = {
  plain: { text: 'Waiting: this app already has 10 changes in progress', who: 'factory' },
  progress: { percent: 33, step: 'build' },
};
const QUEUED_LINE = '33% · Waiting: this app already has 10 changes in progress · the factory acts next';
const FIXING: Partial<OpenItemRow> = {
  state: 'running',
  runState: 'running',
  plain: { text: 'Fixing the change: the tests failed', who: 'factory' },
  progress: { percent: 33, step: 'build', back: 'Back to Build: the tests failed' },
};
const FIXING_LINE =
  '33% · Fixing the change: the tests failed · the factory acts next · Back to Build: the tests failed';

const list = (over: Partial<OpenItemRow>) => summarizeFactoryStatus(factoryStatus({ items: [row(over)] }), 'more');

describe('the sentence and the percentage (V1 plan, item 8)', () => {
  it('the list shows them instead of a word for the state, and why work went back', () => {
    expect(list(QUEUED)).toContain(`  GH-1      shop  Dark mode  → ${QUEUED_LINE}`);
    expect(list(FIXING)).toContain(`  GH-1      shop  Dark mode  → ${FIXING_LINE}`);
  });

  it('a request that waits for a person keeps its command beside them', () => {
    const accept = list({
      state: 'triaged',
      runState: null,
      plain: { text: 'Waiting for the owner to accept the plan', who: 'owner' },
      progress: { percent: 16, step: 'plan' },
    });
    expect(accept).toContain(
      '  GH-1      shop  Dark mode  → 16% · Waiting for the owner to accept the plan · the owner acts next · accept: factory accept GH-1',
    );
    const failed = list({
      state: 'failed',
      reason: 'limit',
      runState: 'failed',
      plain: { text: "This didn't work: it reached a limit on time, steps or cost", who: 'owner' },
      progress: { percent: 33, step: 'build' },
    });
    expect(failed).toContain(
      "  GH-1      shop  Dark mode  → 33% · This didn't work: it reached a limit on time, steps or cost · the owner acts next · factory retry GH-1",
    );
  });

  it('a change the factory still checks does not need a person yet; without the fields it reads as before', () => {
    const review = { state: 'in_review', runState: 'waiting', waitKind: 'review' } as const;
    const checking = list({
      ...review,
      plain: { text: 'Checking that the change does what was asked', who: 'factory' },
      progress: { percent: 50, step: 'check' },
    });
    expect(checking[0]).toBe('ok · 1 running');
    expect(checking).toContain(
      '  GH-1      shop  Dark mode  → 50% · Checking that the change does what was asked · the factory acts next',
    );
    expect(list(review)[0]).toBe('ok · 1 needs you (GH-1 review)');
  });

  it('a change handed over names the owner with its sentence, also a conflict while its tests wait', () => {
    const url = 'https://github.com/o/shop/pull/3';
    const review = { state: 'in_review', runState: 'waiting', waitKind: 'review', prUrl: url } as const;
    const ready = list({
      ...review,
      plain: { text: 'Ready. Waiting for the owner to approve.', who: 'owner' },
      progress: { percent: 66, step: 'ready' },
    });
    expect(ready[0]).toBe('ok · 1 needs you (GH-1 review)');
    expect(ready).toContain(
      `  GH-1      shop  Dark mode  → 66% · Ready. Waiting for the owner to approve. · the owner acts next · review: ${url}`,
    );
    const ci = { ...review, state: 'running', waitKind: 'ci', progress: { percent: 50, step: 'check' } } as const;
    expect(list({ ...ci, plain: { text: 'Testing the change', who: 'factory' } })[0]).toBe('ok · 1 running');
    const clash = "Needs the owner's decision: the change clashes with newer work and could not be fixed";
    const conflict = list({ ...ci, plain: { text: clash, who: 'owner' } });
    expect(conflict[0]).toBe('ok · 1 needs you (GH-1 review)');
    expect(conflict.join('\n')).toContain(`50% · ${clash} · the owner acts next · review: ${url}`);
  });

  it('one request and the list agree that a change the factory still checks needs nobody', () => {
    const s = itemStatus({
      state: 'in_review',
      run: run({ state: 'waiting', waitKind: 'review', prUrl: 'https://github.com/o/shop/pull/3' }),
    });
    expect(summarizeItemStatus(s, NOW, 'more')[0]).toMatch(/^needs you/);
    s.item.plain = { text: 'Checking that the change does what was asked', who: 'factory' };
    const lines = summarizeItemStatus(s, NOW, 'more');
    expect(lines[0]).toMatch(/^in review/);
    expect(lines.join('\n')).not.toContain('next: ');
  });

  it('--detail gives them a line of their own under the codes; none without the fields', () => {
    const detail = renderFactoryStatus(factoryStatus({ items: [row(FIXING), row({ key: 'GH-2' })] })).split('\n');
    expect(detail.slice(-3)).toEqual([
      '  GH-1      shop  running run running  Dark mode',
      `            ${FIXING_LINE}`,
      '  GH-2      shop  queued run queued  Dark mode',
    ]);
  });

  it('one request: the same line as in the list, and the next action is never cut off', () => {
    const s = itemStatus({
      state: 'running',
      brief: briefView({ status: 'accepted' }),
      run: run({
        state: 'waiting',
        waitKind: 'answer',
        prUrl: 'https://github.com/o/shop/pull/3',
        questions: [{ n: 1, text: 'Which pages?', recommended: 'All' }],
      }),
      events: [
        {
          id: 1,
          at: T0,
          event: 'brief.accepted',
          decision: 'ok',
          reason: null,
          actor: 'service',
          runId: null,
          stepId: null,
          data: { via: 'tracker' },
        },
      ],
    });
    Object.assign(s.item, {
      plain: { text: 'Waiting for the person who asked to answer its questions', who: 'requester' },
      progress: { percent: 16, step: 'plan' },
    });
    const same = '16% · Waiting for the person who asked to answer its questions · the person who asked acts next';
    const lines = summarizeItemStatus(s, NOW, 'more');
    expect(lines[1]).toBe(same);
    expect(lines).toContain(`next: answer: factory answer ${s.item.key}`);
    expect(renderItemHeader(s, NOW).split('\n')[1]).toBe(same);
  });

  it('an ended request names nobody', () => {
    const s = itemStatus({ state: 'merged' });
    Object.assign(s.item, { plain: { text: 'Merged', who: 'nobody' }, progress: { percent: 100, step: 'live' } });
    expect(renderItemHeader(s, NOW).split('\n')[1]).toBe('100% · Merged');
  });
});

describe('--watch (V1 plan, item 8)', () => {
  let t: TestEnv;
  beforeEach(async () => {
    t = await makeTestEnv();
  });
  afterEach(() => t.cleanup());

  it('a sentence that changes alone is printed once, without the header', async () => {
    const said = (text: string, who: 'factory' | 'owner') => {
      const s = itemStatus({ state: 'queued', run: run({ state: 'queued' }) });
      return { ...s, item: { ...s.item, plain: { text, who }, progress: { percent: 33, step: 'build' as const } } };
    };
    const answers = [
      said('Waiting for a free machine', 'factory'),
      said('Waiting: the factory is paused', 'owner'),
      said('Waiting: the factory is paused', 'owner'),
      itemStatus({ state: 'merged', run: run({ state: 'done' }) }),
    ];
    t.server.on('status', (_i, n) => answers[Math.min(n, answers.length) - 1] as ItemStatus);
    expect(await t.run('status', 'ASF-1', '--watch')).toBe(0);
    const out = t.stdout().split('\n');
    expect(out.filter((l) => l.startsWith('33% · '))).toEqual([
      '33% · Waiting for a free machine · the factory acts next',
      '33% · Waiting: the factory is paused · the owner acts next',
    ]);
    expect(out.filter((l) => l.startsWith('state: '))).toEqual(['state: queued', 'state: merged']);
  });
});
