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
import { ForgeError } from '@asf/seams';
import { afterEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ActionHandler, type ServiceContext, type ServiceLogger } from '../context.js';
import { AppDriftCache, type DriftNotice, operationsDriftRead } from '../drift.js';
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
  it('a legacy tree: answers as an unbound route (same status and body), in process too, and reaches no handler', async () => {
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

const deps = (
  ctx: Pick<ServiceContext, 'config' | 'store' | 'factory'>,
  notices: DriftNotice[] = [],
  failedAt: string | null = null,
) => ({
  ctx,
  restartNeeded: () => ['host.yaml'],
  killedApps: async () => [] as string[],
  appDrift: () => ({ notices, checkedAt: notices.length > 0 ? '2026-12-15T10:00:00.000Z' : null, failedAt }),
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

  it('review of #213: a stop held by code alone shows the reason the code wrote; a flag keeps its own', async () => {
    const code = ctxOf({
      ops: { paused: true, pauseReason: 'Emergency stop (owner)' },
      state: {
        paused: true,
        pauseReason: 'code',
        operations: { emergency: false, codePaused: true, codePausedApps: [] },
      },
    });
    expect((await operationsView(deps(code))).operations.pauseReason).toBe('Emergency stop (owner)');
    const flag = ctxOf({
      ops: {},
      state: {
        paused: true,
        pauseReason: 'owner',
        operations: { emergency: true, codePaused: false, codePausedApps: [] },
      },
    });
    expect((await operationsView(deps(flag))).operations.pauseReason).toBe('owner');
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
    expect(cache.current()).toEqual({ notices: [], checkedAt: null, failedAt: null });
    await cache.refresh(); // joins the background read `current` started (one at a time)
    legacy = false;
    await cache.refresh();
    expect(cache.current()).toEqual({ notices: [], checkedAt: '2026-12-15T10:00:00.000Z', failedAt: null });
    expect(reads).toBe(1);
    now = new Date('2026-12-15T10:02:00.000Z');
    cache.current(); // stale: a background read starts
    await cache.refresh();
    expect(reads).toBe(2);
    expect(cache.current().checkedAt).toBe('2026-12-15T10:02:00.000Z');
  });

  it('review of #213: a read that throws keeps the last result, shows the failure and backs off', async () => {
    let fail = false;
    let reads = 0;
    let now = new Date('2026-12-15T10:00:00.000Z');
    const cache = new AppDriftCache(
      () => {
        reads += 1;
        return fail
          ? Promise.reject(new Error('down'))
          : Promise.resolve([{ check: 'app-installation' as const, app: 'a', reason: 'r' }]);
      },
      () => now,
      15 * 60_000,
      60_000,
    );
    await cache.refresh();
    fail = true;
    now = new Date('2026-12-15T10:20:00.000Z'); // stale: due again
    cache.current();
    await cache.refresh(); // joins the background read, which fails
    const r = cache.current();
    expect(r).toEqual({
      notices: [{ check: 'app-installation', app: 'a', reason: 'r' }],
      checkedAt: '2026-12-15T10:00:00.000Z',
      failedAt: '2026-12-15T10:20:00.000Z',
    });
    // Within the backoff, calls do not read again.
    const before = reads;
    for (let i = 0; i < 5; i += 1) cache.current();
    await cache.refresh(); // an explicit refresh still reads (start's hook)
    expect(reads).toBe(before + 1);
    for (let i = 0; i < 5; i += 1) cache.current();
    expect(reads).toBe(before + 1);
    // After it, one read; a success clears the failure.
    fail = false;
    now = new Date('2026-12-15T10:21:01.000Z');
    cache.current();
    await cache.refresh();
    expect(cache.current()).toMatchObject({ checkedAt: '2026-12-15T10:21:01.000Z', failedAt: null });
  });

  it('review of #213: a failed drift read is a notice in the answer, never "checked, none"', async () => {
    const v = OPTIONAL_ACTIONS.operations.output.parse(
      await operationsView(deps(ctxOf({ ops: {} }), [], '2026-12-15T10:20:00.000Z')),
    );
    expect(v.drift).toEqual({
      checkedAt: null,
      items: [
        {
          check: 'drift',
          level: 'notice',
          reason:
            "the app repos' drift could not be read (last tried 2026-12-15T10:20:00.000Z); the service tries again",
        },
      ],
    });
  });

  it('review of #213: the read is gated as the action is, logs each notice once, and throws on failure', async () => {
    const warns: [string, unknown][] = [];
    const log = { warn: (e: string, d: unknown) => warns.push([e, d]) };
    const applied = { apps: { shop: { repo: { owner: 'octo', name: 'shop' } } }, policy: { apps: {} } } as never;
    const forge = {
      installation: async () => {
        throw new ForgeError('not-found', 'no installation');
      },
      defaultBranch: async () => ({ name: 'main' }),
      branchRules: async () => ({}) as never,
    } as never;
    // Legacy (operations() null), or OFS with nothing applied: nothing is read.
    expect(operationsDriftRead({ operations: () => null, current: () => applied }, forge, REPO, log)).toBeNull();
    expect(operationsDriftRead({ operations: () => ({}), current: () => null }, forge, REPO, log)).toBeNull();
    // An OFS process whose format is still `legacy` (first OFS apply refused) is still read.
    const factory = { operations: () => ({}), current: () => applied };
    const logged = new Set<string>();
    expect(await operationsDriftRead(factory, forge, REPO, log, logged)).toHaveLength(1);
    expect(await operationsDriftRead(factory, forge, REPO, log, logged)).toHaveLength(1);
    expect(warns.filter(([e]) => e === 'drift.notice')).toHaveLength(1);
    // A read that throws (here: the applied config cannot be walked) is logged and thrown, not swallowed.
    const broken = {
      policy: { apps: {} },
      get apps(): never {
        throw new TypeError('boom');
      },
    } as never;
    const failing = operationsDriftRead({ operations: () => ({}), current: () => broken }, forge, REPO, log);
    await expect(failing).rejects.toBeDefined();
    expect(warns.some(([e]) => e === 'drift.unreadable')).toBe(true);
  });
});
