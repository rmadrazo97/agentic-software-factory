// v1.x ASK, the service side (plan-v1.x §4 "ASK"; context "Asking"; V1x contracts design D3; wave 1
// wiring). Off while `DeployConfig.ask` is absent: `wiring.ts` loads `@asf/ask` (by a dynamic
// import) and the doors serve `ask` only when it is set (no route, no tool, no command otherwise;
// inv-X-1, X-2). With it set, `ask` is on only while the applied locked core pack holds `core:answer`
// (the design's own off switch, read on every call); else a call answers `not-enabled`.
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
  type AskReply,
  type AskStore,
  type EffectiveConfig,
  STEP_LIMITS,
  type VerifiedUser,
} from '@asf/api';
import type { TarEntry } from '@asf/seams';
import type { Caller, ServiceContext } from '../context.js';
import { newRunRoute } from '../run/key-route.js';
import { runnerModelId } from '../run/limits.js';

/** `@asf/ask`'s `Asker` (the same shape): only a member asks. */
export type AskAsker =
  | { kind: 'member'; personId: string; forge: { login: string; id: number } }
  | { kind: 'non-member' };

/** `@asf/ask`'s `AnswerRunner` (the same shape). */
export interface AskRunner {
  open(i: { personId: string }): Promise<{ runId: string }>;
  run(i: {
    runId: string;
    mountTar: Buffer;
    mountFiles: Readonly<Record<string, string>>;
    input: { question: string; scopes: { scope: string; commit: string }[] };
  }): Promise<unknown | null>;
  abandon(runId: string): Promise<void>;
}

/**
 * The asker of a call: the person the door verified (`Caller.person`, read at their level now), or,
 * for a door token's own call (no user token), the configured owner. Anything else is not a member.
 */
export async function askerOf(
  ctx: Pick<ServiceContext, 'store' | 'config'>,
  caller: Caller,
  user: VerifiedUser | null,
): Promise<AskAsker> {
  if (user && caller.person) return { kind: 'member', personId: caller.person.opaqueId, forge: { ...user } };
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
 * ends a run the cap refused. A step that fails, times out or breaks the schema answers null.
 */
export function askRunnerFor(
  ctx: Pick<ServiceContext, 'factory' | 'routes' | 'sandbox' | 'steps' | 'config' | 'log'>,
  asks: Pick<AskStore, 'openAskRun' | 'endAskRun'>,
): AskRunner {
  return {
    async open() {
      const config = ctx.factory.current();
      if (!config) throw new Error('ask: no applied configuration');
      return asks.openAskRun({ run: askRunFields(ctx, config), workerId: ctx.config.workerId });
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
        ctx.log.warn('ask.step_failed', { runId: i.runId, error: e instanceof Error ? e.name : 'unknown' });
        structured = null;
      }
      await asks
        .endAskRun(i.runId, structured === null ? { state: 'failed', reason: 'harness' } : { state: 'done' })
        .catch(() => ctx.log.error('ask.end_failed', { runId: i.runId }));
      return structured;
    },
    async abandon(runId) {
      await asks.endAskRun(runId, { state: 'failed', reason: 'preflight' });
    },
  };
}

/** What the wiring builds from `@asf/ask`'s `createAsk`: the action, and the daily expiry. */
export interface AskServing {
  ask(input: { question: string }, caller: Caller, user: VerifiedUser | null): Promise<AskReply>;
  expire(): Promise<number>;
}
