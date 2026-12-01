// No owner, no auto-merge (delivery "After we leave" 1; plan-v0.8 3.4; inv-75).
// If no person named for `.factory/**` in CODEOWNERS has merged a pull request or accepted a brief
// for 8 weeks, or the file names nobody, every merge decision is approve-merge: the auto-merge
// report gains the blocker `no-owner`, with one digest line and one notice. An owner's next merge
// lifts it. The rule only narrows: it can add a blocker and remove none.

import { matchGlob } from '@asf/api';
import type { AutoMergeReport, OpaqueId, OwnerActivityFact, OwnerStatus } from './proposed-contract.js';
import { DAY_MS } from './time.js';

/** Delivery's 8 weeks (ours there). */
export const OWNER_ACTIVE_WEEKS = 8;

export const NO_OWNER_BLOCKER = 'no-owner' as const;

/**
 * Paths the owners must cover when the caller has no listing of `.factory/` *(ours)*: the three
 * spec files, the value folder, and a file name no rule names on its own (a new file).
 */
export const FACTORY_PROBE_PATHS: readonly string[] = [
  '.factory/factory.yaml',
  '.factory/policies/local.yaml',
  '.factory/models.yaml',
  '.factory/value/criteria.md',
  '.factory/value/baseline.csv',
  '.factory/zz-new-file',
];

export interface CodeownersRule {
  pattern: string;
  owners: string[];
}

/** The owners a handle list names: `@user`, `@org/team`, or an e-mail address. */
export interface NamedOwners {
  users: string[];
  teams: string[];
  emails: string[];
}

/**
 * Parses CODEOWNERS text: one rule per line, `#` starts a comment, a pattern with no owners makes
 * its paths unowned. A line that is not a pattern and handles (bad handle, negation) is dropped:
 * it names nobody, which can only narrow.
 */
export function parseCodeowners(text: string): CodeownersRule[] {
  const rules: CodeownersRule[] = [];
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.replace(/(^|\s)#.*$/, '').trim();
    if (line === '') continue;
    const [pattern, ...owners] = line.split(/\s+/) as [string, ...string[]];
    if (pattern.startsWith('!') || pattern.includes('[')) continue; // unsupported by GitHub
    if (!owners.every(isHandle)) continue;
    rules.push({ pattern, owners });
  }
  return rules;
}

const USER_RE = /^@[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const TEAM_RE = /^@[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isHandle(h: string): boolean {
  return USER_RE.test(h) || TEAM_RE.test(h) || EMAIL_RE.test(h);
}

/** GitHub's rule: the last matching line wins. */
export function ownersOf(rules: readonly CodeownersRule[], path: string): string[] {
  let owners: string[] = [];
  for (const r of rules) if (matchGlob(r.pattern, path)) owners = r.owners;
  return owners;
}

/**
 * The handles named for `.factory/**`: those that own every path given (the intersection), so a
 * handle named only for one file under `.factory/` does not count as its owner. Paths outside
 * `.factory/` are refused.
 */
export function factoryOwners(
  rules: readonly CodeownersRule[],
  paths: readonly string[] = FACTORY_PROBE_PATHS,
): NamedOwners {
  if (paths.length === 0) throw new RangeError('at least one .factory/ path is needed');
  let common: string[] | null = null;
  for (const p of paths) {
    if (!p.startsWith('.factory/')) throw new RangeError('paths must be under .factory/');
    const owners = new Set(ownersOf(rules, p).map((h) => h.toLowerCase()));
    common = common === null ? [...owners] : common.filter((h) => owners.has(h));
  }
  const all = [...new Set(common ?? [])].sort();
  return {
    users: all.filter((h) => USER_RE.test(h)),
    teams: all.filter((h) => TEAM_RE.test(h)),
    emails: all.filter((h) => !h.startsWith('@')),
  };
}

export interface OwnerStatusInput {
  /**
   * The persons named for `.factory/**`, as opaque IDs: the caller resolves `factoryOwners`'
   * users (and team members, through the forge) and drops bots and unknown handles.
   */
  owners: readonly OpaqueId[];
  /** Merges and brief acceptances by persons (any person; only owners' count). */
  activity: readonly OwnerActivityFact[];
  now: Date;
}

/**
 * The rule. An owner act counts when it is at most 8 weeks old: at exactly 8 weeks the owner is
 * still active, a moment later not. Acts dated after `now` are ignored (a skewed clock cannot keep
 * the factory merging alone).
 */
export function ownerStatus(i: OwnerStatusInput): OwnerStatus {
  if (i.owners.length === 0) return { noOwner: true, reason: 'nobody-named', lastActivityAt: null };
  const owners = new Set(i.owners);
  const now = i.now.getTime();
  let last: number | null = null;
  for (const a of i.activity) {
    const t = a.at.getTime();
    if (!owners.has(a.person) || t > now) continue;
    if (a.kind !== 'merge' && a.kind !== 'brief-accept') continue;
    if (last === null || t > last) last = t;
  }
  const lastActivityAt = last === null ? null : new Date(last);
  if (last === null || now - last > OWNER_ACTIVE_WEEKS * 7 * DAY_MS) {
    return { noOwner: true, reason: 'inactive', lastActivityAt };
  }
  return { noOwner: false, reason: null, lastActivityAt };
}

/**
 * Applies the rule to an auto-merge report (v0.5 shape): with no owner, `would` is false and the
 * blockers gain `no-owner` once. With an owner, the report is returned unchanged: the rule never
 * removes a blocker or sets `would`.
 */
export function applyNoOwner(report: AutoMergeReport, status: OwnerStatus): AutoMergeReport {
  if (!status.noOwner) return report;
  const blockers = report.blockers.includes(NO_OWNER_BLOCKER)
    ? [...report.blockers]
    : [...report.blockers, NO_OWNER_BLOCKER];
  return { would: false, blockers };
}

/**
 * The one notice: `absent` when the rule starts to hold, `returned` when an owner's act lifts it,
 * null otherwise (the service writes `owner.absent` and posts once per change, not per tick).
 */
export function ownerNotice(previous: OwnerStatus | null, next: OwnerStatus): 'absent' | 'returned' | null {
  const was = previous?.noOwner ?? false;
  if (!was && next.noOwner) return 'absent';
  if (was && !next.noOwner) return 'returned';
  return null;
}
