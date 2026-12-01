// Release rings as pure functions (plan-v0.8 3.6; operator model "Releases: two rings"; security
// "Supply chain"). `scripts/promote.sh` (V8-12) reads the record and the ring-0 counts, calls
// `promoteToStable`, and moves the `stable` tag only on `ok: true`. Nothing here reads a clock,
// a file or the network: `now` and every count are inputs.
//
// Rules:
// - Two rings. Ring 0 is our own factory; ring 1 is the stable channel every client's own update
//   bot follows. A release enters ring 0 from `published` and ring 1 from ring 0 only: no skip.
// - Soak: 7 days on ring 0, one day for a security release. The `--security` flag is a person's
//   explicit claim and must match the record; with the flag absent a security release soaks 7 days.
// - Halt on signal: an ERROR page on ring 0 halts the release at once; a rise in the failed-run
//   rate halts it when the soak ends (ours: a rise mid-soak is reported, not yet final). A halt is
//   terminal; the fix is a new release. Missing or stale data halts nothing and promotes nothing.
// - Human gate: only a person of ours promotes; where a second person exists, the promoter is not
//   the person who cut the release.

import type { z } from 'zod';
import { PatchStaleDataSchema, type PersonId, PersonIdSchema } from './proposed-contract.js';
import {
  DAY_MS,
  failedRunsRose,
  type HaltReason,
  type ReleaseRecord,
  ReleaseRecordSchema,
  SIGNAL_FRESHNESS_MS,
  SOAK_DAYS,
  type StableChannel,
  StableChannelSchema,
} from './record.js';
import { compareVersions } from './version.js';

/** Ring-0 counts over one window, as the promotion script reads them from the run log and pages. */
export interface Ring0Signals {
  readonly from: Date;
  readonly to: Date;
  readonly errorPages: number;
  readonly failedRuns: number;
  readonly totalRuns: number;
}

/** The previous stable release's ring-0 counts. */
export interface Ring0Baseline {
  readonly version: string;
  readonly failedRuns: number;
  readonly totalRuns: number;
}

export type SignalProblem =
  | 'signals-invalid'
  | 'signals-window-mismatch'
  | 'signals-from-future'
  | 'signals-stale'
  | 'baseline-missing'
  | 'baseline-mismatch'
  | 'baseline-unexpected';

export type Ring0Verdict =
  | { readonly verdict: 'halt'; readonly reason: Exclude<HaltReason, 'manual'> }
  | { readonly verdict: 'soaking'; readonly readyAt: Date; readonly failedRunsRising: boolean }
  | { readonly verdict: 'ready' }
  | { readonly verdict: 'no-runs' }
  | { readonly verdict: 'unknown'; readonly problems: readonly SignalProblem[] }
  | { readonly verdict: 'not-on-ring0' };

const isCount = (n: number): boolean => Number.isSafeInteger(n) && n >= 0;
const validDate = (d: Date): boolean => d instanceof Date && !Number.isNaN(d.getTime());

/** The soak this release needs, given whether a person passed `--security`. */
export function soakMs(record: ReleaseRecord, securityFlag: boolean): number {
  return (securityFlag && record.kind === 'security' ? SOAK_DAYS.security : SOAK_DAYS.regular) * DAY_MS;
}

function signalProblems(
  record: ReleaseRecord,
  signals: Ring0Signals,
  baseline: Ring0Baseline | null,
  channel: StableChannel | null,
  now: Date,
): SignalProblem[] {
  const out: SignalProblem[] = [];
  const counts = [signals.errorPages, signals.failedRuns, signals.totalRuns];
  if (
    !counts.every(isCount) ||
    signals.failedRuns > signals.totalRuns ||
    !validDate(signals.from) ||
    !validDate(signals.to)
  )
    out.push('signals-invalid');
  else {
    const deployed = record.ring0 ? Date.parse(record.ring0.deployedAt) : Number.NaN;
    if (signals.from.getTime() !== deployed || signals.to < signals.from) out.push('signals-window-mismatch');
    if (signals.to.getTime() > now.getTime()) out.push('signals-from-future');
    else if (now.getTime() - signals.to.getTime() > SIGNAL_FRESHNESS_MS) out.push('signals-stale');
  }
  const current = channel ? channel.history[channel.history.length - 1] : undefined;
  if (current) {
    if (!baseline || !isCount(baseline.failedRuns) || !isCount(baseline.totalRuns) || baseline.totalRuns === 0)
      out.push('baseline-missing');
    else if (baseline.failedRuns > baseline.totalRuns) out.push('baseline-missing');
    else if (baseline.version !== current.version) out.push('baseline-mismatch');
  } else if (baseline) out.push('baseline-unexpected');
  return out;
}

/**
 * Where a ring-0 release stands now. An ERROR page in a window that starts at the deploy halts it
 * whatever else is wrong; any other doubt is `unknown`, which neither halts nor promotes.
 */
export function evaluateRing0(
  record: ReleaseRecord,
  signals: Ring0Signals,
  baseline: Ring0Baseline | null,
  channel: StableChannel | null,
  now: Date,
  securityFlag = false,
): Ring0Verdict {
  if (record.state !== 'ring0' || !record.ring0) return { verdict: 'not-on-ring0' };
  const problems = signalProblems(record, signals, baseline, channel, now);
  const attributable = !problems.includes('signals-invalid') && !problems.includes('signals-window-mismatch');
  if (attributable && signals.errorPages > 0) return { verdict: 'halt', reason: 'error-page' };
  if (problems.length > 0) return { verdict: 'unknown', problems };
  const base = baseline ? { failedRuns: baseline.failedRuns, totalRuns: baseline.totalRuns } : null;
  const rising = failedRunsRose(signals, base);
  const readyAt = new Date(Date.parse(record.ring0.deployedAt) + soakMs(record, securityFlag));
  if (now < readyAt) return { verdict: 'soaking', readyAt, failedRunsRising: rising };
  if (signals.totalRuns === 0) return { verdict: 'no-runs' };
  if (rising) return { verdict: 'halt', reason: 'failed-runs-rose' };
  return { verdict: 'ready' };
}

export type RingRefusal =
  | 'record-invalid'
  | 'channel-invalid'
  | 'clock-skew'
  | 'not-published'
  | 'not-on-ring0'
  | 'already-stable'
  | 'halted'
  | 'security-flag-mismatch'
  | 'soak-too-short'
  | 'error-page'
  | 'failed-runs-rose'
  | 'no-ring0-runs'
  | SignalProblem
  | 'promoter-not-person'
  | 'promoter-not-operator'
  | 'second-person-required'
  | 'not-newer'
  | 'digest-already-offered';

export type Promoter =
  | { readonly kind: 'person'; readonly id: PersonId }
  | { readonly kind: 'bot'; readonly id: string };

export type RingResult<T> =
  | ({ readonly ok: true } & T)
  | { readonly ok: false; readonly refused: readonly RingRefusal[]; readonly halted: ReleaseRecord | null };

const refuse = (refused: Iterable<RingRefusal>, halted: ReleaseRecord | null = null) =>
  ({ ok: false, refused: [...new Set(refused)].sort(), halted }) as const;

function parseRecord(raw: unknown): ReleaseRecord | null {
  const r = ReleaseRecordSchema.safeParse(raw);
  return r.success ? r.data : null;
}

function stateRefusal(record: ReleaseRecord, want: 'published' | 'ring0'): RingRefusal | null {
  if (record.state === want) return null;
  if (record.state === 'halted') return 'halted';
  if (record.state === 'stable') return 'already-stable';
  return want === 'published' ? 'not-published' : 'not-on-ring0';
}

/** Puts a published release on ring 0 (our own factory). The only way onto a ring. */
export function enterRing0(raw: unknown, at: Date, now: Date): RingResult<{ readonly record: ReleaseRecord }> {
  const record = parseRecord(raw);
  if (!record) return refuse(['record-invalid']);
  const s = stateRefusal(record, 'published');
  if (s) return refuse([s]);
  if (!validDate(at) || at > now || at.getTime() < Date.parse(record.publishedAt)) return refuse(['clock-skew']);
  const next = ReleaseRecordSchema.parse({ ...record, state: 'ring0', ring0: { deployedAt: at.toISOString() } });
  return { ok: true, record: next };
}

/** A person of ours stops a release that is not yet offered. Terminal. */
export function haltRelease(
  raw: unknown,
  by: Promoter,
  operators: readonly PersonId[],
  now: Date,
): RingResult<{ readonly record: ReleaseRecord }> {
  const record = parseRecord(raw);
  if (!record) return refuse(['record-invalid']);
  if (by.kind !== 'person') return refuse(['promoter-not-person']);
  if (!operators.includes(by.id)) return refuse(['promoter-not-operator']);
  if (record.state === 'halted') return refuse(['halted']);
  if (record.state === 'stable') return refuse(['already-stable']);
  const floor = record.ring0 ? Date.parse(record.ring0.deployedAt) : Date.parse(record.publishedAt);
  if (now.getTime() < floor) return refuse(['clock-skew']);
  return { ok: true, record: haltedRecord(record, 'manual', now, null) };
}

function haltedRecord(record: ReleaseRecord, reason: HaltReason, now: Date, signals: Ring0Signals | null) {
  const soak =
    signals && record.ring0 && signals.from.getTime() === Date.parse(record.ring0.deployedAt)
      ? {
          from: signals.from.toISOString(),
          to: signals.to.toISOString(),
          errorPages: signals.errorPages,
          failedRuns: signals.failedRuns,
          totalRuns: signals.totalRuns,
          baseline: null,
        }
      : record.soak;
  return ReleaseRecordSchema.parse({
    ...record,
    state: 'halted',
    soak,
    halt: { at: now.toISOString(), reason },
  });
}

export interface PromoteInput {
  /** The release record as stored (parsed here). */
  readonly record: unknown;
  /** The stable channel as stored, or null before the first promotion. */
  readonly channel: unknown | null;
  readonly signals: Ring0Signals;
  /** The current stable release's ring-0 counts; null only before the first promotion. */
  readonly baseline: Ring0Baseline | null;
  readonly promoter: Promoter;
  /** Our people who may promote (opaque IDs). */
  readonly operators: readonly PersonId[];
  /** `--security`: a person's explicit claim that this is a security release. */
  readonly security: boolean;
  readonly now: Date;
}

/**
 * Promotes a ring-0 release to the stable channel (ring 1), or refuses with every reason. On a
 * halt signal it returns the halted record for the caller to store; the channel never moves then.
 */
export function promoteToStable(
  input: PromoteInput,
): RingResult<{ readonly record: ReleaseRecord; readonly channel: StableChannel }> {
  const { now } = input;
  const record = parseRecord(input.record);
  if (!record) return refuse(['record-invalid']);
  let channel: StableChannel | null = null;
  if (input.channel !== null) {
    const c = StableChannelSchema.safeParse(input.channel);
    if (!c.success) return refuse(['channel-invalid']);
    channel = c.data;
  }
  const s = stateRefusal(record, 'ring0');
  if (s) return refuse([s]);
  if (!validDate(now)) return refuse(['clock-skew']);

  const refused: RingRefusal[] = [];
  const ring0At = Date.parse((record.ring0 as { deployedAt: string }).deployedAt);
  if (ring0At > now.getTime() || Date.parse(record.publishedAt) > now.getTime()) refused.push('clock-skew');
  if (input.security && record.kind !== 'security') refused.push('security-flag-mismatch');
  if (now.getTime() - ring0At < soakMs(record, input.security)) refused.push('soak-too-short');

  const verdict = evaluateRing0(record, input.signals, input.baseline, channel, now, input.security);
  let halted: ReleaseRecord | null = null;
  switch (verdict.verdict) {
    case 'halt':
      refused.push(verdict.reason);
      halted = haltedRecord(record, verdict.reason, now, input.signals);
      break;
    case 'unknown':
      refused.push(...verdict.problems);
      break;
    case 'no-runs':
      refused.push('no-ring0-runs');
      break;
    case 'soaking':
      if (verdict.failedRunsRising) refused.push('failed-runs-rose');
      break;
    default:
      break;
  }

  const p = input.promoter;
  if (p.kind !== 'person' || !PersonIdSchema.safeParse(p.id).success) refused.push('promoter-not-person');
  else if (!input.operators.includes(p.id)) refused.push('promoter-not-operator');
  else if (new Set(input.operators).size >= 2 && p.id === record.cutBy) refused.push('second-person-required');

  const current = channel?.history[channel.history.length - 1];
  if (current) {
    if (compareVersions(record.version, current.version) <= 0) refused.push('not-newer');
    if (channel?.history.some((e) => e.digest === record.image.digest)) refused.push('digest-already-offered');
    if (now.getTime() < Date.parse(current.movedAt)) refused.push('clock-skew');
  }

  if (refused.length > 0) return refuse(refused, halted);

  const baseline = input.baseline
    ? { version: input.baseline.version, failedRuns: input.baseline.failedRuns, totalRuns: input.baseline.totalRuns }
    : null;
  const promoterId = (p as { id: PersonId }).id;
  const nextRecord = ReleaseRecordSchema.parse({
    ...record,
    state: 'stable',
    soak: {
      from: input.signals.from.toISOString(),
      to: input.signals.to.toISOString(),
      errorPages: input.signals.errorPages,
      failedRuns: input.signals.failedRuns,
      totalRuns: input.signals.totalRuns,
      baseline,
    },
    promotion: { at: now.toISOString(), by: promoterId, secondPerson: promoterId !== record.cutBy },
  });
  const entry = { version: record.version, digest: record.image.digest, movedAt: now.toISOString() };
  const nextChannel = StableChannelSchema.parse({ schema: 1, history: [...(channel?.history ?? []), entry] });
  return { ok: true, record: nextRecord, channel: nextChannel };
}

/** Security: host or image updates older than 14 days page `patch.stale`. */
export const PATCH_STALE_DAYS = 14;

export type PatchStatus =
  | { readonly status: 'current' }
  /** Behind the channel: `ageDays` counts from the offer of the oldest release not applied (OP-2). */
  | {
      readonly status: 'behind';
      readonly supported: boolean;
      readonly ageDays: number;
      readonly event: z.infer<typeof PatchStaleDataSchema> | null;
    }
  /** The running digest was never offered on the channel: fail closed, page now. */
  | { readonly status: 'unknown-release'; readonly event: z.infer<typeof PatchStaleDataSchema> };

/**
 * Whether a client's running image (or pack) is behind the stable channel. We support the current
 * and the previous release (operator model); `patch.stale` is due once the oldest unapplied offer
 * is 14 days old.
 */
export function patchStatus(
  component: 'image' | 'pack',
  runningDigest: string,
  rawChannel: unknown,
  now: Date,
): PatchStatus {
  const channel = StableChannelSchema.parse(rawChannel);
  const h = channel.history;
  const idx = h.findIndex((e) => e.digest === runningDigest);
  const current = h[h.length - 1] as (typeof h)[number];
  if (idx === -1) {
    const ageDays = Math.max(0, Math.floor((now.getTime() - Date.parse(current.movedAt)) / DAY_MS));
    return { status: 'unknown-release', event: PatchStaleDataSchema.parse({ component, ageDays }) };
  }
  if (idx === h.length - 1) return { status: 'current' };
  const firstUnapplied = h[idx + 1] as (typeof h)[number];
  const ageDays = Math.max(0, Math.floor((now.getTime() - Date.parse(firstUnapplied.movedAt)) / DAY_MS));
  const event = ageDays >= PATCH_STALE_DAYS ? PatchStaleDataSchema.parse({ component, ageDays }) : null;
  return { status: 'behind', supported: idx === h.length - 2, ageDays, event };
}

/** The ring-0 lines `promote.sh` writes into the release notes: fixed text, numbers and codes only. */
export function ring0Notes(raw: unknown): string[] {
  const r = ReleaseRecordSchema.parse(raw);
  if (r.state !== 'stable' || !r.soak || !r.promotion || !r.ring0) throw new Error('ring0Notes: not a stable release');
  const days = (Date.parse(r.promotion.at) - Date.parse(r.ring0.deployedAt)) / DAY_MS;
  const base = r.soak.baseline
    ? `${r.soak.baseline.failedRuns} of ${r.soak.baseline.totalRuns} on ${r.soak.baseline.version}`
    : 'none (first promotion)';
  return [
    `Release ${r.version} (${r.kind}), image ${r.image.digest}`,
    `Ring 0: ${days.toFixed(1)} days, from ${r.ring0.deployedAt} to ${r.promotion.at}`,
    `ERROR pages on ring 0: ${r.soak.errorPages}`,
    `Failed runs on ring 0: ${r.soak.failedRuns} of ${r.soak.totalRuns}; previous release: ${base}`,
    `Promoted by a second person: ${r.promotion.secondPerson ? 'yes' : 'no (one operator)'}`,
  ];
}
