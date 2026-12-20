// The context browser's two reads on fixture repos (FakeForge): what is listed and from where, the
// guards (a refused, linked, oversized, non-UTF-8 or hidden-text file is listed and never read), the
// Shared folder once, dates from git, expiry, another app's step refused, masking, search and caps;
// and that only the `cli` and `console` doors reach them.
import {
  ApiError,
  type AppStepReportText,
  createApiClient,
  type EffectiveConfig,
  HTTP_ACTION_NAMES,
  mask,
  OPTIONAL_ACTIONS,
  type Repo,
} from '@asf/api';
import { commitFiles, git, revParse } from '@asf/seams';
import { FakeClock, FakeForge } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ServiceLogger } from '../context.js';
import { createHttpApi } from '../http.js';
import { loadMap } from '../mounts.js';
import { type ContextFilesCtx, listContextFiles, readContextFile, snippetOf } from './index.js';
import { renderReport, shortFiles } from './short.js';

const APP: Repo = { owner: 'o', name: 'app' };
const CONTROL: Repo = { owner: 'o', name: 'control' };
const SECRET = 'sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const RUN_A = '11111111-1111-4111-8111-111111111111';
const RUN_B = '22222222-2222-4222-8222-222222222222';
const STEP = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = '2026-12-13T09:00:00Z';

const report = (o: Partial<AppStepReportText> & { stepId: string }): AppStepReportText => ({
  runId: RUN_A,
  key: 'GH-7',
  seq: 2,
  kind: 'build',
  body: JSON.stringify({
    summary: 'Added the flag.',
    testsRun: [{ command: 'pnpm test', passed: true }],
    outcome: 'published',
  }),
  createdAt: new Date('2026-12-12T10:00:00Z'),
  expiresAt: new Date('2027-01-11T10:00:00Z'),
  ...o,
});

describe('the context browser', () => {
  let forge: FakeForge;
  let ctx: ContextFilesCtx;
  let state: {
    deny: string[];
    control: Repo;
    path: string | null;
    reports: Record<string, AppStepReportText[]>;
    warnings: string[];
    /** More listed apps, beside `web` and `blog`. */
    apps: Record<string, { repo: Repo; path?: string }>;
  };

  async function world(app: Record<string, string | Buffer>, control: Record<string, string | Buffer> = {}) {
    await forge.addRepo(APP, { 'README.md': '# app\n', ...app }, { private: true });
    await forge.addRepo(CONTROL, { 'README.md': '# control\n', ...control }, { private: true });
  }

  /** A new commit on a repo's protected branch; `modes` gives a file's mode (its content is the link's target). */
  async function commit(
    repo: Repo,
    files: Record<string, string | Buffer>,
    modes: Record<string, string> = {},
  ): Promise<string> {
    const gitDir = forge.originDir(repo);
    let head = await commitFiles(gitDir, { parent: await revParse(gitDir, 'refs/heads/main'), files, message: 'c' });
    if (Object.keys(modes).length > 0) {
      const env = { GIT_INDEX_FILE: `${gitDir}/test-index` };
      await git(['read-tree', head], { gitDir, env });
      for (const [path, mode] of Object.entries(modes)) {
        const id = (await git(['rev-parse', `${head}:${path}`], { gitDir })).stdout.trim();
        await git(['update-index', '--add', '--cacheinfo', `${mode},${id},${path}`], { gitDir, env });
      }
      const tree = (await git(['write-tree'], { gitDir, env })).stdout.trim();
      head = (await git(['commit-tree', tree, '-p', head, '-m', 'modes'], { gitDir })).stdout.trim();
    }
    await git(['update-ref', 'refs/heads/main', head], { gitDir });
    return head;
  }

  beforeEach(async () => {
    await loadMap();
    forge = new FakeForge();
    state = {
      deny: ['.env*', 'context/private/**'],
      control: CONTROL,
      path: null,
      reports: {},
      warnings: [],
      apps: {},
    };
    const log = (level: string) => (event: string, fields?: object) => {
      if (level === 'warn') state.warnings.push(JSON.stringify({ event, ...fields }));
    };
    ctx = {
      forge,
      mask,
      clock: new FakeClock(NOW),
      log: { info: log('info'), warn: log('warn'), error: log('error') },
      tracker: { keyPrefix: 'GH' },
      store: {
        listAppStepReports: async (app: string, o: { limit: number }) => (state.reports[app] ?? []).slice(0, o.limit),
      },
      get config() {
        return { controlRepo: state.control };
      },
      factory: {
        current: () =>
          ({
            apps: {
              web: { repo: APP, ...(state.path === null ? {} : { path: state.path }) },
              blog: { repo: { owner: 'o', name: 'blog' } },
              ...state.apps,
            },
            policy: { deny: state.deny, apps: {} },
          }) as unknown as EffectiveConfig,
      },
    } as unknown as ContextFilesCtx;
  });
  afterEach(() => forge.cleanup());

  const list = (q?: string) => listContextFiles(ctx, { app: 'web', ...(q === undefined ? {} : { q }) });
  const row = async (path: string, scope = 'app') =>
    (await list()).files.find((f) => f.path === path && f.scope === scope);
  const read = (path: string, scope: 'app' | 'shared' = 'app') => readContextFile(ctx, { app: 'web', scope, path });

  it('lists the app’s AGENTS.md and context, its recent answers as medium, the control repo as Shared, and the reports', async () => {
    await world(
      {
        'AGENTS.md': '# Web\nHow to build.',
        'context/security.md': 'Security.',
        'context/recent/2026-12-10-GH-9.md': 'Nine, lately.',
        'context/data.json': '{}',
        'src/context/code.md': 'Not context.',
      },
      {
        'AGENTS.md': '# Factory',
        'context/terms.md': 'Terms.',
        'context/recent/2026-12-10-GH-3.md': 'Not anyone’s app.',
      },
    );
    state.reports.web = [report({ stepId: STEP(1) })];
    state.reports.blog = [report({ stepId: STEP(2), key: 'GH-8' })];
    const out = await list();
    expect(out.app).toBe('web');
    expect(out.commits.app).toBe(await revParse(forge.originDir(APP), 'refs/heads/main'));
    expect(out.commits.shared).toBe(await revParse(forge.originDir(CONTROL), 'refs/heads/main'));
    expect(out.files.map((f) => [f.kind, f.scope, f.path])).toEqual([
      ['long', 'app', 'AGENTS.md'],
      ['long', 'app', 'context/security.md'],
      ['medium', 'app', 'context/recent/2026-12-10-GH-9.md'],
      ['long', 'shared', 'AGENTS.md'],
      ['long', 'shared', 'context/terms.md'],
      ['short', 'app', 'GH-7/build-2.md'],
    ]);
    expect(out.truncated).toBe(false);
    const medium = out.files[2];
    expect(medium).toMatchObject({ key: 'GH-9', expiresAt: '2027-01-09T00:00:00.000Z', bytes: 13 });
    expect(out.files[5]).toEqual({
      kind: 'short',
      scope: 'app',
      path: 'GH-7/build-2.md',
      step: STEP(1),
      key: 'GH-7',
      modifiedAt: '2026-12-12T10:00:00.000Z',
      bytes: Buffer.byteLength(report({ stepId: STEP(1) }).body),
      expiresAt: '2027-01-11T10:00:00.000Z',
    });
    expect(OPTIONAL_ACTIONS.contextFiles.output.safeParse(out).success).toBe(true);
  });

  it('dates come from the protected branch: the last change and the add', async () => {
    await world({ 'AGENTS.md': 'v1', 'context/a.md': 'A.' });
    const second = await commit(APP, { 'context/a.md': 'A, again.' });
    const at = async (c: string) =>
      new Date(
        (await git(['show', '-s', '--format=%cI', c], { gitDir: forge.originDir(APP) })).stdout.trim(),
      ).toISOString();
    const first = (await git(['rev-list', '--max-parents=0', 'main'], { gitDir: forge.originDir(APP) })).stdout.trim();
    const a = await row('context/a.md');
    expect(a?.modifiedAt).toBe(await at(second));
    expect(a?.addedAt).toBe(await at(first));
    expect((await row('AGENTS.md'))?.addedAt).toBe(await at(first));
  });

  it('a refused, linked, oversized, non-UTF-8 or hidden-text file is listed with why and never read', async () => {
    await world({
      'context/private/salary.md': 'Denied.',
      'context/big.md': 'x'.repeat(24_001),
      'context/latin.md': Buffer.from([0x63, 0x61, 0x66, 0xe9]),
      'context/hidden.md': 'Fine‮text.',
      'context/link.md': 'context/big.md',
      'context/ok.md': 'Fine.',
    });
    await commit(APP, { 'context/link.md': 'context/ok.md' }, { 'context/link.md': '120000' });
    const files = (await list()).files;
    const why = Object.fromEntries(files.map((f) => [f.path, f.leftOut ?? null]));
    expect(why).toEqual({
      'context/ok.md': null,
      'context/big.md': 'too-large',
      'context/hidden.md': 'hidden-text',
      'context/latin.md': 'not-text',
      'context/link.md': 'link',
      'context/private/salary.md': 'denied',
    });
    for (const path of Object.keys(why).filter((p) => p !== 'context/ok.md')) {
      await expect(read(path), path).rejects.toMatchObject({ code: 'not-found' });
    }
    // Absent and refused read the same.
    await expect(read('context/none.md')).rejects.toMatchObject({ code: 'not-found' });
    await expect(read('src/index.ts')).rejects.toMatchObject({ code: 'not-found' });
    expect((await read('context/ok.md')).body).toBe('Fine.');
  });

  it('Shared is listed once: not when the app is the control repo at its root', async () => {
    await world({ 'AGENTS.md': 'Both.' });
    state.control = APP;
    const out = await list();
    // The control repo was read, once, as the app's.
    expect(out.commits.shared).toBe(out.commits.app);
    expect(out.commits.app).not.toBeNull();
    expect(out.files.map((f) => [f.scope, f.path])).toEqual([['app', 'AGENTS.md']]);
    // At an app root of the control repo, its root files are the Shared ones.
    state.path = 'apps/web';
    await commit(APP, { 'apps/web/AGENTS.md': 'Web.' });
    const rooted = await list();
    expect(rooted.files.map((f) => [f.scope, f.path])).toEqual([
      ['app', 'apps/web/AGENTS.md'],
      ['shared', 'AGENTS.md'],
    ]);
  });

  it('Shared with the control repo a listed app at its root: its root files, less a deeper app’s', async () => {
    await world(
      { 'apps/web/AGENTS.md': 'Web.', 'apps/web/context/a.md': 'A.' },
      { 'AGENTS.md': 'Control.', 'context/terms.md': 'Terms.', 'context/docs/x.md': 'Docs app.' },
    );
    state.path = 'apps/web';
    state.apps = { factory: { repo: CONTROL }, docs: { repo: CONTROL, path: 'context/docs' } };
    const out = await list();
    expect(out.files.map((f) => [f.scope, f.path])).toEqual([
      ['app', 'apps/web/AGENTS.md'],
      ['app', 'apps/web/context/a.md'],
      ['shared', 'AGENTS.md'],
      ['shared', 'context/terms.md'],
    ]);
    expect((await read('context/terms.md', 'shared')).body).toBe('Terms.');
    await expect(read('context/docs/x.md', 'shared')).rejects.toMatchObject({ code: 'not-found' });
  });

  it('a repo that cannot be read gives a null commit and no rows; the rest still answers', async () => {
    await world({ 'AGENTS.md': 'App.' });
    state.control = { owner: 'o', name: 'gone' };
    state.reports.web = [report({ stepId: STEP(1) })];
    const out = await list();
    expect(out.commits.shared).toBeNull();
    expect(out.files.map((f) => f.path)).toEqual(['AGENTS.md', 'GH-7/build-2.md']);
    expect(state.warnings.join('\n')).not.toContain('gone');
  });

  it('medium memory past its 30 days is still listed and read; expiresAt says until when agents had it', async () => {
    await world({ 'context/recent/2026-11-01-GH-2.md': 'Old answer.' });
    const r = await row('context/recent/2026-11-01-GH-2.md');
    expect(r).toMatchObject({ kind: 'medium', key: 'GH-2', expiresAt: '2026-12-01T00:00:00.000Z' });
    expect(await read('context/recent/2026-11-01-GH-2.md')).toMatchObject({
      kind: 'medium',
      body: 'Old answer.',
      expiresAt: '2026-12-01T00:00:00.000Z',
    });
  });

  it('review flags: stale_after past is overdue, unreadable is overdue with no date; behind on read', async () => {
    await world({
      'context/due.md': '---\nstale_after: 2026-12-01\n---\n# Due',
      'context/later.md': '---\nstale_after: 2027-06-01\n---\n# Later',
      'context/bad.md': '---\nstale_after: soon\n---\n# Bad',
      'context/plain.md': '# Plain',
    });
    await commit(APP, { 'README.md': 'one' });
    await commit(APP, { 'README.md': 'two' });
    const files = (await list()).files;
    const flags = Object.fromEntries(files.map((f) => [f.path, [f.staleAfter, f.overdue]]));
    expect(flags).toEqual({
      'context/bad.md': [null, true],
      'context/due.md': ['2026-12-01T00:00:00.000Z', true],
      'context/later.md': ['2027-06-01T00:00:00.000Z', false],
      'context/plain.md': [undefined, undefined],
    });
    expect(await read('context/due.md')).toMatchObject({ behind: 2, overdue: true });
  });

  it('short memory: another app’s step and an unknown step are not found; the body is rendered and masked', async () => {
    await world({});
    state.reports.web = [
      report({
        stepId: STEP(1),
        kind: 'fix',
        seq: 3,
        body: JSON.stringify({
          summary: `Fixed it with ${SECRET}.`,
          testsRun: [
            { command: `curl -H ${SECRET}`, passed: false },
            { command: 'pnpm test', passed: true },
          ],
          outcome: 'published',
          cause: 'checks',
          extra: 'never shown',
        }),
      }),
    ];
    state.reports.blog = [report({ stepId: STEP(2) })];
    const got = await readContextFile(ctx, { app: 'web', step: STEP(1) });
    expect(got).toMatchObject({
      kind: 'short',
      scope: 'app',
      path: 'GH-7/fix-3.md',
      modifiedAt: '2026-12-12T10:00:00.000Z',
    });
    expect(got.body).not.toContain(SECRET);
    expect(got.body).not.toContain('never shown');
    expect(got.body).toContain('# Fix report');
    expect(got.body).toContain('Outcome: published');
    expect(got.body).toContain('Cause: checks');
    expect(got.body).toContain('- `pnpm test`: passed');
    expect(got.body).toMatch(/- `curl -H .*`: failed/u);
    await expect(readContextFile(ctx, { app: 'web', step: STEP(2) })).rejects.toMatchObject({ code: 'not-found' });
    await expect(readContextFile(ctx, { app: 'web', step: STEP(9) })).rejects.toMatchObject({ code: 'not-found' });
    await expect(listContextFiles(ctx, { app: 'nope' })).rejects.toBeInstanceOf(ApiError);
    expect(OPTIONAL_ACTIONS.contextFile.output.safeParse(got).success).toBe(true);
  });

  it('two runs of one key: the older run’s reports take their own folder', () => {
    const files = shortFiles([
      report({ stepId: STEP(3), runId: RUN_B, seq: 2 }),
      report({ stepId: STEP(1), runId: RUN_A, seq: 2 }),
      report({ stepId: STEP(2), runId: RUN_A, seq: 3, kind: 'fix' }),
    ]);
    expect(files.map((f) => f.path)).toEqual([
      'GH-7/build-2.md',
      'GH-7 (run 11111111)/build-2.md',
      'GH-7 (run 11111111)/fix-3.md',
    ]);
    expect(renderReport('build', 'not json', mask)).toBe('# Build report\n\n(This report could not be read.)\n');
  });

  it('search: by name, by text with a masked snippet, a left-out file by name only', async () => {
    await world({
      'context/deploys.md': '# Deploys\nWe ship on Fridays.',
      'context/keys.md': `# Keys\nThe token is ${SECRET} for Fridays.`,
      'context/private/fridays.md': 'Fridays are private.',
      'context/big-fridays.md': `${'x'.repeat(24_001)} Fridays`,
    });
    state.reports.web = [report({ stepId: STEP(1) })];
    const out = await list('FRIDAYS');
    expect(out.files.map((f) => [f.path, f.match, f.snippet])).toEqual([
      ['context/big-fridays.md', 'name', undefined],
      ['context/deploys.md', 'text', 'We ship on Fridays.'],
      ['context/keys.md', 'text', expect.stringContaining('for Fridays.')],
      ['context/private/fridays.md', 'name', undefined],
    ]);
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect((await list('pnpm test')).files.map((f) => [f.path, f.match])).toEqual([['GH-7/build-2.md', 'text']]);
    expect((await list('no such words')).files).toEqual([]);
    const long = snippetOf(`${'a '.repeat(200)}needle ${'b '.repeat(200)}`, 'NEEDLE', mask);
    expect([...(long ?? '')].length).toBeLessThanOrEqual(160);
    expect(long).toContain('needle');
  });

  it('caps: past 60 files read, a file is no-room and the list says it is cut; it is still read alone', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 61; i++) files[`context/n${String(i).padStart(2, '0')}.md`] = `Note ${i}.`;
    await world(files);
    const out = await list();
    expect(out.truncated).toBe(true);
    const left = out.files.filter((f) => f.leftOut === 'no-room');
    expect(left.map((f) => f.path)).toEqual(['context/n60.md']);
    expect((await read('context/n60.md')).body).toBe('Note 60.');
  });

  it('caps: a recent file whose name does not parse is other wherever the batch left it, never read', async () => {
    const files: Record<string, string> = { 'context/recent/notes.md': 'Odd name.' };
    for (let i = 0; i < 60; i++)
      files[`context/recent/2026-12-${String(1 + (i % 9)).padStart(2, '0')}-GH-${i}.md`] = `A ${i}.`;
    await world(files);
    const odd = await row('context/recent/notes.md');
    expect(odd).toMatchObject({ kind: 'medium', leftOut: 'other' });
    expect(odd?.key).toBeUndefined();
    await expect(read('context/recent/notes.md')).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('the doors', () => {
  const TOKEN = 'T'.repeat(48);
  const SLACK = 'S'.repeat(48);
  const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };
  const out = { app: 'web', commits: { app: null, shared: null }, files: [], truncated: false };

  it('the cli reaches both; mcp, the session door and slack are refused before any handler', async () => {
    const seen: string[] = [];
    const api = createHttpApi({
      apiToken: TOKEN,
      slackApiToken: SLACK,
      owner: { login: 'octo', id: 4242 },
      log: quiet,
      optional: {
        contextFiles: async (_i, caller) => {
          seen.push(`contextFiles@${caller.door}`);
          return out;
        },
        contextFile: async (_i, caller) => {
          seen.push(`contextFile@${caller.door}`);
          throw new ApiError('not-found', 'no such file');
        },
      },
    });
    for (const name of HTTP_ACTION_NAMES) {
      api.forModule(ACTION_OWNERS[name]).handle(name, async () => {
        throw new ApiError('not-found', 'stub');
      });
    }
    const url = await api.listen(0);
    try {
      expect(api.optionalActions()).toEqual(expect.arrayContaining(['contextFiles', 'contextFile']));
      const cli = createApiClient({ baseUrl: url, apiToken: TOKEN, door: { kind: 'cli' } });
      expect(await cli.contextFiles?.({ app: 'web' })).toEqual(out);
      await expect(cli.contextFile?.({ app: 'web', scope: 'app', path: 'AGENTS.md' })).rejects.toMatchObject({
        code: 'not-found',
      });
      for (const who of [
        { door: 'mcp' as const },
        { door: 'mcp' as const, sessionUserId: 4242 },
        { door: 'slack' as const },
      ]) {
        await expect(api.invokeOptional('contextFiles', { app: 'web' }, who)).rejects.toMatchObject({
          code: 'forbidden',
          rule: 'door',
        });
        await expect(api.invokeOptional('contextFile', { app: 'web', step: STEP(1) }, who)).rejects.toMatchObject({
          code: 'forbidden',
          rule: 'door',
        });
      }
      for (const path of ['/v1/context/files', '/v1/context/file']) {
        const res = await fetch(`${url}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${SLACK}` },
          body: JSON.stringify({ app: 'web' }),
        });
        expect(res.status, path).toBe(403);
      }
      expect(seen).toEqual(['contextFiles@cli', 'contextFile@cli']);
    } finally {
      await api.close();
    }
  });
});
