// CHT-4: the external view holds six words and a key, never text or names, and a per-agent
// switch turns it off; with no agent registered it is served to no one. Decision 64: a failed item
// reads `failed` and one fixed reason category from a closed table, and no free text of the
// failure reaches the view, whatever field it sits in.
import { ITEM_STATES, RUN_REASONS } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { FAILED_REASONS, STATUS_WORDS } from './contract.js';
import {
  type ExternalItemInput,
  externalStatus,
  FAILED_REASON_FALLBACK,
  FAILED_REASON_OF,
  failedReason,
  staticAgentRegistry,
  statusWord,
} from './external-status.js';

const items: ExternalItemInput[] = [
  { key: 'ASF-1', state: 'triaged', accepted: false },
  { key: 'ASF-2', state: 'running', accepted: true },
  { key: 'ASF-3', state: 'in_review', accepted: true },
  { key: 'ASF-4', state: 'merged', accepted: true },
  { key: 'ASF-5', state: 'cancelled', accepted: false, reason: 'closed' },
  { key: 'ASF-6', state: 'failed', accepted: true, reason: 'checks' },
];

describe('statusWord', () => {
  it('maps every item state to one of the six words', () => {
    for (const s of ITEM_STATES) {
      for (const a of [true, false]) expect(STATUS_WORDS).toContain(statusWord(s, a));
    }
    expect(items.map((i) => statusWord(i.state, i.accepted))).toEqual([
      'queued',
      'accepted',
      'in review',
      'done',
      'declined',
      'failed',
    ]);
  });

  it('reads a failed item as `failed`, no longer `declined` (decision 64); cancelled stays `declined`', () => {
    for (const a of [true, false]) {
      expect(statusWord('failed', a)).toBe('failed');
      expect(statusWord('cancelled', a)).toBe('declined');
    }
  });
});

describe('failedReason (decision 64: a closed table)', () => {
  it('maps every run reason code to one fixed category, and every category is used', () => {
    expect(Object.keys(FAILED_REASON_OF).sort()).toEqual([...RUN_REASONS].sort());
    for (const r of RUN_REASONS) expect(FAILED_REASONS).toContain(failedReason(r));
    expect([...new Set(Object.values(FAILED_REASON_OF))].sort()).toEqual([...FAILED_REASONS].sort());
    expect(Object.isFrozen(FAILED_REASON_OF)).toBe(true);
  });

  it('reads the categories the owner named', () => {
    expect(failedReason('checks')).toBe('checks did not pass');
    expect(failedReason('ci-check')).toBe('checks did not pass');
    expect(failedReason('limit')).toBe('over limit');
    expect(failedReason('preflight')).toBe('could not start');
    expect(failedReason('forbidden-path')).toBe('needs a person');
  });

  it('reads anything not in the table as the fallback, never as itself', () => {
    for (const r of [
      null,
      undefined,
      '',
      'CHECKS',
      'checks ',
      'checks: npm test failed',
      '__proto__',
      'toString',
      'constructor',
      42,
      {},
      ['checks'],
    ]) {
      expect(failedReason(r)).toBe(FAILED_REASON_FALLBACK);
    }
  });
});

describe('externalStatus', () => {
  const registry = staticAgentRegistry({ 'agent-on': { statusView: true }, 'agent-off': { statusView: false } });

  it('serves keys and words only to a registered agent whose switch is on', async () => {
    const r = await externalStatus('agent-on', registry, items);
    expect(r).toEqual({
      ok: true,
      view: {
        view: 'external',
        items: [
          { key: 'ASF-1', word: 'queued' },
          { key: 'ASF-2', word: 'accepted' },
          { key: 'ASF-3', word: 'in review' },
          { key: 'ASF-4', word: 'done' },
          { key: 'ASF-5', word: 'declined' },
          { key: 'ASF-6', word: 'failed', reason: 'checks did not pass' },
        ],
      },
    });
  });

  it('is off for an agent switched off, an unregistered agent, and when none is registered', async () => {
    expect(await externalStatus('agent-off', registry, items)).toEqual({ ok: false, reason: 'switched-off' });
    expect(await externalStatus('someone', registry, items)).toEqual({ ok: false, reason: 'unregistered' });
    expect(await externalStatus('__proto__', registry, items)).toEqual({ ok: false, reason: 'unregistered' });
    expect(await externalStatus('agent-on', staticAgentRegistry({}), items)).toEqual({
      ok: false,
      reason: 'unregistered',
    });
  });

  it('carries no title, name, login, app or text even when the rows hold them', async () => {
    const canaries = ['TITLE-CANARY', 'alice-gh', 'Alice Smith', 'shop-app', 'BRIEF-CANARY'];
    const rich = items.map((i) => ({
      ...i,
      title: 'TITLE-CANARY',
      requester: 'alice-gh',
      name: 'Alice Smith',
      app: 'shop-app',
      brief: 'BRIEF-CANARY',
    }));
    const r = await externalStatus('agent-on', registry, rich);
    const text = JSON.stringify(r);
    for (const c of canaries) expect(text).not.toContain(c);
    if (!r.ok) throw new Error('refused');
    for (const i of r.view.items) {
      expect(Object.keys(i).sort()).toEqual(i.word === 'failed' ? ['key', 'reason', 'word'] : ['key', 'word']);
    }
  });

  it('shows a failed run as `failed` and a category, and no free text from any failure field', async () => {
    const canary = (field: string) => `CANARY-${field}-7731`;
    // Every field a failure leaves on the item, its run or its steps, each holding a canary: a log
    // line, a path, code, a name, a title, the check output, the commit, the reason itself.
    const failureFields = {
      title: canary('title'),
      brief: canary('brief'),
      requesterLogin: canary('login'),
      requester: canary('requester'),
      app: canary('app'),
      error: canary('error'),
      message: canary('message'),
      log: `${canary('log')}\n  at pay (src/pay.ts:12)`,
      stderr: canary('stderr'),
      stdout: canary('stdout'),
      path: `/srv/factory/runs/${canary('path')}/src/pay.ts`,
      paths: [canary('paths')],
      code: `function ${canary('code')}() {}`,
      diff: `+${canary('diff')}`,
      lastFailedCommit: canary('commit'),
      failedStep: canary('step'),
      checks: [{ name: canary('check-name'), summary: canary('check-summary') }],
      run: { reason: canary('run-reason'), error: canary('run-error'), log: canary('run-log') },
      failure: { reason: canary('failure-reason'), detail: canary('failure-detail'), file: canary('failure-file') },
    };
    const reasons: unknown[] = [
      ...RUN_REASONS,
      null,
      undefined,
      canary('reason'),
      `checks: ${canary('reason-suffix')}`,
      '__proto__',
    ];
    const failed = reasons.map((reason, n) => ({
      key: `ASF-${n + 1}`,
      state: 'failed' as const,
      accepted: true,
      ...failureFields,
      reason: reason as ExternalItemInput['reason'],
    }));
    const r = await externalStatus('agent-on', registry, failed);
    const text = JSON.stringify(r);
    expect(text).not.toContain('CANARY');
    expect(text).not.toContain('7731');
    expect(text).not.toMatch(/src\/|\/srv|function|\bat\b/);
    if (!r.ok) throw new Error('refused');
    expect(r.view.items).toHaveLength(reasons.length);
    for (const i of r.view.items) {
      expect(Object.keys(i).sort()).toEqual(['key', 'reason', 'word']);
      expect(i.word).toBe('failed');
      expect(FAILED_REASONS).toContain((i as { reason: string }).reason);
    }
    // A code outside the table reads the fallback, never itself.
    expect(r.view.items.slice(RUN_REASONS.length).map((i) => (i as { reason: string }).reason)).toEqual(
      reasons.slice(RUN_REASONS.length).map(() => FAILED_REASON_FALLBACK),
    );
  });

  it('gives no reason to an item that did not fail, even when its row holds one', async () => {
    const r = await externalStatus('agent-on', registry, [
      { key: 'ASF-1', state: 'cancelled', accepted: true, reason: 'limit' },
      { key: 'ASF-2', state: 'running', accepted: true, reason: 'checks' },
    ]);
    expect(r).toEqual({
      ok: true,
      view: {
        view: 'external',
        items: [
          { key: 'ASF-1', word: 'declined' },
          { key: 'ASF-2', word: 'accepted' },
        ],
      },
    });
  });

  it('fails rather than passes a key that is not a key', async () => {
    await expect(
      externalStatus('agent-on', registry, [{ key: 'Alice wants a refund', state: 'queued', accepted: true }]),
    ).rejects.toThrow();
  });
});
