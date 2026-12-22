// GH-115 part 3: a world for the owner's decisions (adjust, cancel, answer) on the real store, on
// the CLI and the console. Test code only.
import {
  ANSWER_WAIT_EXPIRY_DAYS,
  type ApiError,
  ApiError as ApiErrorClass,
  type DraftBrief,
  type Repo,
  type RunLogEntry,
  type Store,
} from '@asf/api';
import { FakeForge, fakeRepo } from '@asf/seams/fakes';
import { expect } from 'vitest';
import type { Caller, RunControl } from '../../context.js';
import type { People } from '../../launch-context.js';
import { status } from '../../run/status.js';
import { intakeModule } from '../index.js';
import { triageNext } from '../triage.js';
import {
  caller,
  clockOnDbDay,
  effectiveConfig,
  freshDatabase,
  makeCtx,
  OWNER,
  RecordingHttp,
  type TestCtx,
  type TestDb,
} from './harness.js';

export const DAY = 24 * 60 * 60 * 1000;
export const USER_TOKEN = 'ghu_DecisionOwnerToken0123456789abcdefAB';
export const HOLDER_TOKEN = 'ghu_DecisionHolderToken0123456789abcdefA';
export const HOLDER = { login: 'holder', id: 5005 };
export const SECRET = 'sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export const QUESTIONED: DraftBrief = {
  route: 'direct',
  title: 'Add a --json flag to export',
  intent: 'The export command prints JSON when --json is given.',
  acceptance: ['`export --json` prints valid JSON', 'Existing output is unchanged'],
  questions: ['JSON lines or one array?', 'Keep the table header?'],
};

export const SPEC_BRIEF: DraftBrief = {
  route: 'spec',
  title: 'Export formats',
  intent: 'Decide and build the export formats.',
  acceptance: ['`export --format json` prints valid JSON'],
  questions: [],
};

export const PARKED_QUESTIONS = [
  { text: 'Which formats besides JSON?', recommended: 'CSV' },
  { text: 'Keep the old --json flag?', recommended: 'Yes, as an alias' },
];

export interface DecisionWorld {
  db: TestDb;
  forge: FakeForge;
  repo: Repo;
  t: TestCtx;
  http: RecordingHttp;
  /** Runs `RunControl.kill` cancelled (the run module's own control is not wired here). */
  killed: string[];
}

export async function decisionWorld(tag: string): Promise<DecisionWorld> {
  const db = await freshDatabase(tag);
  const forge = new FakeForge();
  const repo = fakeRepo();
  await forge.addRepo(repo, { 'README.md': '# app\n' });
  forge.addUser(USER_TOKEN, { ...OWNER });
  forge.addUser(HOLDER_TOKEN, { ...HOLDER });
  const t = makeCtx({
    store: db.store,
    forge,
    config: effectiveConfig({ 'my-app': repo }),
    controlRepo: repo,
    clock: clockOnDbDay(),
  });
  const killed: string[] = [];
  // `RunControl.kill` as the run module does it: the run and its item go `cancelled` (reason killed).
  const control: RunControl = {
    ...t.ctx.control,
    kill: async (runId, reason, actor) => {
      const run = await db.store.getRun(runId);
      const item = run ? await db.store.getWorkItem(run.workItemId) : null;
      if (!run || !item) return;
      killed.push(runId);
      await db.store.moveRun(runId, {
        from: run.state,
        to: 'cancelled',
        reason,
        actor,
        item: { from: item.state, to: 'cancelled' },
      });
    },
  };
  (t.ctx as { control: RunControl }).control = control;
  const http = new RecordingHttp();
  intakeModule.register(t.ctx, http);
  return { db, forge, repo, t, http, killed };
}

export async function closeDecisionWorld(w: DecisionWorld | undefined): Promise<void> {
  await w?.db.drop();
  await w?.forge.cleanup();
}

export async function refusal(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiErrorClass) return e;
    throw e;
  }
  throw new Error('expected a refusal');
}

/** request → triage → the draft (a person's item). */
export async function drafted(w: DecisionWorld, body: DraftBrief = QUESTIONED) {
  const { key } = await w.http.call('request', { app: 'my-app', text: 'Add a --json flag please' }, caller());
  w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: body } });
  expect(await triageNext(w.t.ctx)).toBe(key);
  const item = await w.db.store.getWorkItemByKey(key);
  const brief = item ? await w.db.store.getLatestBrief(item.id) : null;
  if (!item || !brief) throw new Error('no draft');
  return { key, item, brief };
}

/** A drafted brief accepted on the CLI and claimed: the run is `running`. */
export async function running(w: DecisionWorld, body: DraftBrief = SPEC_BRIEF) {
  const d = await drafted(w, body);
  const { runId } = await w.http.call(
    'accept',
    { key: d.key, confirmKey: d.key, version: d.brief.version, sha256: d.brief.sha256, userToken: USER_TOKEN },
    caller(),
  );
  await w.db.store.moveRun(runId, {
    from: 'queued',
    to: 'running',
    actor: 'service',
    item: { from: 'queued', to: 'running' },
  });
  return { ...d, runId };
}

/** A running Spec run parked on two questions. */
export async function parkedOnAnswer(w: DecisionWorld) {
  const r = await running(w);
  await w.db.store.parkRun({
    runId: r.runId,
    wait: { kind: 'answer', maskedQuestionsJson: JSON.stringify(PARKED_QUESTIONS), count: PARKED_QUESTIONS.length },
    expiresAt: new Date(w.t.clock.now().getTime() + ANSWER_WAIT_EXPIRY_DAYS * DAY),
    actor: 'service',
  });
  return r;
}

/**
 * `status { key }` on the console: the nonce it returns. `user`: the verified person whose token
 * asked (GitHub sign-in plan item 15: the nonce is bound to them); absent, the console's token alone.
 */
export async function consoleNonce(
  w: DecisionWorld,
  key: string,
  user?: { login: string; id: number },
): Promise<string> {
  const out = await status(w.t.ctx, { key }, async () => ({}) as never, { door: 'console', ...(user ? { user } : {}) });
  if (out.kind !== 'item' || !out.decisionNonce) throw new Error('no nonce');
  return out.decisionNonce;
}

/**
 * The console proof of a decision: a fresh nonce (bound to `user` when given), the owner's token, a
 * sign-in an hour ago (no longer read since plan item 15; an older console still sends it).
 */
export async function consoleProof(w: DecisionWorld, key: string, user?: { login: string; id: number }) {
  return {
    nonce: await consoleNonce(w, key, user),
    userToken: USER_TOKEN,
    signedInAt: new Date(w.t.clock.now().getTime() - 60 * 60 * 1000).toISOString(),
  };
}

export const onConsole = (): Caller => caller('console');

export async function logOf(store: Store, workItemId: string): Promise<RunLogEntry[]> {
  return store.listLog({ workItemId, limit: 1000 });
}

export async function lastRow(store: Store, workItemId: string): Promise<RunLogEntry | undefined> {
  return (await logOf(store, workItemId)).at(-1);
}

/** Turns `console` off in the applied decision doors while `fn` runs. */
export async function withConsoleOff<T>(w: DecisionWorld, fn: () => Promise<T>): Promise<T> {
  const before = w.t.state.config;
  if (!before) throw new Error('no config');
  w.t.state.config = { ...before, policy: { ...before.policy, decisionDoors: ['cli'] } };
  try {
    return await fn();
  } finally {
    w.t.state.config = before;
  }
}

/** A v0.8 level-holder (Ship) for every forge ID: the configured owner is still the only one who decides. */
export async function withLevelHolders<T>(w: DecisionWorld, fn: () => Promise<T>): Promise<T> {
  const people = w.t.ctx.people;
  const holder: People = {
    levelOf: async () => ({ kind: 'level', level: 'ship' }),
    authorize: async (id) => ({ ok: true, person: { opaqueId: (await w.db.store.personId(id)).id, level: 'ship' } }),
    stepStart: async () => ({ go: true, level: 'ship' }),
  };
  (w.t.ctx as { people: People }).people = holder;
  try {
    return await fn();
  } finally {
    (w.t.ctx as { people: People }).people = people;
  }
}

/** A CLI caller who sent their own user token (a level-holder through the CLI door), not the owner. */
export async function cliPerson(w: DecisionWorld, forgeId: number): Promise<Caller> {
  const opaqueId = (await w.db.store.personId(forgeId)).id;
  return {
    ...caller('cli'),
    actor: `person:${opaqueId}@cli`,
    person: { opaqueId, level: 'ship' },
  };
}
