// plan-ofs WP7b: the `operations` action. Over HTTP, off (a legacy tree) its route answers byte for
// byte as an unbound one and the in-process call (the MCP door's path) is refused the same way; on,
// the switch is read at each call, so an apply that switches the format in a running process serves
// it with no restart. The answer itself: legacy refused, drift from the apply's refusals and the app
// notices, an unreadable stop record refused (never guessed).
import {
  ACTIONS,
  ApiError,
  type FactoryState,
  HTTP_ACTION_NAMES,
  type HttpActionName,
  OPTIONAL_ACTIONS,
  type SpecProblem,
} from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ActionHandler, type ServiceContext, type ServiceLogger } from '../context.js';
import { AppDriftCache, type DriftNotice } from '../drift.js';
import { createHttpApi, type HttpApi } from '../http.js';
import { operationsServed, operationsView } from './operations-view.js';

const TOKEN = 'T'.repeat(48);
const OWNER = { login: 'octo', id: 4242 };
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };
const REPO = { owner: 'octo', name: 'factory-control' };

let api: HttpApi | null = null;
afterEach(async () => {
  await api?.close();
  api = null;
});

const SAMPLE = {
  appliedCommit: 'a'.repeat(40),
  operations: { paused: false, pauseReason: '', pausedApps: [], dailyRunCap: 10, liveSteps: 1, sessionPollSeconds: 60 },
  code: {},
  scopes: [],
  restartNeeded: [],
  drift: { checkedAt: null, items: [] },
};

async function start(on: { value: boolean }) {
  let calls = 0;
  api = createHttpApi({
    apiToken: TOKEN,
    owner: OWNER,
    log: quiet,
    optional: {
      operations: async () => {
        calls += 1;
        return SAMPLE;
      },
    },
    operationsOn: () => on.value,
  });
  for (const name of HTTP_ACTION_NAMES) {
    const handler: ActionHandler<HttpActionName> = async () => ({}) as never;
    api.forModule(ACTION_OWNERS[name]).handle(name, handler);
  }
  const url = await api.listen(0);
  const post = async (path: string, body: unknown) => {
    const r = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(body),
    });
    return { status: r.status, text: await r.text() };
  };
  return { post, calls: () => calls, api: api as HttpApi };
}

describe('WP7b operations (http)', () => {
  it('a legacy tree: answers byte for byte as an unbound route, in process too, and reaches no handler', async () => {
    const { post, calls, api } = await start({ value: false });
    const unbound = await post('/v1/no-such-action', {});
    expect(unbound.status).toBe(404);
    expect(await post('/v1/operations', {})).toEqual(unbound);
    expect(await post('/v1/operations', { junk: true })).toEqual(unbound);
    await expect(api.invokeOptional('operations', {}, { door: 'mcp' })).rejects.toMatchObject({ code: 'not-found' });
    expect(api.optionalActions()).not.toContain('operations');
    expect(calls()).toBe(0);
    // Not in the served catalogue (no X-1 section names it).
    expect(Object.values(ACTIONS).map((a) => a.path as string)).not.toContain('/v1/operations');
  });

  it('an OFS tree applied in a running process: served at once with no restart; read again at each call', async () => {
    const on = { value: false };
    const { post, calls, api } = await start(on);
    expect((await post('/v1/operations', {})).status).toBe(404);
    on.value = true; // the first OFS apply of this process
    const r = await post('/v1/operations', {});
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toEqual(SAMPLE);
    expect(await api.invokeOptional('operations', {}, { door: 'mcp' })).toEqual(SAMPLE);
    expect(api.optionalActions()).toContain('operations');
    expect(calls()).toBe(2);
    expect((await post('/v1/operations', { junk: true })).status).toBe(400);
  });
});

function ctxOf(o: {
  ops: Record<string, unknown> | null;
  state?: Partial<FactoryState>;
  pausePrs?: unknown;
  problems?: SpecProblem[];
}): Pick<ServiceContext, 'config' | 'store' | 'factory'> {
  return {
    config: { controlRepo: REPO, dailyRunCap: 1000, deploy: { mode: 'local' } },
    store: {
      getFactoryState: async () => ({
        paused: false,
        pauseReason: null,
        appliedCommit: 'b'.repeat(40),
        operations: { emergency: false, codePaused: false, codePausedApps: [] },
        ...o.state,
      }),
      getPausePrs: async () => o.pausePrs ?? null,
    },
    factory: {
      operations: () => o.ops,
      current: () => null,
      lastProblems: () => o.problems ?? [],
    },
  } as unknown as Pick<ServiceContext, 'config' | 'store' | 'factory'>;
}

const deps = (ctx: Pick<ServiceContext, 'config' | 'store' | 'factory'>, notices: DriftNotice[] = []) => ({
  ctx,
  restartNeeded: () => ['host.yaml'],
  killedApps: async () => [] as string[],
  appDrift: () => ({ notices, checkedAt: notices.length > 0 ? '2026-12-15T10:00:00.000Z' : null }),
});

const problem = (rule: string, message: string): SpecProblem => ({
  file: '.factory/factory.yaml',
  line: null,
  rule,
  layer: 'resolve',
  message,
  fix: 'fix it',
});

describe('WP7b operationsView', () => {
  it('a legacy install is never served: operations() is null', async () => {
    const ctx = ctxOf({ ops: null });
    expect(operationsServed(ctx.factory)).toBe(false);
    await expect(operationsView(deps(ctx))).rejects.toEqual(new ApiError('not-found', 'no such action'));
    expect(operationsServed(ctxOf({ ops: {} }).factory)).toBe(true);
  });

  it('drift: the apply refusals that are §7.7 checks block; other refusals are not drift; app notices are notices', async () => {
    const ctx = ctxOf({
      ops: { liveSteps: 2, sessionPollSeconds: 120, dailyRunCap: 50 },
      problems: [
        problem(
          'rulesets-weaker',
          "the control repo's live protection is weaker than committed: deletion is not blocked",
        ),
        problem('codeowners-changed', 'CODEOWNERS has another rule'),
        problem('slots', 'liveSteps needs 1 slot VM'),
        problem('schema', 'not drift'),
      ],
    });
    const v = OPTIONAL_ACTIONS.operations.output.parse(
      await operationsView(
        deps(ctx, [
          { check: 'app-installation', app: 'shop', reason: 'the App is not installed on the repository' },
          { check: 'rulesets-weaker', app: 'shop', reason: 'deletion is not blocked' },
        ]),
      ),
    );
    expect(v.drift).toEqual({
      checkedAt: '2026-12-15T10:00:00.000Z',
      items: [
        {
          check: 'rulesets',
          level: 'blocks',
          reason: "the control repo's live protection is weaker than committed: deletion is not blocked",
        },
        { check: 'codeowners', level: 'blocks', reason: 'CODEOWNERS has another rule' },
        { check: 'slots', level: 'blocks', reason: 'liveSteps needs 1 slot VM' },
        {
          check: 'app-installation',
          level: 'notice',
          app: 'shop',
          reason: 'the App is not installed on the repository',
        },
        { check: 'rulesets', level: 'notice', app: 'shop', reason: 'deletion is not blocked' },
      ],
    });
    // The code as written; the start-time values are what this process runs; restart-needed passed on.
    expect(v.code).toEqual({ liveSteps: 2, sessionPollSeconds: 120, dailyRunCap: 50 });
    expect(v.operations).toMatchObject({ dailyRunCap: 50, liveSteps: 1, sessionPollSeconds: 60 });
    expect(v.restartNeeded).toEqual(['host.yaml']);
    expect(v.appliedCommit).toBe('b'.repeat(40));
  });

  it('app scopes: a code pause with no flag, and a stop PR record, each shown; pausedApps is the effective list', async () => {
    const ctx = ctxOf({
      ops: { pausedApps: ['shop'] },
      state: { operations: { emergency: false, codePaused: false, codePausedApps: ['shop'] } },
      pausePrs: {
        apps: { blog: { stop: { number: 7, branch: 'factory/operations-stop-app-blog-x', state: 'merged' } } },
      },
    });
    const v = OPTIONAL_ACTIONS.operations.output.parse(await operationsView(deps(ctx)));
    expect(v.scopes.map((s) => [s.scope, s.paused, s.codePaused, s.stopPr?.number ?? null])).toEqual([
      [{ kind: 'factory' }, false, false, null],
      [{ kind: 'app', app: 'blog' }, false, false, 7],
      [{ kind: 'app', app: 'shop' }, true, true, null],
    ]);
    expect(v.operations.pausedApps).toEqual(['shop']);
    expect(v.scopes[1]?.stopPr?.url).toBe('https://github.com/octo/factory-control/pull/7');
  });

  it('a stop record this release cannot read is refused, never guessed', async () => {
    const ctx = ctxOf({ ops: {}, pausePrs: { factory: { stop: { number: 'x' } } } });
    await expect(operationsView(deps(ctx))).rejects.toMatchObject({ code: 'unavailable', rule: 'pause-pr-unreadable' });
  });
});

describe('WP7b AppDriftCache', () => {
  it('not read yet is distinct from none; a null read (legacy) stays unread; a stale result is read again', async () => {
    let now = new Date('2026-12-15T10:00:00.000Z');
    let reads = 0;
    let legacy = true;
    const cache = new AppDriftCache(
      () => {
        if (legacy) return null;
        reads += 1;
        return Promise.resolve([]);
      },
      () => now,
      60_000,
    );
    await cache.refresh();
    expect(cache.current()).toEqual({ notices: [], checkedAt: null });
    await cache.refresh(); // joins the background read `current` started (one at a time)
    legacy = false;
    await cache.refresh();
    expect(cache.current()).toEqual({ notices: [], checkedAt: '2026-12-15T10:00:00.000Z' });
    expect(reads).toBe(1);
    now = new Date('2026-12-15T10:02:00.000Z');
    cache.current(); // stale: a background read starts
    await cache.refresh();
    expect(reads).toBe(2);
    expect(cache.current().checkedAt).toBe('2026-12-15T10:02:00.000Z');
  });

  it('a read that throws keeps the last result', async () => {
    let fail = false;
    const cache = new AppDriftCache(
      () =>
        fail
          ? Promise.reject(new Error('down'))
          : Promise.resolve([{ check: 'app-installation', app: 'a', reason: 'r' }]),
      () => new Date('2026-12-15T10:00:00.000Z'),
    );
    await cache.refresh();
    fail = true;
    await cache.refresh();
    expect(cache.current().notices).toHaveLength(1);
  });
});
