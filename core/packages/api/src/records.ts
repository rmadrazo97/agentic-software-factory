// Stored records as the service sees them (plan §8). camelCase of the §8 columns; the store
// maps rows to these. Text columns hold masked text only; `run_text` bodies are fetched
// separately so a record never carries free text by accident.

import type { HarnessErrorCode } from './events.js';
import type { Repo } from './ids.js';
import type {
  BriefStatus,
  ItemState,
  Lane,
  ModelRouteName,
  Route,
  RunReason,
  RunState,
  RunTextKind,
  RunTrigger,
  SpendNote,
  StepState,
  Tier,
  WaitKind,
} from './states.js';
import type { DraftBrief, StepKind } from './steps.js';

export interface WorkItem {
  id: string;
  key: string;
  app: string;
  requesterId: number;
  requesterLogin: string;
  state: ItemState;
  route: Route | null;
  /** `run_text` row holding the masked request text; null once that text has expired. */
  requestTextId: string | null;
  /**
   * Why the item ended: set by every move into `failed` or `cancelled`, null otherwise. A failed
   * triage has no run, so this is where its reason lives (`status`, `needs-you`).
   */
  reason: RunReason | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Brief {
  id: string;
  workItemId: string;
  version: number;
  status: BriefStatus;
  /** The masked draft as triage produced it (validated against `DraftBriefSchema`). */
  body: DraftBrief;
  /** SHA-256 of the canonical JSON of `body` (`briefSha256`); `accept` must name it. */
  sha256: string;
  acceptedBy: number | null;
  acceptedAt: Date | null;
  expiresAt: Date;
}

export interface Run {
  id: string;
  workItemId: string;
  /** The accepted brief snapshot this run reads. Never changes (invariant 13). */
  briefId: string;
  app: string;
  lane: Lane;
  /** `core:implementer` in v0.1. */
  agent: string;
  trigger: RunTrigger;
  state: RunState;
  waitKind: WaitKind | null;
  reason: RunReason | null;
  route: ModelRouteName;
  /** `seat, uncounted` on route seat. */
  spendNote: SpendNote;
  /** `poc-vm` in v0.1 (decision 55). */
  isolationDelivered: string;
  /** `open` in v0.1 (decision 55). */
  egressDelivered: string;
  harnessType: string;
  harnessVersion: string;
  modelTier: string;
  modelId: string;
  factoryCommit: string;
  appCommit: string;
  branch: string;
  headSha: string | null;
  prNumber: number | null;
  tier: Tier | null;
  fixSteps: number;
  turns: number;
  wallMs: number;
  claimedBy: string | null;
  claimedAt: Date | null;
  /** The claim lease while `queued`; the review deadline while `waiting` on review (`RunMove.expiresAt`). */
  expiresAt: Date | null;
  createdAt: Date;
}

export interface RunStep {
  id: string;
  /** Null for triage (decision 23: triage has no run row). */
  runId: string | null;
  workItemId: string;
  seq: number;
  kind: StepKind;
  state: StepState;
  exitCode: number | null;
  turns: number | null;
  reportedCostUsd: number | null;
  commitSha: string | null;
  /** SHA-256 hex of the step's MCP run token; null for triage. */
  mcpTokenHash: string | null;
  startedAt: Date;
  endedAt: Date | null;
}

export interface RunText {
  id: string;
  kind: RunTextKind;
  /** Masked text. */
  body: string;
  expiresAt: Date;
}

export interface FactoryState {
  controlRepo: Repo | null;
  appliedCommit: string | null;
  lastFailedCommit: string | null;
  paused: boolean;
  /** A code: `owner`, `kill-all`, or a start-up reason. Never free text. */
  pauseReason: string | null;
  /** Tier → model ID. Write-once per tier (§9). */
  modelMap: Record<string, string>;
}

export interface AppCheck {
  app: string;
  checkName: string;
  /** Tree SHA of `.github` at the protected head the check ran against. */
  treeSha: string;
  result: 'pass' | 'fail';
  /** `file:line rule fix` items for a failure. */
  details: { file: string; line: number | null; rule: string; fix: string }[];
  at: Date;
}

/** Fields of a run fixed when it is created (accept or retry). */
export interface NewRun {
  workItemId: string;
  briefId: string;
  app: string;
  lane: Lane;
  agent: string;
  trigger: RunTrigger;
  route: ModelRouteName;
  spendNote: SpendNote;
  isolationDelivered: string;
  egressDelivered: string;
  harnessType: string;
  harnessVersion: string;
  modelTier: string;
  modelId: string;
  factoryCommit: string;
  appCommit: string;
  branch: string;
}

/** Step-end facts written by `finishStep`; mirrors the `step.ended` event. */
export interface StepEnd {
  state: Exclude<StepState, 'running'>;
  exitCode: number | null;
  timedOut: boolean;
  turns: number | null;
  reportedCostUsd: number | null;
  permissionDenials: number;
  errorCode: HarnessErrorCode | null;
  wallMs: number;
}
