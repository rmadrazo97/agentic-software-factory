// v1.x ASK, the service side (plan-v1.x §4 "ASK"; context "Asking"; V1x contracts design D3; wave 1
// wiring). `ask` is on while the applied locked core pack holds `core:answer` (read on every call);
// else a call answers `not-enabled` and the MCP door lists no tool.
//
// This module imports no optional package. It gives `@asf/ask`'s handler:
// - the asker: the person the door verified (any level: asking is a read), or the owner for a door
//   token's own call; never a door's claim (ASK-5);
// - the runner (`AnswerRunner`, D3): one `ask` run per question, `running` from its insert and
//   answered in the caller's request; its one `ask` step over the mount, through the executor's ask
//   form (no checkout, no credential, nothing but the model; ASK-5), then `done` or `failed`;
// - the store (`PgStore.asks`): the run row and the masked log (ASK-3, ASK-4).
import {
  type AlertRunFields,
  type AnswerStepInput,
  ApiError,
  ASK_LIMITS,
  type AskReply,
  type AskStore,
  type EffectiveConfig,
  STEP_LIMITS,
  type VerifiedUser,
} from '@asf/api';
import type { TarEntry } from '@asf/seams';
import type { Caller, ServiceContext } from '../context.js';
import { meterModeFor, newRunRoute, runBudgetUsd } from '../run/key-route.js';
import { runnerModelId } from '../run/limits.js';
import { NoAskSlot } from '../run/live.js';

/** `@asf/ask`'s `Asker` (the same shape): only a member asks. */
export type AskAsker =
  | { kind: 'member'; personId: string; forge: { login: string; id: number } }
  | { kind: 'non-member' };

/** `@asf/ask`'s `AnswerRunner` (the same shape). */
export interface AskRunner {
  busy(): Promise<'factory-busy' | 'factory-paused' | null>;
  open(i: { personId: string }): Promise<{ runId: string }>;
  run(i: {
    runId: string;
    mountTar: Buffer;
    mountFiles: Readonly<Record<string, string>>;
    input: { question: string; scopes: { scope: string; commit: string }[] };
  }): Promise<unknown | null>;
  abandon(runId: string, end?: 'failed' | 'done'): Promise<void>;
}

/**
 * The asker of a call: the person the door verified (`Caller.person`, read at their level now), or,
 * for a door token's own call (no user token), the configured owner. Anything else is not a member.
 * The console's token is no person's credential (its server may have other people signed in), so its
 * call must name the person, or it would answer them from what only the owner may read.
 */
export async function askerOf(
  ctx: Pick<ServiceContext, 'store' | 'config'>,
  caller: Caller,
  user: VerifiedUser | null,
): Promise<AskAsker> {
  if (user && caller.person) return { kind: 'member', personId: caller.person.opaqueId, forge: { ...user } };
  if (user === null && caller.door === 'console') {
    throw new ApiError('unauthorized', 'sign in with GitHub to ask a question', 'user-token');
  }
  if (user === null) {
    const owner = ctx.config.owner;
    const { id } = await ctx.store.personId(owner.id);
    return { kind: 'member', personId: id, forge: { login: owner.login, id: owner.id } };
  }
  // A verified user the service could not place (no applied configuration yet): the owner only.
  if (user.id === ctx.config.owner.id) {
    const { id } = await ctx.store.personId(user.id);
    return { kind: 'member', personId: id, forge: { ...user } };
  }
  return { kind: 'non-member' };
}

/** The run fields of an ask run: the applied runner and route; the factory commit as its commit. */
function askRunFields(ctx: Pick<ServiceContext, 'routes' | 'sandbox'>, config: EffectiveConfig): AlertRunFields {
  const route = newRunRoute(ctx, config);
  const modelId = runnerModelId(config);
  if (!modelId) throw new Error('ask: the runner model is not allowed');
  // `runs.app` names an app: an ask reads every app the asker can read, so the row names the first.
  const app = Object.keys(config.apps).sort()[0];
  if (!app) throw new Error('ask: no app is configured');
  const delivered = ctx.sandbox.delivers();
  return {
    app,
    lane: 'maintenance',
    agent: 'core:answer',
    route: route.route,
    spendNote: route.spendNote,
    isolationDelivered: delivered.isolation,
    egressDelivered: delivered.egress,
    harnessType: config.runner.harness.type,
    harnessVersion: config.runner.harness.version,
    modelTier: config.runner.model,
    modelId,
    factoryCommit: config.commit,
    appCommit: config.commit,
  };
}

/** The mount as the step's worktree entries (`<folder>/<path>`, text files only, read-only mode). */
export function mountEntries(files: Readonly<Record<string, string>>): TarEntry[] {
  return Object.entries(files)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, text]) => ({ path, type: 'file' as const, content: Buffer.from(text, 'utf8'), mode: 0o444 }));
}

/**
 * D3's runner over the service's own parts: `open` records the `ask` run (`running`, claimed by
 * this service), `run` drives its one `ask` step through the executor and ends the run, `abandon`
 * ends a run no step runs for; `no-slot` says no slot was free. A step that fails, times out or breaks the schema answers null.
 */
export function askRunnerFor(
  ctx: Pick<ServiceContext, 'factory' | 'routes' | 'sandbox' | 'steps' | 'config' | 'log' | 'store' | 'control'>,
  asks: Pick<AskStore, 'openAskRun' | 'endAskRun'>,
): AskRunner {
  return {
    async busy() {
      if (await ctx.control.paused()) return 'factory-paused';
      // Every run at work (between its steps too), and every step of none (triage, a session review)
      // or of another question.
      const [runs, steps] = await Promise.all([
        ctx.store.listRuns({ states: ['running'], limit: 1000 }),
        ctx.store.getRunningSteps(),
      ]);
      const work = new Set(runs.filter((r) => r.trigger !== 'ask').map((r) => r.id));
      const others = steps.filter((s) => s.runId === null || !work.has(s.runId)).length;
      return work.size + others >= (ctx.config.run?.maxLiveSteps ?? 1) ? 'factory-busy' : null;
    },
    async open() {
      const config = ctx.factory.current();
      if (!config) throw new Error('ask: no applied configuration');
      const run = askRunFields(ctx, config);
      const opened = await asks.openAskRun({ run, workerId: ctx.config.workerId });
      if (run.route === 'seat') return opened;
      // On a key route no model call is admitted for a run without its meter facts.
      const meterMode = meterModeFor(ctx.config.deploy, config.models.provider);
      try {
        await ctx.store.setRunMeter(opened.runId, {
          meterMode,
          startClass: 'background',
          budgetUsd: Math.min(ASK_LIMITS.budgetUsd, runBudgetUsd(config) ?? ASK_LIMITS.budgetUsd),
          callCap: meterMode === 'count' ? 2 * STEP_LIMITS.askTurns : null,
        });
      } catch (e) {
        await asks.endAskRun(opened.runId, { state: 'failed', reason: 'preflight' });
        throw e;
      }
      return opened;
    },
    async run(i) {
      const input: AnswerStepInput = { kind: 'ask', question: i.input.question, scopes: i.input.scopes };
      let structured: unknown = null;
      try {
        const res = await ctx.steps.runStep({
          kind: 'ask',
          workItemId: null,
          runId: i.runId,
          stdinText: '',
          input,
          mount: mountEntries(i.mountFiles),
          budgetMs: STEP_LIMITS.askTimeoutSeconds * 1000,
          ask: true,
        });
        structured = res.result.ok && !res.timedOut && !res.killed ? (res.result.structured ?? null) : null;
      } catch (e) {
        if (e instanceof NoAskSlot) {
          await asks.endAskRun(i.runId, { state: 'failed', reason: 'preflight' });
          return 'no-slot';
        }
        ctx.log.warn('ask.step_failed', { runId: i.runId, error: e instanceof Error ? e.name : 'unknown' });
        structured = null;
      }
      await asks
        .endAskRun(i.runId, structured === null ? { state: 'failed', reason: 'harness' } : { state: 'done' })
        .catch(() => ctx.log.error('ask.end_failed', { runId: i.runId }));
      return structured;
    },
    async abandon(runId, end = 'failed') {
      await asks.endAskRun(runId, end === 'done' ? { state: 'done' } : { state: 'failed', reason: 'preflight' });
    },
  };
}

/** What the wiring builds from `@asf/ask`'s `createAsk`: the action, and the daily expiry. */
export interface AskServing {
  /** Whether `ask` is on now (the MCP door lists its tool only then). */
  on(): boolean;
  ask(input: { question: string }, caller: Caller, user: VerifiedUser | null): Promise<AskReply>;
  expire(): Promise<number>;
}
