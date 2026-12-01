// v0.5 (V5-5): `close`, the agent-raised rows and counts, the auto-merge report. Acceptance: no
// post holds raised text (inv-41); a private raise is only ever a count.
import {
  ApiError,
  type DigestView,
  DigestViewSchema,
  KEY_BLOCK_DAYS,
  NEEDS_YOU_RAISED_MAX,
  type NeedsYouRow,
  PERSON_CLOSE_REASONS,
  V05_ACTION_ERRORS,
} from '@asf/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseCommand } from './commands.js';
import { startDoor } from './door.js';
import { createNotifier } from './notifier.js';
import * as t from './templates.js';
import { FakeSlack, ownerMessage, PIN } from './testing/fake-slack.js';
import {
  digestView,
  factoryStatus,
  itemStatus,
  memoryLogger,
  needsYou,
  openItem,
  RUN_ID,
  rawLogger,
} from './testing/fixtures.js';
import { createStubApi, type StubApi } from './testing/stub-api.js';

/** What triage could copy from the raised title into the brief title: it must reach no post. */
const CANARY = 'RAISED-CANARY-7f3a title from the agent';

function raisedRow(n: number, over: Partial<Extract<NeedsYouRow, { kind: 'raised' }>> = {}): NeedsYouRow {
  return {
    kind: 'raised',
    id: `raised:ASF-${n}`,
    key: `ASF-${n}`,
    app: 'my-app',
    raisedBy: 'core:implementer',
    evidence: 'checked',
    occurrences: 1,
    ...over,
  };
}

function agentItem(over: Parameters<typeof itemStatus>[0] = {}) {
  return itemStatus({
    ...over,
    item: {
      key: 'ASF-31',
      state: 'triaged',
      title: CANARY,
      origin: 'agent',
      evidence: 'checked',
      occurrences: 2,
      ...over.item,
    },
  });
}

describe('close: parsing', () => {
  it.each([
    ['close ASF-31 not-worth-it', 'not-worth-it'],
    ['close asf-31 wrong', 'wrong'],
    ['close ASF-31 --reason later', 'later'],
    ['close ASF-31 --reason=duplicate', 'duplicate'],
    ['close ASF-31 LATER', 'later'],
  ])('%s', (text, reason) => {
    expect(parseCommand(text)).toEqual({ kind: 'close', key: 'ASF-31', reason });
  });

  it('a person cannot pass expired, nor an unknown reason, nor none', () => {
    for (const text of ['close ASF-31 expired', 'close ASF-31 nope', 'close ASF-31', 'close ASF-31 --reason']) {
      expect(parseCommand(text)).toEqual({ kind: 'help', problem: 'bad-reason' });
    }
  });

  it('a bad key or extra words start nothing', () => {
    expect(parseCommand('close')).toEqual({ kind: 'help', problem: 'bad-key' });
    expect(parseCommand('close nope wrong')).toEqual({ kind: 'help', problem: 'bad-key' });
    expect(parseCommand('close ASF-31 wrong now')).toEqual({ kind: 'help', problem: 'bad-arguments' });
  });

  it('the help names every person reason and only those', () => {
    const h = t.help('bad-reason');
    for (const r of PERSON_CLOSE_REASONS) expect(h).toContain(r);
    expect(h).not.toContain('expired');
  });
});

describe('close: the door', () => {
  let slack: FakeSlack;
  let stub: StubApi;

  beforeEach(async () => {
    slack = new FakeSlack();
    stub = createStubApi();
    stub.on('close', (i) => ({ key: i.key, state: 'cancelled', reason: i.reason }));
    await startDoor({ port: slack, api: stub.client(), pin: PIN, logger: rawLogger() });
  });

  it('calls close once and answers with the block window', async () => {
    await slack.deliver(ownerMessage('close ASF-31 not-worth-it'));
    expect(stub.calls.map((c) => [c.name, c.body, c.door])).toEqual([
      ['close', { key: 'ASF-31', reason: 'not-worth-it' }, 'slack'],
    ]);
    expect(slack.posts).toEqual([
      `ASF-31: closed (not-worth-it). The agent cannot raise the same finding again for ${KEY_BLOCK_DAYS['not-worth-it']} days.`,
    ]);
  });

  it('later blocks for 14 days', async () => {
    await slack.deliver(ownerMessage('close ASF-31 later'));
    expect(slack.posts[0]).toContain('for 14 days');
  });

  it('a bad reason calls nothing', async () => {
    await slack.deliver(ownerMessage('close ASF-31 expired'));
    expect(stub.calls).toEqual([]);
    expect(slack.posts[0]).toContain('Close needs one reason');
  });

  it.each(Object.entries(V05_ACTION_ERRORS))(
    'a %s refusal gets its code, rule and fixed advice',
    async (rule, code) => {
      stub.on('close', () => {
        throw new ApiError(code, 'fixed', rule);
      });
      await slack.deliver(ownerMessage('close ASF-31 wrong'));
      expect(slack.posts[0]).toMatch(new RegExp(`^Refused \\(${code}: ${rule}\\)\\. \\S`));
    },
  );
});

describe('needs-you: agent-raised rows (max 3, checked only) and counts', () => {
  it('a raised row is the key, app, agent, label and count, with the accept and close commands', () => {
    expect(t.needsYouRow(raisedRow(31, { occurrences: 2 }))).toBe(
      'ASF-31 raised by core:implementer · my-app · evidence checked · 2 occurrences · read and accept on the CLI: `factory accept ASF-31` · or close here: `close ASF-31 <reason>`',
    );
  });

  it(`at most ${NEEDS_YOU_RAISED_MAX} raised rows, the rest and the other raised items as counts`, () => {
    const rows = [1, 2, 3, 4, 5].map((n) => raisedRow(n));
    const out = t.needsYou(needsYou(rows, { raisedTotal: 6, raisedUnverified: 2, raisedPending: 1, raisedPrivate: 4 }));
    for (const n of [1, 2, 3]) expect(out).toContain(`ASF-${n} raised by`);
    for (const n of [4, 5]) expect(out).not.toContain(`ASF-${n} `);
    expect(out).toContain('Needs you (3):');
    expect(out).toContain(
      'Agent-raised, not listed: 3 more agent-raised item(s) to decide · 2 unverified · 1 waiting for the evidence check · 4 private.',
    );
  });

  it('no counts line when every raised count is zero or absent (an older service)', () => {
    expect(t.needsYou(needsYou([]))).toBe('Nothing needs you.');
    expect(t.needsYou(needsYou([], { raisedTotal: 0, raisedUnverified: 0, raisedPending: 0, raisedPrivate: 0 }))).toBe(
      'Nothing needs you.',
    );
  });

  it('a private raise is a count only, even when it is all there is', () => {
    expect(t.needsYou(needsYou([], { raisedTotal: 0, raisedPrivate: 1 }))).toBe(
      'Nothing needs you.\nAgent-raised, not listed: 1 private.',
    );
  });
});

describe('status: origin, evidence and the auto-merge report; never an agent item title', () => {
  it('an agent item: the title is replaced, the label and occurrences shown', () => {
    const out = t.itemStatus(agentItem());
    expect(out).not.toContain('CANARY');
    expect(out).toContain(`ASF-31 ${t.AGENT_TITLE}`);
    expect(out).toContain('agent-raised · evidence checked · 2 occurrences');
  });

  it('an agent item whose check has not run, and an unverified one', () => {
    expect(t.itemStatus(agentItem({ item: { evidence: null } }))).toContain('evidence not checked yet');
    expect(t.itemStatus(agentItem({ item: { evidence: 'unverified', occurrences: 1 } }))).toContain(
      'agent-raised · evidence unverified · 1 occurrence',
    );
  });

  it("a person's item keeps its title and has no origin line", () => {
    const out = t.itemStatus(itemStatus({ item: { title: 'Add a flag', origin: 'person', evidence: null } }));
    expect(out).toContain('“Add a flag”');
    expect(out).not.toContain('agent-raised');
  });

  it('would auto-merge: no, with its blockers in order; yes, as report only; nothing before the tier', () => {
    const run = {
      id: RUN_ID,
      state: 'waiting' as const,
      waitKind: 'review' as const,
      reason: null,
      branch: 'factory/ASF-27-0b0d7a52',
      prNumber: null,
      prUrl: null,
      tier: 'approve-merge' as const,
      fixSteps: 0,
      turns: 3,
      harnessVersion: '2.1.0',
      modelId: 'claude-sonnet-x',
      createdAt: '2026-11-30T10:00:00.000Z',
      elapsedMs: 1000,
    };
    const no = t.itemStatus(
      itemStatus({
        item: { key: 'ASF-27', tier: 'approve-merge' },
        run: { ...run, wouldAutoMerge: false, autoMergeBlockers: ['coverage-unknown', 'agent-raised'] },
      }),
    );
    expect(no).toContain('tier approve-merge · would auto-merge: no (coverage-unknown, agent-raised)');
    const yes = t.itemStatus(itemStatus({ run: { ...run, wouldAutoMerge: true, autoMergeBlockers: [] } }));
    expect(yes).toContain('would auto-merge: yes (report only; merges on your approval)');
    expect(t.itemStatus(itemStatus({ run: { ...run, wouldAutoMerge: null } }))).not.toContain('auto-merge');
    expect(t.itemStatus(itemStatus({ run }))).not.toContain('auto-merge');
  });

  it('the open items list: the agent label, would auto-merge, never the agent title', () => {
    const out = t.factoryStatus(
      factoryStatus({
        items: [
          openItem({ key: 'ASF-31', title: CANARY, origin: 'agent', evidence: 'checked', occurrences: 1 }),
          openItem({ key: 'ASF-27', state: 'in_review', title: 'Docs', tier: 'approve-merge', wouldAutoMerge: true }),
        ],
      }),
      new Date(),
    );
    expect(out).not.toContain('CANARY');
    expect(out).toContain('• ASF-31 created · agent-raised, evidence checked');
    expect(out).toContain('• ASF-27 in_review · tier approve-merge · would auto-merge · “Docs”');
  });
});

describe('digest: agent requests per agent and the auto-merge report', () => {
  const v: DigestView = digestView({
    needsYou: [{ key: 'ASF-31', app: 'my-app', kind: 'raised', ageDays: 1 }],
    needsYouMore: 0,
    unverified: 2,
    raised: [
      {
        raisedBy: 'core:implementer',
        raised: 4,
        private: 1,
        accepted: 1,
        closed: { wrong: 1, 'not-worth-it': 0, duplicate: 0, later: 1 },
        expired: 0,
        undecided: 1,
      },
    ],
    autoMerge: {
      would: 2,
      total: 7,
      byBlocker: [
        { blocker: 'coverage-unknown', count: 3 },
        { blocker: 'path-outside', count: 2 },
      ],
      laterChanged: 1,
    },
  });

  it('the fixture is a valid DigestView', () => {
    expect(DigestViewSchema.safeParse(v).success).toBe(true);
  });

  it('prints both blocks as counts', () => {
    const out = t.digest(v);
    expect(out).toContain('• ASF-31 · my-app · raised · 1 day');
    expect(out).toContain(
      'Agent requests:\n• core:implementer · raised 4 (1 private) · accepted 1 · closed wrong 1, later 1 · expired 0 · undecided 1',
    );
    expect(out).toContain(
      'Would auto-merge (report only): 2 of 7 · later changed 1 · every change merged on your approval',
    );
    expect(out).toContain('Blockers: coverage-unknown 3 · path-outside 2');
    expect(out).toContain('unverified: 2');
  });

  it('an older service (no raised, no autoMerge) prints neither block', () => {
    const out = t.digest(digestView());
    expect(out).not.toContain('Agent requests');
    expect(out).not.toContain('auto-merge');
  });
});

describe('no post holds raised text (inv-41)', () => {
  it('the door: status of an agent item, the open items and needs-you', async () => {
    const slack = new FakeSlack();
    const stub = createStubApi();
    stub.on('status', (i) =>
      i.key
        ? agentItem({ item: { key: i.key } })
        : factoryStatus({ items: [openItem({ key: 'ASF-31', title: CANARY, origin: 'agent', evidence: 'checked' })] }),
    );
    stub.on('needsYou', () => needsYou([raisedRow(31)], { raisedTotal: 1, raisedPrivate: 2 }));
    await startDoor({ port: slack, api: stub.client(), pin: PIN, logger: rawLogger() });
    for (const text of ['status ASF-31', 'status', 'needs-you']) await slack.deliver(ownerMessage(text));
    expect(slack.posts).toHaveLength(3);
    for (const p of slack.posts) expect(p).not.toContain('CANARY');
    expect(slack.posts[2]).toContain('ASF-31 raised by core:implementer');
    expect(slack.posts[2]).toContain('2 private');
  });

  it('the notifier: a new raised row, an agent item changing state, the row clearing', async () => {
    const stub = createStubApi();
    let rows: NeedsYouRow[] = [];
    let items = [openItem({ key: 'ASF-31', title: CANARY, origin: 'agent', evidence: null })];
    stub.on('needsYou', () => needsYou(rows, { raisedTotal: rows.length, raisedPrivate: 1 }));
    stub.on('status', (i) =>
      i.key ? agentItem({ item: { key: i.key, state: 'cancelled' } }) : factoryStatus({ items }),
    );
    const posts: string[] = [];
    const n = createNotifier({
      api: stub.client(),
      post: async (p) => {
        posts.push(p);
        return true;
      },
      logger: memoryLogger(),
    });
    await n.tick();
    rows = [raisedRow(31)];
    items = [openItem({ key: 'ASF-31', state: 'triaged', title: CANARY, origin: 'agent', evidence: 'checked' })];
    await n.tick();
    rows = [];
    items = [];
    await n.tick();
    expect(posts.some((p) => p.startsWith('Needs you: ASF-31 raised by core:implementer'))).toBe(true);
    expect(posts).toContain('Cleared: ASF-31 raised item (accepted, closed or expired).');
    for (const p of posts) expect(p).not.toContain('CANARY');
  });
});
