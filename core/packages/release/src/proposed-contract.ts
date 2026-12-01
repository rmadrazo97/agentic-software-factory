// Proposed contract deltas for v0.8 wave A (V8-0), defined here because the api and seams in this
// tree are older than v0.8. Each item names where plan-v0.8 §5 puts it. The exact diff is in
// core/.build/requests/ahead-v08-release.md; once V8-0 lands, this file is replaced by imports.

import { z } from 'zod';

// ---- packages/api/src/states.ts ----

/** plan-v0.8 §5 `states.ts`: the three polled event kinds `sre` starts on (call 3, decision 50). */
export const EVENT_KINDS = ['ci-failure', 'dependency-update', 'security-update'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/** plan-v0.8 §5 `states.ts`: a person's level, from host teams (3.5). `null` means non-member. */
export const LEVELS = ['ship', 'build', 'propose'] as const;
export type Level = (typeof LEVELS)[number];

/** plan-v0.8 §5 `states.ts`: `RUN_TRIGGERS` gains the three event kinds and `replay`. */
export const RUN_TRIGGERS_V08_ADDED = [...EVENT_KINDS, 'replay'] as const;

// ---- packages/api/src/ids.ts ----

/** plan-v0.8 3.2: `<keyPrefix>-<n>`; `ASF-n` still parses. Never `#n`. */
export const TrackerKeySchema = z.string().regex(/^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$/);
export type TrackerKey = z.infer<typeof TrackerKeySchema>;

/** plan-v0.8 3.5: every stored actor is an opaque ID (`person_ids.opaque_id`, a UUID). */
export const PersonIdSchema = z.uuid();
export type PersonId = z.infer<typeof PersonIdSchema>;

// ---- packages/seams/src/types.ts: Forge gains events(repo, since) and advisories(repo) ----
// These are the raw shapes those methods return. Every string field except `headSha` and the
// IDs is forge-controlled free text: an evaluator may compare it, never copy it into an item.

/** A completed check run, as `Forge.events(repo, since)` reports it. */
export interface ForgeCheckEvent {
  readonly type: 'check';
  readonly repo: { readonly owner: string; readonly name: string };
  /** The branch the check ran on (free text). */
  readonly branch: string;
  readonly headSha: string;
  readonly checkRunId: number;
  /** The check's display name (free text). Never copied. */
  readonly name: string;
  /** GitHub's conclusion string (free text until validated). */
  readonly conclusion: string;
  readonly completedAt: Date;
}

/** A pull request opened or updated, as `Forge.events(repo, since)` reports it. */
export interface ForgePullEvent {
  readonly type: 'pull';
  readonly repo: { readonly owner: string; readonly name: string };
  readonly number: number;
  /** The author's numeric forge ID; null when the forge could not say. */
  readonly authorId: number | null;
  readonly headSha: string;
  /** Base branch (free text). */
  readonly baseBranch: string;
  /** Head branch, title and body (free text). Never copied. */
  readonly headBranch: string;
  readonly title: string;
  readonly body: string;
  readonly changedPaths: readonly string[];
  /** True when the forge returned only part of the file list. */
  readonly changedPathsTruncated: boolean;
  readonly state: 'open' | 'closed' | 'merged';
}

/** An open security alert, as `Forge.advisories(repo)` reports it. */
export interface ForgeAdvisory {
  readonly repo: { readonly owner: string; readonly name: string };
  readonly alertNumber: number;
  readonly ghsaId: string;
  readonly cveId: string | null;
  /** Free text until validated against `ADVISORY_SEVERITIES`. */
  readonly severity: string;
  /** Free text until validated against `ADVISORY_ECOSYSTEMS`. */
  readonly ecosystem: string;
  /** Package name, summary and description (free text). Never copied. */
  readonly packageName: string;
  readonly summary: string;
  readonly description: string;
  readonly state: 'open' | 'dismissed' | 'fixed' | 'auto_dismissed';
}

// ---- packages/api/src/events.ts ----

/** plan-v0.8 §5 `events.ts`: `patch.stale` (telemetry: `component`, `age_days`). */
export const PatchStaleDataSchema = z
  .object({ component: z.enum(['image', 'pack']), ageDays: z.number().int().nonnegative() })
  .strict();
