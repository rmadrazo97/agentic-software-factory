// v0.8 (plan-v0.8 §5): the two new contract suites on their reference fakes, and FakeForge's five
// new reads. `tracker-github` runs `trackerContract` on its adapter too; `dump-s3` (V8-11) runs
// `dumpStoreContract`.
import { afterEach, describe, expect, it } from 'vitest';
import { ageFile, streamOf } from '../contract/dump-fixtures.js';
import { dumpStoreContract } from '../contract/dump-store.js';
import { trackerContract } from '../contract/tracker.js';
import { ForgeError } from '../errors.js';
import { FakeDumpStore } from './dump-store.js';
import { FakeForge, fakeRepo } from './forge.js';
import { FakeTracker } from './tracker.js';

trackerContract('FakeTracker', async () => {
  const t = new FakeTracker();
  return {
    tracker: t,
    file: async (a, text) => t.fileAs(a, text),
    complete: async (k) => t.complete(k),
    cancel: async (k) => t.cancel(k),
    reopen: async (k) => t.reopen(k),
    advance: () => t.advance(3),
    prUrl: 'https://github.com/acme/app/pull/12',
    writtenText: () => t.written.map((w) => w.text),
    statusWritesByAdapter: () => 0,
    cleanup: async () => {},
  };
});

dumpStoreContract('FakeDumpStore', async () => {
  const store = new FakeDumpStore();
  return { store, received: () => store.received };
});

describe('FakeDumpStore (inv-82)', () => {
  it('records only age files, and is down when told', async () => {
    const s = new FakeDumpStore();
    const f = ageFile();
    await s.put('asf-20261201T020000Z.dump.age', streamOf(f));
    expect(s.received.map((b) => b.subarray(0, 22).toString('latin1'))).toEqual(['age-encryption.org/v1\n']);
    s.down = 'unavailable';
    await expect(s.latest()).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('FakeForge v0.8 reads', () => {
  let forge: FakeForge | null = null;
  afterEach(async () => {
    await forge?.cleanup();
    forge = null;
  });

  it('teams: the members and the teams asked for, once each; an unknown org is not-found', async () => {
    forge = new FakeForge();
    forge.setRoster({
      org: 'Acme',
      members: [7001, 7002, 7003],
      teams: [
        { slug: 'core', memberIds: [7001, 7002] },
        { slug: 'ops', memberIds: [7003] },
      ],
    });
    expect(await forge.teams('acme', ['core', 'core', 'missing'])).toEqual({
      org: 'Acme',
      members: [7001, 7002, 7003],
      teams: [{ slug: 'core', memberIds: [7001, 7002] }],
    });
    await expect(forge.teams('other', ['core'])).rejects.toMatchObject({ code: 'not-found' });
  });

  it('codeowners: the file at the ref, in GitHub order; null with none', async () => {
    forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'README.md': 'x\n' });
    const head = (await forge.defaultBranch(repo)).sha;
    expect(await forge.codeowners(repo, head)).toBeNull();
    const next = await forge.pushAs(repo, 'main', {
      authorId: forge.owner.id,
      files: { '.github/CODEOWNERS': '/.factory/ @acme/core\n', CODEOWNERS: '* @x\n' },
    });
    expect(await forge.codeowners(repo, next)).toBe('/.factory/ @acme/core\n');
  });

  it('events, advisories and review events are scripted; events filter checks by time', async () => {
    forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'README.md': 'x\n' });
    const at = new Date('2026-12-01T10:00:00Z');
    forge.setEvents(repo, [
      {
        type: 'check',
        repo,
        branch: 'main',
        headSha: 'a'.repeat(40),
        checkRunId: 5,
        name: 'ci',
        conclusion: 'failure',
        completedAt: at,
      },
    ]);
    expect(await forge.events(repo, new Date('2026-12-01T09:00:00Z'))).toHaveLength(1);
    expect(await forge.events(repo, new Date('2026-12-01T11:00:00Z'))).toHaveLength(0);
    expect(await forge.advisories(repo)).toEqual([]);
  });

  it('failReads makes a read throw unavailable (callers fail closed)', async () => {
    forge = new FakeForge();
    forge.setRoster({ org: 'acme', members: [], teams: [] });
    forge.failReads(new Set(['teams']));
    await expect(forge.teams('acme', [])).rejects.toBeInstanceOf(ForgeError);
    await expect(forge.teams('acme', [])).rejects.toMatchObject({ code: 'unavailable' });
    forge.failReads(new Set());
    expect((await forge.teams('acme', [])).teams).toEqual([]);
  });

  it('decision 60: permission is scripted per repo; unscripted, the account owner is admin; down throws', async () => {
    forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'README.md': 'x\n' });
    expect(await forge.permission(repo, forge.owner.id)).toEqual({ permission: 'admin', roleName: 'admin' });
    expect(await forge.permission(repo, 4242)).toEqual({ permission: 'none', roleName: null });
    forge.setPermission(repo, 4242, 'write');
    expect(await forge.permission(repo, 4242)).toEqual({ permission: 'write', roleName: 'write' });
    forge.setPermission(repo, 4242, 'none');
    expect(await forge.permission(repo, 4242)).toEqual({ permission: 'none', roleName: null });
    forge.failReads(new Set(['permission']));
    await expect(forge.permission(repo, 4242)).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('plan item 5: setAccess scripts roles the legacy field folds, and a public reader with no role', async () => {
    forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'README.md': 'x\n' });
    forge.setAccess(repo, 4243, { permission: 'read', roleName: 'triage' });
    forge.setAccess(repo, 4244, { permission: 'read', roleName: null });
    expect(await forge.permission(repo, 4243)).toEqual({ permission: 'read', roleName: 'triage' });
    expect(await forge.permission(repo, 4244)).toEqual({ permission: 'read', roleName: null });
  });
});
