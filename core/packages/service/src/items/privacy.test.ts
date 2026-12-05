// v0.8 security review 2 (plan-v0.8 3.2): a public tracker repo is refused while an app repo is
// private, or anything is unreadable: no create, no poll, no "Merged", before the adapter is called.
import type { Repo } from '@asf/api';
import { TrackerError } from '@asf/seams';
import { FakeTracker } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import { privateTracker, TRACKER_PUBLIC_MESSAGE, trackerPrivacy } from './privacy.js';

const TRACKER: Repo = { owner: 'acme', name: 'tracker' };
const APP: Repo = { owner: 'acme', name: 'shop' };

function forge(visibility: Record<string, boolean | 'down'>) {
  const reads: string[] = [];
  return {
    reads,
    async installation(r: Repo) {
      reads.push(r.name);
      const v = visibility[r.name];
      if (v === undefined || v === 'down') throw new Error('unavailable');
      return { permissions: {}, ownerId: 1, private: v };
    },
  };
}

describe('the tracker privacy guard', () => {
  it('trackerPrivacy: private passes; public passes only beside public apps; anything unread refuses', async () => {
    const at = (v: Record<string, boolean | 'down'>, apps: Repo[] | null = [APP]) =>
      trackerPrivacy({ forge: forge(v), trackerRepo: TRACKER, appRepos: () => apps });
    expect(await at({ tracker: true, shop: false })).toBe('ok');
    expect(await at({ tracker: false, shop: false })).toBe('ok');
    expect(await at({ tracker: false, shop: true })).toBe('public');
    expect(await at({ tracker: false }, null)).toBe('public');
    expect(await at({ tracker: 'down', shop: true })).toBe('unreadable');
    expect(await at({ tracker: false, shop: 'down' })).toBe('unreadable');
  });

  it('a public tracker beside a private app: create, poll and Merged refused before the adapter', async () => {
    const t = new FakeTracker({ keyPrefix: 'GH' });
    const f = forge({ tracker: false, shop: true });
    const warned: string[] = [];
    const g = privateTracker(t, { forge: f, trackerRepo: TRACKER, appRepos: () => [APP], warn: (e) => warned.push(e) });
    const refused = { name: 'TrackerError', code: 'unavailable', message: TRACKER_PUBLIC_MESSAGE };
    await expect(
      g.create({
        kind: 'event',
        app: 'shop',
        event: { kind: 'security-update', app: 'shop', ref: 'GHSA-xxxx-xxxx-xxxx', severity: 'high' } as never,
      }),
    ).rejects.toMatchObject(refused);
    await expect(g.changedSince(null)).rejects.toBeInstanceOf(TrackerError);
    await expect(g.setMerged('GH-1', 'https://github.com/acme/shop/pull/1')).rejects.toMatchObject(refused);
    expect((await t.changedSince(null)).items).toEqual([]);
    expect(warned).toEqual(['tracker.public-refused', 'tracker.public-refused', 'tracker.public-refused']);
    expect(g.keyPrefix).toBe('GH');
  });

  // AU-2: a status comment is a write, refused as the others; reading comments publishes nothing.
  it('a public tracker beside a private app: a status comment is refused before the adapter', async () => {
    const t = new FakeTracker({ keyPrefix: 'GH' });
    const key = t.fileAs({ kind: 'person', forgeId: 7 }, { title: 't', body: 'b' });
    const g = privateTracker(t, {
      forge: forge({ tracker: false, shop: true }),
      trackerRepo: TRACKER,
      appRepos: () => [APP],
    });
    await expect(g.comment?.(key, 'On it')).rejects.toMatchObject({
      code: 'unavailable',
      message: TRACKER_PUBLIC_MESSAGE,
    });
    expect(t.commentsOn(key)).toEqual([]);
    expect(await g.comments?.(key, new Date(0))).toEqual([]);
  });

  it('a private tracker: every call reaches the adapter', async () => {
    const t = new FakeTracker({ keyPrefix: 'GH' });
    const g = privateTracker(t, { forge: forge({ tracker: true }), trackerRepo: TRACKER, appRepos: () => [APP] });
    const facts = await g.create({ kind: 'request', app: 'shop', title: 'A title', body: 'A body' });
    expect((await g.changedSince(null)).items.map((i) => i.key)).toEqual([facts.key]);
  });

  // Autonomy review fixes (AU-1): reading the accept signals publishes nothing, so it passes through.
  it('passes acceptSignals through (a /accept on the issue still reaches AU-1)', async () => {
    const t = new FakeTracker({ keyPrefix: 'GH' });
    const g = privateTracker(t, { forge: forge({ tracker: true }), trackerRepo: TRACKER, appRepos: () => [APP] });
    const key = t.fileAs({ kind: 'person', forgeId: 7 }, { title: 't', body: 'b' });
    const at = new Date('2026-12-01T10:00:00Z');
    t.signal(key, { kind: 'comment', actor: { kind: 'person', forgeId: 7 }, login: 'owner', at });
    expect(typeof g.acceptSignals).toBe('function');
    expect(await g.acceptSignals?.(key)).toEqual([{ kind: 'comment', actorId: 7, actorLogin: 'owner', at }]);
  });
});
