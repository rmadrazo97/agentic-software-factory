// The tracker door's reads cost no allowance while nothing changes: an hour of the service's polling
// of a nearly idle factory, counted as GitHub counts (every answer but a 304), and a change seen at
// the very next read.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestHook } from './options.js';
import { MEMBER, makeEnv, OWNER, type TestEnv, TRACKER } from './testing/setup.js';

let env: TestEnv | null = null;
afterEach(async () => {
  vi.useRealTimers();
  await env?.cleanup();
  env = null;
});

function setup(o: Parameters<typeof makeEnv>[0] = { pageSize: 100 }): TestEnv {
  env = makeEnv(o);
  return env;
}

/** The statuses of the GETs made since `mark`. */
const statuses = (e: TestEnv, mark: number) =>
  e.gh.calls
    .slice(mark)
    .filter((c) => c.method === 'GET')
    .map((c) => c.status);

describe('conditional tracker reads', () => {
  it('an idle hour: 25 merged items, 4 waiting plans, 7 open questions', async () => {
    const { gh, tracker } = setup();
    const keys = Array.from({ length: 36 }, (_, i) => {
      const n = gh.fileIssue(TRACKER, MEMBER, { title: `i${i}`, labels: ['factory'] });
      gh.label(TRACKER, n, 'Merged', OWNER.id);
      return `GH-${n}`;
    });
    const merged = keys.slice(0, 25);
    const since = new Date('2026-11-01T00:00:00Z');
    let cursor = (await tracker.changedSince(null)).cursor;
    const mark = gh.calls.length;
    for (let minute = 0; minute < 60; minute += 1) {
      await tracker.facts(merged); // the weekly digest, asked for by the console
      for (const k of keys.slice(25, 29)) await tracker.acceptSignals(k);
      cursor = (await tracker.changedSince(cursor)).cursor;
      if (minute % 2 === 1) continue;
      for (const k of merged) await tracker.comments(k, since); // follow-ups
      for (const k of keys.slice(29)) {
        await tracker.comments(k, since);
        await tracker.authorOf(k);
      }
    }
    const all = statuses(env as TestEnv, mark);
    const paid = all.filter((s) => s !== 304).length;
    // Before, every one of them was paid.
    expect(all.length).toBeGreaterThan(5000);
    expect(paid).toBeLessThan(150);
  }, 120_000);

  it('a new comment and state are in the next read (retries and throttling on, as the service runs)', async () => {
    const { gh, tracker } = setup({ pageSize: 100, tracker: { retries: 1, throttle: true } });
    const n = gh.fileIssue(TRACKER, MEMBER, { title: 't', labels: ['factory'] });
    const key = `GH-${n}`;
    expect(await tracker.acceptSignals(key)).toEqual([]);
    const mark = gh.calls.length;
    expect(await tracker.acceptSignals(key)).toEqual([]);
    expect(statuses(env as TestEnv, mark)).toEqual([304, 304, 304]);
    gh.advance();
    gh.comment(TRACKER, n, OWNER.id, '/accept');
    expect(await tracker.acceptSignals(key)).toHaveLength(1);
    gh.advance();
    gh.close(TRACKER, n, 'completed', OWNER.id);
    expect((await tracker.facts([key]))[0]?.status).toBe('completed');
    gh.delete(TRACKER, n);
    expect(await tracker.facts([key])).toEqual([]);
  });

  it('a full last page is read again, so the item that opens a new page is seen', async () => {
    const { gh, tracker } = setup();
    const n = gh.fileIssue(TRACKER, MEMBER, { title: 't', labels: ['factory'] });
    const since = new Date('2026-11-01T00:00:00Z');
    for (let i = 0; i < 100; i += 1) gh.comment(TRACKER, n, MEMBER.id, `c${i}`);
    expect(await tracker.comments(`GH-${n}`, since)).toHaveLength(100);
    gh.comment(TRACKER, n, OWNER.id, 'the 101st');
    expect((await tracker.comments(`GH-${n}`, since)).at(-1)?.body).toBe('the 101st');
  });

  it('a renewed token costs one paid read per address, then unchanged reads are free again', async () => {
    const { gh, tracker } = setup();
    const key = `GH-${gh.fileIssue(TRACKER, MEMBER, { title: 't', labels: ['factory'] })}`;
    const read = async () => {
      const mark = gh.calls.length;
      await tracker.acceptSignals(key);
      return statuses(env as TestEnv, mark);
    };
    await read();
    expect(await read()).toEqual([304, 304, 304]);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 60 * 60_000 });
    expect(await read()).toEqual([200, 200, 200]);
    expect(gh.minted).toHaveLength(2);
    expect(await read()).toEqual([304, 304, 304]);
  });

  it('a token refused by the limit reads as rate-limited, and the installation stays known', async () => {
    const { gh, tracker } = setup();
    const key = `GH-${gh.fileIssue(TRACKER, MEMBER, { title: 't' })}`;
    gh.fail({ method: 'POST', path: /access_tokens$/, status: 429 });
    await expect(tracker.rawText(key)).rejects.toMatchObject({ code: 'rate-limited' });
    await tracker.rawText(key);
    expect(gh.calls.filter((c) => c.path.endsWith('/installation'))).toHaveLength(1);
  });

  it('the allowance hook sees every call with its account, 304s too, and can refuse it', async () => {
    const seen: string[] = [];
    let refuse = false;
    const hook =
      (owner: string | null): RequestHook =>
      async (request, options) => {
        if (refuse) throw Object.assign(new Error('used up'), { status: 429 });
        try {
          return await request(options);
        } catch (e) {
          seen.push(`${owner} ${(e as { status: number }).status}`);
          throw e;
        }
      };
    const { gh, tracker } = setup({ pageSize: 100, tracker: { allowanceHook: hook } });
    const key = `GH-${gh.fileIssue(TRACKER, MEMBER, { title: 't' })}`;
    await tracker.rawText(key);
    await tracker.rawText(key);
    expect(seen).toEqual(['acme 304']);
    refuse = true;
    const mark = gh.calls.length;
    await expect(tracker.rawText(key)).rejects.toMatchObject({ code: 'rate-limited' });
    expect(gh.calls.length).toBe(mark);
  });
});
