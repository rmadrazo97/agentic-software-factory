// Spec SA §4.2: `Forge.collaborators` on the GitHub emulator. One conditional listing with the App's
// installation token, at most `COLLABORATORS_LIMIT` people (three pages of 100), the base role from
// GitHub's booleans, and every failure or off-shape row a throw (never an empty or partial list).
import { COLLABORATORS_LIMIT, ForgeError } from '@asf/seams';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API } from './testing/emulator.js';
import { makeEnv, OWNER, type TestEnv } from './testing/setup.js';
import { collaboratorsOf } from './v08.js';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

let env: TestEnv | null = null;
afterEach(async () => {
  await env?.cleanup();
  env = null;
});

async function setup(o: Parameters<typeof makeEnv>[0] = {}): Promise<TestEnv> {
  await env?.cleanup();
  env = await makeEnv(o);
  return env;
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ForgeError);
  return (e as ForgeError).code;
}

const LIST = /^\/repos\/[^/]+\/[^/]+\/collaborators$/;
const listCalls = (e: TestEnv) => e.emu.calls.filter((c) => LIST.test(c.path));

/** `n` people with role `role` on the repo, IDs from 5001. */
function addPeople(e: TestEnv, n: number, role = 'read'): void {
  for (let i = 0; i < n; i++) {
    const id = 5001 + i;
    e.emu.addUser(`ghu_person${String(id).padStart(20, '0')}`, { login: `person-${id}`, id });
    e.emu.setPermission(e.repo, id, role);
  }
}

const row = (o: Record<string, unknown> = {}) => ({
  login: 'w-writer',
  id: 3201,
  type: 'User',
  site_admin: false,
  permissions: { admin: false, maintain: false, push: true, triage: true, pull: true },
  role_name: 'write',
  ...o,
});

describe('collaborators (spec SA §4.2)', () => {
  it('lists each person with their base role, with the installation token and affiliation=all', async () => {
    const e = await setup();
    const roles = ['read', 'triage', 'write', 'maintain', 'admin'] as const;
    roles.forEach((role, i) => {
      e.emu.addUser(`ghu_role${String(i).padStart(20, '0')}`, { login: `r-${role}`, id: 3300 + i });
      e.emu.setPermission(e.repo, 3300 + i, role);
    });
    const got = await e.forge.collaborators(e.repo);
    expect(got.more).toBe(false);
    expect([...got.people].sort((a, b) => a.id - b.id)).toEqual([
      { id: OWNER.id, login: OWNER.login, roleName: 'admin' },
      ...roles.map((roleName, i) => ({ id: 3300 + i, login: `r-${roleName}`, roleName })),
    ]);
    const calls = listCalls(e);
    expect(calls.length).toBeGreaterThan(1); // page size 2: it followed the Link header
    expect(calls.every((c) => c.auth === 'installation' && c.method === 'GET')).toBe(true);
    const q = new URLSearchParams(calls[0]?.query);
    expect(q.get('affiliation')).toBe('all');
    expect(q.get('per_page')).toBe('100');
  });

  it('a removed person is gone; on a public repo an account that merely reads is not listed', async () => {
    const e = await setup();
    e.emu.addUser('ghu_reader000000000000000001', { login: 'r-reader', id: 3202 });
    e.emu.addUser('ghu_nobody000000000000000001', { login: 'n-nobody', id: 3203 });
    e.emu.setPermission(e.repo, 3202, 'read');
    e.emu.setPrivate(e.repo, false);
    expect((await e.forge.collaborators(e.repo)).people.map((p) => p.id).sort()).toEqual([OWNER.id, 3202]);
    e.emu.setPermission(e.repo, 3202, 'none');
    expect((await e.forge.collaborators(e.repo)).people.map((p) => p.id)).toEqual([OWNER.id]);
  });

  it('stops at the limit: 300 people in three requests, more false; 301, still three requests, more true', async () => {
    const e = await setup({ pageSize: 100 });
    addPeople(e, COLLABORATORS_LIMIT - 1);
    let got = await e.forge.collaborators(e.repo);
    expect(got.people).toHaveLength(COLLABORATORS_LIMIT);
    expect(got.more).toBe(false);
    expect(listCalls(e)).toHaveLength(3);

    const e2 = await setup({ pageSize: 100 });
    addPeople(e2, COLLABORATORS_LIMIT);
    got = await e2.forge.collaborators(e2.repo);
    expect(got.people).toHaveLength(COLLABORATORS_LIMIT);
    expect(new Set(got.people.map((p) => p.id)).size).toBe(COLLABORATORS_LIMIT);
    expect(got.more).toBe(true);
    expect(listCalls(e2)).toHaveLength(3);
  });

  it('with small pages it still stops at three requests, more true', async () => {
    const e = await setup({ pageSize: 2 });
    addPeople(e, COLLABORATORS_LIMIT + 10);
    const got = await e.forge.collaborators(e.repo);
    expect(got.people).toHaveLength(6);
    expect(got.more).toBe(true);
    expect(listCalls(e)).toHaveLength(3);
  });

  it('empty pages that keep linking on stop at three requests, more true', async () => {
    const e = await setup({ pageSize: 100 });
    const base = `${API}/repos/${OWNER.login}/${e.repo.name}/collaborators`;
    for (let i = 0; i < 5; i++) {
      e.emu.fail({
        method: 'GET',
        path: LIST,
        status: 200,
        body: [],
        headers: { link: `<${base}?page=${i + 2}>; rel="next"` },
      });
    }
    const got = await e.forge.collaborators(e.repo);
    expect(got).toEqual({ people: [], more: true });
    expect(listCalls(e)).toHaveLength(3);
  });

  it('the bound is on rows read: a bot row or a duplicate never makes it read a fourth page', async () => {
    const e = await setup({ pageSize: 100 });
    const base = `${API}/repos/${OWNER.login}/${e.repo.name}/collaborators`;
    const page = (p: number) =>
      Array.from({ length: 100 }, (_, i) => row({ id: 6000 + (p - 1) * 100 + i, login: `p-${(p - 1) * 100 + i}` }));
    const [p1, p2, p3] = [page(1), page(2), page(3)];
    p2[0] = row({ type: 'Bot', id: 9999, login: 'helper' }); // no person: left out
    p3[0] = p1[0] as ReturnType<typeof row>; // listed again as the list shifted: listed once
    const pages = [p1, p2, p3];
    for (const [i, body] of pages.entries()) {
      e.emu.fail({
        method: 'GET',
        path: LIST,
        status: 200,
        body,
        headers: { link: `<${base}?page=${i + 2}>; rel="next"` },
      });
    }
    const got = await e.forge.collaborators(e.repo);
    expect(listCalls(e)).toHaveLength(3);
    expect(got.people).toHaveLength(298);
    expect(got.more).toBe(true);
  });

  it('is conditional: an unchanged list is answered 304 page by page', async () => {
    const e = await setup({ pageSize: 2 });
    addPeople(e, 2); // three people: a full page with a next link, then a short last page
    const first = await e.forge.collaborators(e.repo);
    const before = e.forge.readStats.notModified;
    expect(await e.forge.collaborators(e.repo)).toEqual(first);
    expect(e.forge.readStats.notModified - before).toBe(2);
    expect(
      listCalls(e)
        .slice(-2)
        .map((c) => c.status),
    ).toEqual([304, 304]);
  });

  it('fails closed: an outage, a refusal or an off-shape row throws, never an empty list', async () => {
    const e = await setup();
    e.emu.setCollaboratorsDown(true);
    expect(await codeOf(e.forge.collaborators(e.repo))).toBe('unavailable');
    e.emu.setCollaboratorsDown(false);
    e.emu.fail({ method: 'GET', path: LIST, status: 403, body: { message: 'Resource not accessible by integration' } });
    expect(await codeOf(e.forge.collaborators(e.repo))).toBe('unavailable');
    expect(await codeOf(e.forge.collaborators({ owner: OWNER.login, name: 'missing' }))).toBe('not-found');
    // A custom role name GitHub's booleans do not back reads as no role: the whole list fails.
    e.emu.addUser('ghu_odd00000000000000000001', { login: 'o-odd', id: 3209 });
    e.emu.setPermission(e.repo, 3209, 'superuser');
    expect(await codeOf(e.forge.collaborators(e.repo))).toBe('unavailable');
    e.emu.setPermission(e.repo, 3209, 'write');
    expect((await e.forge.collaborators(e.repo)).people).toContainEqual({
      id: 3209,
      login: 'o-odd',
      roleName: 'write',
    });
    // Last: a rate-limit answer holds the installation's reads back for a while.
    e.emu.fail({ method: 'GET', path: LIST, status: 403, headers: { 'x-ratelimit-remaining': '0' } });
    expect(await codeOf(e.forge.collaborators(e.repo))).toBe('rate-limited');
  });

  it('a person listed twice as pages shift is listed once', async () => {
    const e = await setup();
    const link = `<${API}/repos/${OWNER.login}/${e.repo.name}/collaborators?page=2>; rel="next"`;
    e.emu.fail({ method: 'GET', path: LIST, status: 200, body: [row()], headers: { link } });
    e.emu.fail({ method: 'GET', path: LIST, status: 200, body: [row(), row({ id: 3202, login: 'r-reader' })] });
    const got = await e.forge.collaborators(e.repo);
    expect(got).toEqual({
      people: [
        { id: 3201, login: 'w-writer', roleName: 'write' },
        { id: 3202, login: 'r-reader', roleName: 'write' },
      ],
      more: false,
    });
  });
});

describe('collaboratorsOf, on hostile shapes', () => {
  it('takes the base role from the booleans, never role_name; keeps only ID, login and role', () => {
    expect(collaboratorsOf([row({ role_name: 'release-manager', email: 'x@example.test' })])).toEqual([
      { id: 3201, login: 'w-writer', roleName: 'write' },
    ]);
    expect(collaboratorsOf([row({ role_name: 'admin', permissions: { pull: true } })])).toEqual([
      { id: 3201, login: 'w-writer', roleName: 'read' },
    ]);
    expect(collaboratorsOf([])).toEqual([]);
  });

  it("a managed user's login with an underscore is a person", () => {
    expect(collaboratorsOf([row({ login: 'mona_octo' })])).toEqual([
      { id: 3201, login: 'mona_octo', roleName: 'write' },
    ]);
  });

  it('a row that is no person (a bot) is left out', () => {
    expect(collaboratorsOf([row({ type: 'Bot', login: 'helper[bot]' }), row()])).toEqual([
      { id: 3201, login: 'w-writer', roleName: 'write' },
    ]);
  });

  it('anything else off its shape fails the read', () => {
    for (const bad of [
      null,
      {},
      [null],
      [7],
      [row({ type: undefined })],
      [row({ id: 0 })],
      [row({ id: '3201' })],
      [row({ login: 'has space' })],
      [row({ login: '' })],
      [row({ login: '_lead' })],
      [row({ login: 'a/b' })],
      [row({ login: 'x'.repeat(40) })],
      [row({ permissions: undefined })],
      [row({ permissions: { admin: false, maintain: false, push: false, triage: false, pull: false } })],
    ]) {
      expect(() => collaboratorsOf(bad), JSON.stringify(bad)).toThrow(ForgeError);
    }
  });
});
