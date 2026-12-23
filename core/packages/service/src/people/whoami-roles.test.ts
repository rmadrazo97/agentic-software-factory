// GitHub sign-in F1: `whoami`'s `roles`. Switch off: today's answer, and GitHub is never asked.
// Switch on: the verified person's role on the control repository and on each app they hold one on,
// through the real role reader (its 60 s cache), a bounded number of reads, and fail closed.
import { type GitHubRole, type Repo, WhoamiViewSchema } from '@asf/api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Caller, ServiceContext } from '../context.js';
import { whoami } from './whoami.js';
import { WHOAMI_READS_AT_ONCE, WHOAMI_REPOS_MAX, WHOAMI_WAIT_MS, whoamiAction } from './whoami-roles.js';

const OWNER = { login: 'octo', id: 4242 };
const ALICE = { login: 'alice', id: 77 };
const BOB = { login: 'bob', id: 78 };
const NOW = new Date('2026-12-23T10:00:00.000Z');
const repo = (name: string): Repo => ({ owner: 'acme', name });
const caller = (user: Caller['user'] | null, door: Caller['door'] = 'console'): Caller => ({
  door,
  owner: { ...OWNER },
  actor: `owner:${OWNER.id}@${door}`,
  ...(user ? { user } : {}),
});

type Answer = GitHubRole | null | 'down' | 'hang';

function world(o: { on: boolean; roles?: Record<string, Answer>; apps?: Record<string, Repo> }) {
  const roles = { ...o.roles };
  const reads: { repo: string; id: number }[] = [];
  let running = 0;
  let most = 0;
  const apps = o.apps ?? { web: repo('web'), api: repo('api'), docs: repo('docs') };
  const config = {
    apps: Object.fromEntries(Object.entries(apps).map(([n, r]) => [n, { repo: r }])),
    policy: { decisionDoors: ['cli'], ...(o.on ? { access: { fromGitHub: true } } : {}) },
  };
  const ctx = {
    factory: { current: () => config },
    config: { controlRepo: repo('control'), owner: OWNER },
    clock: { now: () => NOW },
    log: { info() {}, warn() {}, error() {} },
    forge: {
      async permission(r: Repo, id: number) {
        reads.push({ repo: r.name, id });
        running += 1;
        most = Math.max(most, running);
        await new Promise((done) => setImmediate(done));
        running -= 1;
        const own = roles[`${id}:${r.name}`];
        const a = own !== undefined ? own : (roles[r.name] ?? null);
        if (a === 'hang') return new Promise(() => {});
        if (a === 'down') throw new Error('down');
        return { permission: a === null ? 'none' : 'read', roleName: a };
      },
    },
  } as unknown as ServiceContext;
  return {
    config,
    roles,
    reads,
    most: () => most,
    ask: async (c: Caller) => WhoamiViewSchema.parse(await whoamiAction(ctx, {}, c)),
  };
}

const many = (n: number) =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => `app-${String(i).padStart(3, '0')}`).map((a) => [a, repo(a)]));

describe('whoami’s GitHub roles', () => {
  it('switch off: exactly today’s answer, no `roles` key, and GitHub is never asked', async () => {
    const w = world({ on: false, roles: { control: 'admin', web: 'write' } });
    for (const c of [caller(ALICE), caller(OWNER), caller(null), caller(null, 'cli')]) {
      const out = await w.ask(c);
      expect(out).toEqual(whoami(w.config as never, {}, c, NOW));
      expect(Object.hasOwn(out, 'roles')).toBe(false);
    }
    expect(w.reads).toEqual([]);
  });

  it('switch on, no verified person (a door token, or nobody signed in): holds nothing, GitHub never asked', async () => {
    const w = world({ on: true, roles: { control: 'admin', web: 'admin' } });
    for (const c of [caller(null), caller(null, 'cli')]) {
      expect((await w.ask(c)).roles).toEqual({ factory: null, apps: [] });
    }
    expect(w.reads).toEqual([]);
  });

  it('switch on: the control repository’s role and each app the person holds one on, sorted; reads reused for 60 s', async () => {
    const w = world({ on: true, roles: { control: 'read', web: 'write', api: 'maintain' } });
    const roles = {
      factory: 'read',
      apps: [
        { app: 'api', role: 'maintain' },
        { app: 'web', role: 'write' },
      ],
    };
    expect(await w.ask(caller(ALICE))).toMatchObject({ login: 'alice', level: null, owner: false, roles });
    expect(w.reads.map((r) => r.repo).sort()).toEqual(['api', 'control', 'docs', 'web']);
    expect(w.reads.every((r) => r.id === ALICE.id)).toBe(true);
    expect((await w.ask(caller(ALICE))).roles).toEqual(roles);
    expect(w.reads).toHaveLength(4);
  });

  it('a role on one app only: that app, and nothing on the others', async () => {
    const w = world({ on: true, roles: { web: 'write' } });
    expect((await w.ask(caller(ALICE))).roles).toEqual({ factory: null, apps: [{ app: 'web', role: 'write' }] });
  });

  it('a signed-in stranger learns no app’s name and no repository', async () => {
    const w = world({ on: true });
    const out = await w.ask(caller(ALICE));
    expect(out.roles).toEqual({ factory: null, apps: [] });
    expect(JSON.stringify(out)).not.toMatch(/web|api|docs|control|acme/);
  });

  it('fail closed: an unreadable repository counts as none and is flagged, without its name', async () => {
    const w = world({ on: true, roles: { control: 'down', web: 'write', api: 'down' } });
    const out = await w.ask(caller(ALICE));
    expect(out.roles).toEqual({ factory: null, apps: [{ app: 'web', role: 'write' }], unreadable: true });
    expect(JSON.stringify(out)).not.toContain('api');
  });

  it('apps that share a repository, the control repository’s included, cost one read', async () => {
    const w = world({
      on: true,
      roles: { control: 'admin', mono: 'write' },
      apps: { a: repo('mono'), b: { owner: 'ACME', name: 'Mono' }, self: repo('control') },
    });
    expect((await w.ask(caller(ALICE))).roles).toEqual({
      factory: 'admin',
      apps: [
        { app: 'a', role: 'write' },
        { app: 'b', role: 'write' },
        { app: 'self', role: 'admin' },
      ],
    });
    expect(w.reads.map((r) => r.repo).sort()).toEqual(['control', 'mono']);
  });

  it('bounded: at most WHOAMI_REPOS_MAX reads, WHOAMI_READS_AT_ONCE at a time; the rest shown as unreadable', async () => {
    const apps = many(WHOAMI_REPOS_MAX + 20);
    const w = world({ on: true, apps, roles: Object.fromEntries(Object.keys(apps).map((a) => [a, 'read' as const])) });
    const { roles } = await w.ask(caller(ALICE));
    expect(w.reads).toHaveLength(WHOAMI_REPOS_MAX);
    expect(w.most()).toBe(WHOAMI_READS_AT_ONCE);
    // The control repository takes one of the reads.
    expect(roles?.apps).toHaveLength(WHOAMI_REPOS_MAX - 1);
    expect(roles?.unreadable).toBe(true);
  });

  it('GitHub down: one batch is asked, not every repository', async () => {
    const apps = many(50);
    const down = Object.fromEntries(['control', ...Object.keys(apps)].map((a) => [a, 'down' as const]));
    const w = world({ on: true, apps, roles: down });
    expect((await w.ask(caller(ALICE))).roles).toEqual({ factory: null, apps: [], unreadable: true });
    expect(w.reads).toHaveLength(WHOAMI_READS_AT_ONCE);
  });

  it('more apps than the contract lists (one shared repository): the answer still fits it, flagged', async () => {
    const apps = Object.fromEntries(Object.keys(many(201)).map((a) => [a, repo('mono')]));
    const { roles } = await world({ on: true, apps, roles: { mono: 'read' } }).ask(caller(ALICE));
    expect(roles?.apps).toHaveLength(200);
    expect(roles?.unreadable).toBe(true);
  });

  it('two calls at once by one person share each read; two people never share one', async () => {
    const w = world({ on: true, roles: { [`${ALICE.id}:web`]: 'write', [`${BOB.id}:api`]: 'admin' } });
    const [a, a2, b] = await Promise.all([w.ask(caller(ALICE)), w.ask(caller(ALICE)), w.ask(caller(BOB))]);
    expect(a.roles).toEqual({ factory: null, apps: [{ app: 'web', role: 'write' }] });
    expect(a2.roles).toEqual(a.roles);
    expect(b.roles).toEqual({ factory: null, apps: [{ app: 'api', role: 'admin' }] });
    expect(w.reads.filter((r) => r.id === ALICE.id)).toHaveLength(4);
    expect(w.reads.filter((r) => r.id === BOB.id)).toHaveLength(4);
  });
});

describe('whoami’s time limit', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  /** Lets reads that do answer finish (they take one real turn of the event loop). */
  const turns = async () => {
    for (let i = 0; i < 20; i += 1) await new Promise((done) => setImmediate(done));
  };

  it('a read that never answers: after WHOAMI_WAIT_MS, what was read, with the rest unreadable', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    // More than one batch: the hung read is in the first, so the second is never asked.
    const w = world({
      on: true,
      apps: { ...many(15), web: repo('web') },
      roles: { control: 'read', 'app-000': 'hang', 'app-001': 'write', web: 'admin' },
    });
    let out: Awaited<ReturnType<typeof w.ask>> | undefined;
    const asked = w.ask(caller(ALICE)).then((o) => {
      out = o;
    });
    await turns();
    vi.advanceTimersByTime(WHOAMI_WAIT_MS - 1);
    await turns();
    expect(out).toBeUndefined();
    vi.advanceTimersByTime(1);
    await asked;
    expect(out?.roles).toEqual({ factory: 'read', apps: [{ app: 'app-001', role: 'write' }], unreadable: true });
    expect(w.reads).toHaveLength(WHOAMI_READS_AT_ONCE);

    // The next call does not wait on the hung read: it asks that repository again.
    w.roles['app-000'] = 'maintain';
    const next = await w.ask(caller(ALICE));
    expect(next.roles?.apps.map((a) => a.app)).toEqual(['app-000', 'app-001', 'web']);
    expect(next.roles?.unreadable).toBeUndefined();
  });
});
