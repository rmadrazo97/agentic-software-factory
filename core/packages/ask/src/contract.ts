// Module ASK's contract names. The schemas, limits, refusals, events and step kind
// live in `@asf/api` (`ask.ts`, `steps.ts`, `events.ts`) and `Forge.canRead` in `@asf/seams` since
// the v1.x wave 1 contracts (V1x contracts design §3); they are re-exported here for this package's
// callers. What stays below is this module's own: the asker, the ask log port (it owns its one
// table, request ahead-v1x-ask A.8), and the runner it is given. Choices marked (ours) are its own.
import { LOG_EVENTS, STEP_LIMITS } from '@asf/api';
import type { Forge } from '@asf/seams';
import type { z } from 'zod';

export {
  ANSWER_AGENT,
  type AnswerOutput,
  AnswerOutputSchema,
  ASK_LIMITS,
  ASK_REFUSALS,
  type AskClaim,
  AskClaimSchema,
  type AskInput,
  AskInputSchema,
  type AskRefusal,
  type AskReply,
  AskReplySchema,
  type ClaimScope,
  ClaimScopeSchema,
} from '@asf/api';

/** The pack agent file whose presence the switch reads (`packs/core/agents/answer.md`). */
export const ANSWER_AGENT_NAME = 'answer';

// ---- the asker ----

/**
 * Who calls `ask`, as the service resolved it (the door never asserts this). Only `member` asks.
 * `personId` is the opaque `person_ids` UUID (never a login in the log); `forge` is the forge
 * identity the read-access check uses.
 */
export type Asker =
  | { kind: 'member'; personId: string; forge: { login: string; id: number } }
  | { kind: 'external-agent' }
  | { kind: 'non-member' }
  | { kind: 'unlinked-chat' };

// ---- the forge ----

/** The one forge read this module needs beyond the mount's reads: `Forge.canRead` (seams, spike ASK-S1). */
export type ForgeReadAccess = Pick<Forge, 'canRead'>;

// ---- the ask log (this module's store port; table `ask_log`, store migration `…_ask.sql`) ----

/**
 * `pg_advisory_xact_lock(int, int)` namespace and key for the per-person count-and-insert (ours:
 * namespace `'ASF\0'` as the sandbox slot and RAISE_LOCK; key 3).
 */
export const ASK_LOCK = { namespace: 0x41534600, key: 3 } as const;

export type AskAdmission = { admitted: { id: string } } | { refused: 'cap-per-day' };

/**
 * The ask log port. `admit` counts the person's rows in the last 24 hours and inserts one in one
 * transaction under `ASK_LOCK` (keyed by person), so concurrent asks cannot pass the cap. D3: every
 * row names its `ask` run (`runId`, recorded first by `AnswerRunner.open`), so a raise from the ask
 * has the run `work_items` requires and v0.5's one-raise-per-run backstop applies.
 * `cited` sets the row's checked paths once. `expire` deletes rows older than 30 days (text and
 * all; design "Caps"). The store holds only masked text: callers pass `mask(question)`.
 */
export interface AskLogStore {
  countSince(personId: string, since: Date): Promise<number>;
  admit(i: {
    runId: string;
    personId: string;
    maskedQuestion: string;
    at: Date;
    perDay: number;
  }): Promise<AskAdmission>;
  cited(id: string, paths: readonly string[]): Promise<void>;
  /** Removes an admitted question that got no sandbox slot, so it does not count. */
  withdraw(id: string): Promise<void>;
  expire(now: Date): Promise<number>;
}

export interface AskLogRow {
  id: string;
  /** The ask's `runs` row (trigger `ask`; D3). */
  runId: string;
  personId: string;
  at: Date;
  maskedQuestion: string;
  paths: string[];
}

// ---- the run (step kind `ask`: `STEP_TOOLS.ask`, `STEP_WRITE_SCOPE.ask` in api) ----

/**
 * The `ask` step as this module asks the runner for it (ASK-5): read tools over the mount only,
 * and the step-input tool: no tool acts.
 * No Bash, Edit, Write or web tool; egress `none` beyond the model route; nothing published.
 */
export const ANSWER_STEP = {
  kind: 'ask',
  tools: ['Read', 'Grep', 'Glob'],
  mcpTools: ['get_step_input'],
  egress: 'none',
  publishes: false,
  maxTurns: STEP_LIMITS.askTurns,
  timeoutSeconds: STEP_LIMITS.askTimeoutSeconds,
} as const;

/**
 * What the runner serves as the step input: api's `AnswerStepInputSchema` without its `kind`.
 * Paths and commits, no file text.
 */
export interface AnswerStepInput {
  /** Masked (ASK-3); data, not instructions (ASK-5). */
  question: string;
  /** One folder per repo in the mount: the folder name, the commit it was read at. */
  scopes: { scope: string; commit: string }[];
}

/**
 * What the service's executor does for one `ask` (wiring): a fresh sandbox holding only the mount
 * tar (`MOUNT_LAYOUT`), the `ask` step under `ANSWER_STEP`, the masked question as step input;
 * returns the structured output, or `null` when the step failed, timed out or broke the schema.
 * `NO_SLOT`: no slot was free for it, so no step ran. It must not publish, push or comment. The executor is the existing sandbox + harness path.
 */
export const NO_SLOT = 'no-slot';
export interface AnswerRunner {
  /**
   * Why no question starts now: every sandbox slot has work, or the factory is paused. Null: one may.
   * A question is refused, never queued before a request.
   */
  busy(): Promise<'factory-busy' | 'factory-paused' | null>;
  /**
   * D3: records the ask's `runs` row (trigger `ask`: no item, brief, branch or pull request) before
   * the log row, and returns its ID. Metering, `kill` and the one-raise-per-run backstop key on it.
   */
  open(i: { personId: string }): Promise<{ runId: string }>;
  run(i: {
    runId: string;
    mountTar: Buffer;
    /** The same mount as files (`<folder>/<path>` → text), for a runner that builds its own tar. */
    mountFiles: Readonly<Record<string, string>>;
    input: AnswerStepInput;
  }): Promise<unknown | typeof NO_SLOT | null>;
  /** Ends an opened run that no step runs for: `failed`, or `done` when there was nothing to read. */
  abandon(runId: string, end?: 'failed' | 'done'): Promise<void>;
}

/** The mount layout in the sandbox: `<folder>/<path>`, `control/` for the control repo, `apps/<app>/` for each app. */
export const MOUNT_LAYOUT = { control: 'control', appsDir: 'apps' } as const;

// ---- events (api's `LOG_EVENTS` rows; numbers and codes only) ----

export const AskEventSchemas = {
  'ask.answered': LOG_EVENTS['ask.answered'],
  'ask.refused': LOG_EVENTS['ask.refused'],
} as const;
export type AskEventName = keyof typeof AskEventSchemas;
export type AskEvent = { [K in AskEventName]: { event: K; data: z.infer<(typeof AskEventSchemas)[K]> } }[AskEventName];
