// The poll of one label (plan 3.2) on the fake Issues server with a page size of 2: keyset
// paging, runs of equal `updated_at`, the per-poll bound, changes made while a poll pages, and a
// seeded random history in which no change may be lost.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ItemFacts } from './proposed-contract.js';
import { TrackerError } from './proposed-contract.js';
import { MEMBER, makeEnv, OWNER, type TestEnv, TRACKER } from './testing/setup.js';

vi.setConfig({ testTimeout: 60_000 });

let env: TestEnv | null = null;

afterEach(async () => {
  if (env) {
    expect(env.gh.writes.filter((w) => !w.path.endsWith('/access_tokens'))).toEqual([]);
    await env.cleanup();
  }
  env = null;
});

function setup(o: Parameters<typeof makeEnv>[0] = {}): TestEnv {
  env = makeEnv(o);
  return env;
}

const keys = (items: ItemFacts[]): string[] => items.map((i) => i.key);

describe('changedSince', () => {
  it('pages through every labelled issue, oldest change first, skipping pull requests', async () => {
    const { gh, tracker } = setup();
    const want: string[] = [];
    for (let k = 0; k < 7; k++) {
      want.push(`GH-${gh.fileIssue(TRACKER, MEMBER, { title: `i${k}`, labels: ['factory'] })}`);
      gh.openPullRequest(TRACKER, MEMBER, ['factory']);
      gh.fileIssue(TRACKER, MEMBER, { title: 'unlabelled' });
      gh.advance(1);
    }
    const r = await tracker.changedSince(null);
    expect(keys(r.items)).toEqual(want);
    expect(r.cursor).toBe('gh1:2026-11-02T09:00:06Z');
    // The label filter is GitHub's, and every list call carried it.
    const lists = gh.calls.filter((c) => c.path.startsWith('/repos/acme/tracker/issues?'));
    expect(lists.length).toBeGreaterThan(3);
    for (const c of lists) expect(new URL(c.path, 'https://x').searchParams.get('labels')).toBe('factory');
  });

  it('an empty tracker gives a cursor that finds later items', async () => {
    const { gh, tracker } = setup();
    const r = await tracker.changedSince(null);
    expect(r.items).toEqual([]);
    const n = gh.fileIssue(TRACKER, MEMBER, { title: 'late', labels: ['factory'] });
    expect(keys((await tracker.changedSince(r.cursor)).items)).toEqual([`GH-${n}`]);
  });

  it('a run of issues sharing one updated_at longer than a page is read whole', async () => {
    const { gh } = setup();
    const tracker = env?.make({ maxItemsPerPoll: 1 });
    if (!tracker) throw new Error('setup');
    const all = Array.from(
      { length: 5 },
      (_, k) => `GH-${gh.fileIssue(TRACKER, MEMBER, { title: `t${k}`, labels: ['factory'] })}`,
    );
    // The bound stops the first poll after one page; the next reads the rest of the run whole.
    const first = await tracker.changedSince(null);
    expect(keys(first.items)).toEqual(all.slice(0, 2));
    const again = await tracker.changedSince(first.cursor);
    expect(keys(again.items)).toEqual(all);
    gh.advance(5);
    const later = gh.fileIssue(TRACKER, MEMBER, { title: 'later', labels: ['factory'] });
    const second = await tracker.changedSince(again.cursor);
    expect(keys(second.items)).toContain(`GH-${later}`);
  });

  it('the per-poll bound holds, and successive polls lose nothing', async () => {
    const { gh } = setup();
    const tracker = env?.make({ maxItemsPerPoll: 3 });
    if (!tracker) throw new Error('setup');
    const all: string[] = [];
    for (let k = 0; k < 11; k++) {
      all.push(`GH-${gh.fileIssue(TRACKER, MEMBER, { title: `t${k}`, labels: ['factory'] })}`);
      gh.advance(1);
    }
    const seen = new Set<string>();
    let cursor: string | null = null;
    for (let k = 0; k < 10; k++) {
      const r = await tracker.changedSince(cursor);
      // The bound stops at a page whose tail passes it: at most bound + one page (2) + overlap.
      expect(r.items.length).toBeLessThanOrEqual(3 + 2 + 1);
      for (const i of r.items) seen.add(i.key);
      if (r.cursor === cursor) break;
      cursor = r.cursor;
    }
    expect([...seen].sort()).toEqual([...all].sort());
  });

  it('an issue updated while the poll pages cannot push another past it unseen', async () => {
    const { gh, tracker } = setup();
    const all: number[] = [];
    for (let k = 0; k < 6; k++) {
      all.push(gh.fileIssue(TRACKER, MEMBER, { title: `t${k}`, labels: ['factory'] }));
      gh.advance(1);
    }
    let fired = false;
    gh.onRequest = (method, path, q) => {
      if (!fired && method === 'GET' && path.endsWith('/issues') && q.get('since') !== null) {
        fired = true;
        gh.advance(1);
        // The first issue moves to the end of the order: an offset pager would now skip one.
        gh.close(TRACKER, all[0] as number, 'completed', OWNER.id);
      }
    };
    const first = await tracker.changedSince(null);
    gh.onRequest = null;
    const second = await tracker.changedSince(first.cursor);
    const union = new Set([...keys(first.items), ...keys(second.items)]);
    expect([...union].sort()).toEqual(all.map((n) => `GH-${n}`).sort());
    const latest = [...first.items, ...second.items].filter((i) => i.key === `GH-${all[0]}`).at(-1);
    expect(latest?.status).toBe('completed');
  });

  it('refuses a cursor that is not its own', async () => {
    const { tracker } = setup();
    for (const c of ['fake:1', 'gh1:yesterday', 'gh1:', '2026-11-02T09:00:00Z']) {
      const err = await tracker.changedSince(c).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(TrackerError);
      expect((err as TrackerError).code).toBe('bad-input');
    }
  });

  it('a seeded random history: every item is last seen in its real state', async () => {
    for (const seed of [1, 7, 42]) {
      const local = makeEnv({ pageSize: 2 });
      const { gh } = local;
      const tracker = local.make({ maxItemsPerPoll: 3 });
      try {
        let s = seed;
        const rnd = (n: number): number => {
          s = (s * 1103515245 + 12345) % 2147483648;
          return s % n;
        };
        const nums: number[] = [];
        const lastSeen = new Map<string, ItemFacts>();
        let cursor: string | null = null;
        const poll = async (): Promise<void> => {
          const r = await tracker.changedSince(cursor);
          for (const i of r.items) lastSeen.set(i.key, i);
          cursor = r.cursor;
        };
        const mutate = (): void => {
          const op = rnd(5);
          if (op === 0 || nums.length === 0) {
            nums.push(gh.fileIssue(TRACKER, MEMBER, { title: 't', labels: ['factory'] }));
            return;
          }
          const n = nums[rnd(nums.length)] as number;
          const st = gh.issue(TRACKER, n).state;
          if (op === 1 && st === 'open') gh.close(TRACKER, n, rnd(2) ? 'completed' : 'not_planned', OWNER.id);
          else if (op === 2 && st === 'closed') gh.reopen(TRACKER, n, OWNER.id);
          else if (op === 3) gh.label(TRACKER, n, `l${rnd(3)}`, OWNER.id);
          else gh.comment(TRACKER, n, OWNER.id, 'c');
        };
        gh.onRequest = (method, path) => {
          if (method === 'GET' && path.endsWith('/issues') && rnd(3) === 0) mutate();
        };
        for (let step = 0; step < 60; step++) {
          if (rnd(3) === 0) gh.advance(1);
          mutate();
          if (rnd(4) === 0) await poll();
        }
        gh.onRequest = null;
        for (let k = 0; k < 30; k++) await poll();
        const truth = await tracker.facts(nums.map((n) => `GH-${n}`));
        for (const f of truth) expect(lastSeen.get(f.key)).toEqual(f);
      } finally {
        await local.cleanup();
      }
    }
  });
});
