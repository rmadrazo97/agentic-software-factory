// V1 plan, item 7: `undo` on a real git repo and the real store: what it answers, what it refuses, the
// request it makes, and that only a person's accept on the CLI starts it, on the head it was worked out on.
import {
  ApiError,
  briefSha256,
  type DraftBrief,
  type Repo,
  UNDO_KEYS_MAX,
  type UndoInput,
  type UndoOutput,
  UndoOutputSchema,
  type WorkItem,
} from '@asf/api';
import { commitFiles, ForgeError, git } from '@asf/seams';
import { FakeForge, fakeRepo } from '@asf/seams/fakes';
import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { pollTrackerItems } from '../items/poll.js';
import { standingAccepts } from './auto-accept.js';
import { intakeModule } from './index.js';
import {
  caller,
  effectiveConfig,
  freshDatabase,
  hasDatabase,
  makeCtx,
  OWNER,
  RecordingHttp,
  type TestCtx,
  type TestDb,
} from './testing/harness.js';
import { triageNext } from './triage.js';
import { handleUndo } from './undo.js';

const USER_TOKEN = 'gho_TestUserToken0123456789abcdefABCDEF';
const SECRET = 'sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

interface World {
  db: TestDb;
  forge: FakeForge;
  repo: Repo;
  t: TestCtx;
  http: RecordingHttp;
  push(files: Record<string, string>, message?: string): Promise<string>;
  /**
   * A merged request whose change is `commit` (null: none on record). `prHead`: the head of its pull
   * request; absent: a branch with one commit.
   */
  merged(commit: string | null, isPrivate?: boolean, prHead?: string): Promise<string>;
  sql(text: string, params?: unknown[]): Promise<void>;
  undo(input: UndoInput): Promise<UndoOutput>;
}

let w: World | undefined;
afterEach(async () => {
  await w?.db.drop();
  await w?.forge.cleanup();
  w = undefined;
});

async function world(tag: string): Promise<World> {
  const db = await freshDatabase(tag);
  const forge = new FakeForge();
  const repo = fakeRepo();
  await forge.addRepo(repo, { 'a.ts': 'one\ntwo\nthree\nfour\nfive\n' });
  forge.addUser(USER_TOKEN, { ...OWNER });
  const config = effectiveConfig({ 'my-app': repo });
  const t = makeCtx({ store: db.store, forge, config, controlRepo: repo });
  const http = new RecordingHttp();
  intakeModule.register(t.ctx, http);
  const sql = async (text: string, params: unknown[] = []) => {
    const c = new pg.Client({ connectionString: db.url });
    await c.connect();
    try {
      await c.query(text, params);
    } finally {
      await c.end();
    }
  };
  let branches = 0;
  w = {
    db,
    forge,
    repo,
    t,
    http,
    sql,
    push: (files, message) =>
      forge.pushAs(repo, 'main', { authorId: OWNER.id, files, ...(message !== undefined ? { message } : {}) }),
    async merged(commit, isPrivate = false, prHead) {
      const { key } = await http.call('request', { app: 'my-app', text: 'A change' }, caller());
      const item = await db.store.getWorkItemByKey(key);
      if (!item) throw new Error('no item');
      const body: DraftBrief = { route: 'direct', title: 'A change', intent: 'x', acceptance: ['x'], questions: [] };
      const sha256 = briefSha256(body);
      const expiresAt = new Date(t.clock.now().getTime() + 86_400_000);
      const draft = { workItemId: item.id, body, sha256, expiresAt, actor: 'service' as const };
      const { version } = await db.store.insertDraftBrief(draft);
      const { runId } = await http.call(
        'accept',
        { key, confirmKey: key, version, sha256, userToken: USER_TOKEN },
        caller(),
      );
      t.handover.calls.length = 0;
      if (commit !== null) {
        branches += 1;
        const branch = `change-${branches}`;
        const origin = forge.originDir(repo);
        const oneCommit = { parent: `${commit}^1`, files: { 'change.ts': `${branches}\n` }, message: 'One commit' };
        const head = prHead ?? (await commitFiles(origin, oneCommit));
        await git(['update-ref', `refs/heads/${branch}`, head], { gitDir: origin });
        const pr = await forge.openPrAs(repo, { branch, title: 'A change', authorId: OWNER.id });
        await db.store.updateRun(runId, { prNumber: pr.number, headSha: head });
      }
      await sql("UPDATE work_items SET state = 'merged' WHERE id = $1", [item.id]);
      if (isPrivate) {
        const get = db.store.getWorkItemByKey.bind(db.store);
        const list = db.store.listWorkItems.bind(db.store);
        // Only an agent's raise makes an item private; the two reads of it say so here.
        const mark = <I extends { id: string } | null>(i: I): I =>
          i?.id === item.id ? ({ ...i, raise: { private: true } } as I) : i;
        db.store.getWorkItemByKey = async (k) => mark(await get(k));
        db.store.listWorkItems = async (f) => (await list(f)).map(mark);
      }
      await db.store.appendLog({
        event: 'merge.decision',
        data: { tier: 'approve-merge', merged: true, check: 'merged', mergeSha: commit },
        workItemId: item.id,
        runId,
        stepId: null,
        decision: 'ok',
        reason: null,
        actor: 'service',
      });
      return key;
    },
    async undo(input) {
      const out = await handleUndo(t.ctx, input, caller());
      expect(UndoOutputSchema.parse(out)).toEqual(out);
      return out;
    },
  };
  return w;
}

async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return `${e.code} ${e.rule ?? ''}`.trim();
    throw e;
  }
  throw new Error('expected a refusal');
}

const openItems = async (w: World) =>
  (await w.db.store.listWorkItems({ app: 'my-app' })).filter((i) => i.state !== 'merged');

/** A change with a secret in its title, a database change and a protected file, then later work. */
async function changed(w: World) {
  const before = (await w.forge.defaultBranch(w.repo)).sha;
  const commit = await w.push(
    { 'a.ts': 'ONE\ntwo\nthree\nfour\nfive\n', 'migrations/1.sql': 'select 1;\n', '.github/ci.yml': 'ci\n' },
    `Use ${SECRET}`,
  );
  const key = await w.merged(commit);
  const head = await w.push({ 'a.ts': 'ONE\ntwo\nthree\nfour\nFIVE\n' }, 'Later work');
  return { before, commit, key, head };
}

describe.skipIf(!hasDatabase)('undo', () => {
  it('takes back one change: the request, its fixed brief, and all that goes away', async () => {
    const w = await world('undo_take');
    const { commit, key, head } = await changed(w);
    const out = await w.undo({ key });
    if (out.state !== 'triaged') throw new Error(out.state);
    expect(out.commits).toMatchObject({ total: 1, rows: [{ commit }] });
    expect(out.commits.rows[0]?.title).toMatch(/^Use /);
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(out.files.rows).toEqual([
      { path: 'a.ts', change: 'changed' },
      { path: 'migrations/1.sql', change: 'removed' },
    ]);
    expect(out.database).toEqual({ total: 1, rows: ['migrations/1.sql'] });
    expect(out.notUndone).toMatchObject({ total: 1, rows: [{ path: '.github/ci.yml' }] });

    const item = await w.db.store.getWorkItemByKey(out.key);
    expect(item).toMatchObject({ app: 'my-app', state: 'triaged', route: 'direct' });
    const brief = await w.db.store.getLatestBrief(item?.id as string);
    expect(brief).toMatchObject({
      status: 'draft',
      version: out.version,
      sha256: out.sha256,
      body: { title: `Take back ${key}`, undo: { kind: 'take-back', key, commit, head } },
    });
    // The hash covers the result too: the two files it may change are the only ones that differ.
    const { gitDir } = await w.forge.mirror(w.repo);
    const diff = await git(['diff-tree', '-r', '--name-only', head, brief?.body.undo?.tree as string], { gitDir });
    expect(diff.stdout).toBe('a.ts\nmigrations/1.sql\n');
    // Triage has nothing to do for it, and asking again makes no second request.
    expect(await triageNext(w.t.ctx)).toBeNull();
    expect(await w.undo({ key })).toEqual(out);
    expect(await openItems(w)).toHaveLength(1);
  }, 60_000);

  it('asked again after the app moved on: the same request with its next draft, and no second issue', async () => {
    const w = await world('undo_again');
    const { before, key } = await changed(w);
    const first = await w.undo({ key });
    const back = await w.undo({ app: 'my-app', to: before });
    await w.push({ 'newer.ts': 'newer\n' });
    const again = await w.undo({ key });
    if (first.state !== 'triaged' || again.state !== 'triaged' || back.state !== 'triaged') throw new Error('state');
    expect(again).toMatchObject({ key: first.key, version: first.version + 1 });
    expect(again.sha256).not.toBe(first.sha256);
    expect(back.key).not.toBe(first.key); // another undo has its own
    expect(await openItems(w)).toHaveLength(2);
    const input = { key: first.key, confirmKey: first.key, userToken: USER_TOKEN };
    const accept = (u: typeof first) =>
      w.http.call('accept', { ...input, version: u.version, sha256: u.sha256 }, caller());
    expect(await refusal(accept(first))).toBe('conflict stale-version');
    expect(await accept(again)).toMatchObject({ state: 'queued' });
  }, 60_000);

  it('asked again by another person: they get their own request, and the first one is as it was', async () => {
    const w = await world('undo_other_person');
    const { key } = await changed(w);
    const first = await w.undo({ key });
    const { id } = await w.db.store.personId(4242);
    const other = { ...caller(), person: { opaqueId: id, level: 'ship' } } as ReturnType<typeof caller>;
    const second = await handleUndo(w.t.ctx, { key }, other);
    if (first.state !== 'triaged' || second.state !== 'triaged') throw new Error('state');
    expect(second.key).not.toBe(first.key);
    expect(await handleUndo(w.t.ctx, { key }, other)).toEqual(second);
    expect(await w.undo({ key })).toEqual(first);
  }, 60_000);

  it('the issue of a request says nothing that goes out of date when the app moves on', async () => {
    const w = await world('undo_issue');
    const { before, key, commit } = await changed(w);
    for (const input of [{ key }, { app: 'my-app', to: before }]) {
      const out = await w.undo(input);
      if (out.state !== 'triaged') throw new Error(out.state);
      const { body } = await w.t.ctx.tracker.rawText(out.key);
      expect(body).toContain(('key' in input ? commit : before).slice(0, 12));
      const { sha } = await w.forge.defaultBranch(w.repo);
      expect(body).not.toContain(sha.slice(0, 12));
      expect(body).not.toMatch(/\d+ changes/);
    }
  }, 60_000);

  it('going back names the requests it takes out, newest first, and not the one of that version', async () => {
    const w = await world('undo_keys');
    const at = await w.push({ 'b.ts': 'b\n' });
    await w.merged(at);
    const one = await w.merged(await w.push({ 'c.ts': 'c\n' }));
    await w.push({ 'd.ts': 'd\n' }); // nobody's request
    const two = await w.merged(await w.push({ 'e.ts': 'e\n' }));
    const out = await w.undo({ app: 'my-app', to: at });
    if (out.state !== 'triaged') throw new Error(out.state);
    const brief = await w.db.store.getLatestBrief((await w.db.store.getWorkItemByKey(out.key))?.id as string);
    expect(brief?.body.undo).toMatchObject({ kind: 'go-back', changes: 3, keys: [two, one] });
  }, 60_000);

  it('two apps in one repo, and more requests than an undo names: the newest of this app', async () => {
    const w = await world('undo_keys_many');
    const at = await w.push({ 'b.ts': 'b\n' });
    const one = await w.merged(await w.push({ 'c.ts': 'c\n' }));
    const two = await w.merged(await w.push({ 'e.ts': 'e\n' }));
    const { store } = w.t.ctx;
    const [digestRows, getWorkItems] = [store.digestRows.bind(store), store.getWorkItems.bind(store)];
    const others = new Map<string, WorkItem>();
    store.digestRows = async (i) => {
      const rows = await digestRows(i);
      const [first] = rows;
      const item = first?.workItemId ? await store.getWorkItem(first.workItemId) : null;
      if (!first || !item) throw new Error('no row');
      for (let n = 0; n < UNDO_KEYS_MAX; n++) {
        others.set(`other-${n}`, { ...item, id: `other-${n}`, app: 'other-app', key: `GH-9${n}` });
      }
      for (let n = 0; n < UNDO_KEYS_MAX; n++) {
        others.set(`mine-${n}`, { ...item, id: `mine-${n}`, key: `GH-8${n}` });
      }
      return [...[...others.keys()].map((workItemId) => ({ ...first, workItemId })), ...rows];
    };
    store.getWorkItems = async (ids) => {
      expect(ids.length).toBeLessThanOrEqual(1000); // the store takes no more
      const known = ids.flatMap((id) => others.get(id) ?? []);
      return [...known, ...(await getWorkItems(ids.filter((id) => !others.has(id))))];
    };
    const out = await w.undo({ app: 'my-app', to: at });
    if (out.state !== 'triaged') throw new Error(out.state);
    const brief = await w.db.store.getLatestBrief((await w.db.store.getWorkItemByKey(out.key))?.id as string);
    const keys = brief?.body.undo?.kind === 'go-back' ? (brief.body.undo.keys ?? []) : [];
    expect(keys).toHaveLength(UNDO_KEYS_MAX);
    expect(keys.slice(0, 2)).toEqual([two, one]);
    expect(keys.filter((k) => k.startsWith('GH-9'))).toEqual([]);
  }, 60_000);

  it('asked twice at once: one request', async () => {
    const w = await world('undo_twice');
    const { key } = await changed(w);
    await w.forge.mirror(w.repo); // the fake's first one is not safe to make twice at once
    const [a, b] = await Promise.all([w.undo({ key }), w.undo({ key })]);
    expect(b).toEqual(a);
    expect(await openItems(w)).toHaveLength(1);
  }, 60_000);

  it('a change of two commits: a squash or a merge commit holds it all, the last one of a rebase does not', async () => {
    const w = await world('undo_rebase');
    const gitDir = w.forge.originDir(w.repo);
    const base = (await w.forge.defaultBranch(w.repo)).sha;
    /** The branch's two commits on `parent`: with their own dates, as a rebase keeps them. */
    const two = async (parent: string) => {
      const on = (date: string) => ({ GIT_AUTHOR_DATE: date });
      const one = { parent, files: { 'feature.ts': 'f\n' }, message: 'Feature', env: on('2026-11-01T09:00:00Z') };
      const first = await commitFiles(gitDir, one);
      const test = { files: { 'feature.test.ts': 't\n' }, message: 'Test', env: on('2026-11-01T10:00:00Z') };
      return commitFiles(gitDir, { parent: first, ...test });
    };
    const head = await two(base);
    const main = await w.push({ 'other.ts': 'other\n' }); // the app moved on before the merge
    const merge = async (commit: string) => {
      await git(['update-ref', 'refs/heads/main', commit], { gitDir });
      return w.merged(commit, false, head);
    };

    const rebased = await merge(await two(main));
    expect(await refusal(w.undo({ key: rebased }))).toBe('refused no-merge-commit');
    expect(await openItems(w)).toEqual([]);

    const files = { 'feature.ts': 'f\n', 'feature.test.ts': 't\n' };
    const squash = await commitFiles(gitDir, { parent: main, files, message: 'Feature (#1)' });
    const gone = { state: 'triaged', files: { total: 2 } };
    expect(await w.undo({ key: await merge(squash) })).toMatchObject(gone);
    const parents = ['-p', main, '-p', head];
    const commit = (
      await git(['commit-tree', `${squash}^{tree}`, ...parents, '-m', 'Merge'], { gitDir })
    ).stdout.trim();
    expect(await w.undo({ key: await merge(commit) })).toMatchObject(gone);

    // Its branch is gone, and the forge no longer gives the commit.
    const lost = await w.merged(squash, false, await commitFiles(gitDir, { parent: main, files, message: 'Lost' }));
    const mirror = w.forge.mirrorCommit.bind(w.forge);
    w.forge.mirrorCommit = async () => {
      throw new ForgeError('not-found', 'commit not in the mirror');
    };
    expect(await refusal(w.undo({ key: lost }))).toBe('refused no-merge-commit');
    w.forge.mirrorCommit = mirror;

    // The branch itself pushed onto the app's branch.
    await git(['update-ref', 'refs/heads/main', head], { gitDir });
    expect(await refusal(w.undo({ key: await w.merged(head, false, head) }))).toBe('refused no-merge-commit');
  }, 60_000);

  it('masks file names in every list, and gives none that a terminal would not print as it is', async () => {
    const w = await world('undo_names');
    const key = await w.merged(
      await w.push({
        [`keys/${SECRET}.txt`]: 'x\n',
        [`migrations/${SECRET}.sql`]: 'x\n',
        [`.github/${SECRET}.yml`]: 'x\n',
        'app/[id]/jane.doe@example.com page.ts': 'x\n',
        'red\u001b[31m.ts': 'x\n',
      }),
    );
    const out = await w.undo({ key });
    if (out.state !== 'triaged') throw new Error(out.state);
    expect(out.files.rows.map((f) => f.path).sort()).toEqual([
      'app/[id]/[email] page.ts',
      'keys/[anthropic-key].txt',
      'migrations/[anthropic-key].sql',
    ]);
    expect(out.database.rows).toEqual(['migrations/[anthropic-key].sql']);
    // The publisher takes no file with a control character in its name.
    expect(out.notUndone.rows.map((f) => f.path)).toEqual([
      '.github/[anthropic-key].yml',
      '(a path with unusual characters)',
    ]);
    await w.push({ [`keys/${SECRET}.txt`]: 'later\n' });
    expect(await w.undo({ key })).toMatchObject({ state: 'depends', paths: { rows: ['keys/[anthropic-key].txt'] } });
  }, 60_000);

  it('later work that builds on the change: says so, makes nothing, and offers the version before', async () => {
    const w = await world('undo_depends');
    const { before, key, head } = await changed(w);
    await w.push({ 'a.ts': 'ONE more\ntwo\nthree\nfour\nFIVE\n' });
    const out = await w.undo({ key });
    expect(out).toEqual({ state: 'depends', app: 'my-app', paths: { total: 1, rows: ['a.ts'] }, goBackTo: before });
    expect(await openItems(w)).toEqual([]);

    const back = await w.undo({ app: 'my-app', to: before });
    expect(back).toMatchObject({ state: 'triaged', commits: { total: 3 } });
    if (back.state !== 'triaged') throw new Error(back.state);
    const brief = await w.db.store.getLatestBrief((await w.db.store.getWorkItemByKey(back.key))?.id as string);
    expect(brief?.body.undo).toMatchObject({ kind: 'go-back', commit: before, changes: 3 });
    // The head is that way already.
    const now = (await w.forge.defaultBranch(w.repo)).sha;
    expect(now).not.toBe(head);
    expect(await w.undo({ app: 'my-app', to: now })).toEqual({ state: 'nothing', notUndone: { total: 0, rows: [] } });
  }, 60_000);

  it('cuts a long list at its limit and gives the total', async () => {
    const w = await world('undo_cut');
    const names = Array.from({ length: 130 }, (_, i) => `f${String(i).padStart(3, '0')}.ts`);
    const key = await w.merged(await w.push(Object.fromEntries(names.map((n) => [n, 'x\n']))));
    const out = await w.undo({ key });
    if (out.state !== 'triaged') throw new Error(out.state);
    expect([out.files.total, out.files.rows.length]).toEqual([130, 100]);
  }, 60_000);

  it('refuses what is not known, not merged, has no merge commit, is no version, or was private', async () => {
    const w = await world('undo_refuse');
    const before = (await w.forge.defaultBranch(w.repo)).sha;
    expect(await refusal(w.undo({ key: 'GH-999' }))).toBe('not-found');
    expect(await refusal(w.undo({ app: 'other', to: before }))).toBe('not-found unknown-app');
    expect(await refusal(w.undo({ app: 'my-app', to: 'f'.repeat(40) }))).toBe('refused not-a-version');
    const open = await w.http.call('request', { app: 'my-app', text: 'Open' }, caller());
    expect(await refusal(w.undo({ key: open.key }))).toBe('conflict not-merged');
    const old = await w.merged(null);
    expect(await refusal(w.undo({ key: old }))).toBe('refused no-merge-commit');

    const fix = await w.push({ 'fix.ts': 'fixed\n' });
    await w.push({ 'later.ts': 'later\n' });
    const key = await w.merged(fix, true);
    expect(await refusal(w.undo({ key }))).toBe('refused undo-private');
    expect(await refusal(w.undo({ app: 'my-app', to: before }))).toBe('refused undo-private');
    // Back to the version that has the fix: fine.
    expect(await w.undo({ app: 'my-app', to: fix })).toMatchObject({ state: 'triaged', commits: { total: 1 } });
  }, 60_000);

  it('a private change with no merge commit on record may be any of those that go away', async () => {
    const w = await world('undo_private_old');
    const before = (await w.forge.defaultBranch(w.repo)).sha;
    await w.push({ 'fix.ts': 'fixed\n' });
    // Both clocks: the row is written now, and so is the version.
    await w.merged(null, true);
    expect(await refusal(w.undo({ app: 'my-app', to: before }))).toBe('refused undo-private');
  }, 60_000);

  it('more merged requests than one read gives: an older one may be private', async () => {
    const w = await world('undo_private_many');
    const before = (await w.forge.defaultBranch(w.repo)).sha;
    await w.merged(await w.push({ 'b.ts': 'b\n' }));
    const list = w.db.store.listWorkItems.bind(w.db.store);
    w.db.store.listWorkItems = async (f) => {
      const rows = await list(f);
      return f.states?.includes('merged') ? Array.from({ length: 1000 }, () => rows[0] as WorkItem) : rows;
    };
    expect(await refusal(w.undo({ app: 'my-app', to: before }))).toBe('refused undo-private');
  }, 60_000);

  it('paused: nothing is made', async () => {
    const w = await world('undo_paused');
    const { key } = await changed(w);
    w.t.state.paused = true;
    expect(await refusal(w.undo({ key }))).toBe('refused paused');
    expect(await openItems(w)).toEqual([]);
  }, 60_000);

  it('a brief that could not be stored leaves no request; its issue is gated when the poll finds it', async () => {
    const w = await world('undo_atomic');
    const { key } = await changed(w);
    const tx = w.db.store.tx.bind(w.db.store);
    w.db.store.tx = (fn) =>
      tx((q) =>
        fn(
          new Proxy(q, {
            get: (o, p) =>
              p === 'insertDraftBrief' ? () => Promise.reject(new Error('gone')) : Reflect.get(o, p).bind?.(o),
          }),
        ),
      );
    await expect(w.undo({ key })).rejects.toThrow();
    w.db.store.tx = tx;
    expect(await openItems(w)).toEqual([]);
    expect(await pollTrackerItems(w.t.ctx)).toMatchObject({ recorded: 1, gated: 1 });
    expect(await openItems(w)).toMatchObject([{ state: 'created', gated: true, requesterId: null }]);
  }, 60_000);

  it('no standing rule accepts it, nor the console or the accept page; the CLI does, on the head it was worked out on', async () => {
    const w = await world('undo_accept');
    const { key, head } = await changed(w);
    const out = await w.undo({ key });
    if (out.state !== 'triaged') throw new Error(out.state);
    const item = await w.db.store.getWorkItemByKey(out.key);
    const brief = await w.db.store.getLatestBrief(item?.id as string);
    if (!item || !brief) throw new Error('no brief');

    const config = w.t.state.config;
    if (!config) throw new Error('no config');
    w.t.state.config = {
      ...config,
      policy: {
        ...config.policy,
        autoAccept: [{ app: 'my-app', routes: ['direct'], requesters: ['owner'], expires: '2027-01-01' }],
      },
    };
    expect(await standingAccepts(w.t.ctx)).toEqual({ byRule: [], byTracker: [] });
    expect((await w.db.store.getWorkItemByKey(out.key))?.state).toBe('triaged');

    const input = {
      key: out.key,
      confirmKey: out.key,
      version: out.version,
      sha256: out.sha256,
      userToken: USER_TOKEN,
    };
    expect(await refusal(w.http.call('accept', input, caller('console')))).toBe('forbidden door');
    expect(await refusal(w.http.call('accept', input, { ...caller(), via: 'page' }))).toBe('forbidden door');

    // Newer work and a session's head are both there: neither is what the person was shown.
    await w.push({ 'newer.ts': 'newer\n' });
    w.t.handover.push({ startFrom: 'session-head', commit: 'e'.repeat(40), sessionPr: 7 });
    const { runId } = await w.http.call('accept', input, caller());
    expect(await w.db.store.getRun(runId)).toMatchObject({ state: 'queued', appCommit: head });
    expect(w.t.handover.calls).toEqual([]);
  }, 60_000);
});
