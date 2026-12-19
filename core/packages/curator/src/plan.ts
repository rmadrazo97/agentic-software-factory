// The curator's plan for one repo and one scheduled run: findings, then at most one bounded,
// one-file proposal as data. Nothing here writes: the proposal goes down the factory's normal
// run and pull-request path, under full human review (context paths never auto-merge). The proposal
// never certifies itself (`review: 'human'`, `autoMerge: false`): only the factory's own Policy
// (`context.autoMerge`) lets the service merge the curator's pull request, under its guards.
import { createHash } from 'node:crypto';
import {
  type ContextCounts,
  type ContextCountsByPath,
  CURATOR_AGENT,
  CURATOR_MAX_CHANGED_LINES,
  maskLine,
  type ProposalKind,
} from '@asf/api';
import { countsAreEmpty } from './counts.js';
import { bodyLineNumbers, type ParsedDoc, parseDoc } from './doc.js';
import { changedLineCount, type FileChange, type LineEdit } from './edits.js';
import { type Finding, type RepoSnapshot, scan } from './scan.js';
import type { CuratorSwitch } from './switch.js';
import { isFixedContextFile } from './targets.js';

/** What a proposal does (api `PROPOSAL_KINDS`). */
export type { ProposalKind };

/** A proposal as data for the run/PR path. It never certifies itself: a person merges it. */
export interface CuratorProposal {
  readonly id: string;
  readonly repo: string;
  /** The protected-branch commit the proposal was planned against; publish refuses a moved file. */
  readonly baseCommit: string;
  /** The one file the proposal changes. */
  readonly path: string;
  /** What the change does (for `needs-text`, what the skill is asked to write). */
  readonly kinds: readonly ProposalKind[];
  /** Lines the skill may add or replace on top, from the service's findings: none for a removal. */
  readonly invites: readonly ('refresh' | 'rule')[];
  /** `needs-text`: the skill must write the lines (a refresh or a rule); nothing to publish yet. */
  readonly status: 'ready' | 'needs-text';
  readonly change: FileChange;
  readonly changedLines: number;
  /** The service's findings for this path: the proposal's only grounds. */
  readonly evidence: readonly Finding[];
  readonly counts: ContextCounts | null;
  readonly title: string;
  /** The skill's one-line summary, masked; null for a service-planned proposal. */
  readonly summary: string | null;
  readonly origin: 'service' | 'skill';
  /** Always a person: the curator cannot certify its own edit. */
  readonly review: 'human';
  readonly autoMerge: false;
  readonly lane: string;
  readonly agent: typeof CURATOR_AGENT;
}

export interface PlanInput {
  readonly switch: CuratorSwitch;
  readonly snapshot: RepoSnapshot;
  /** Per-path counts from `aggregateCounts` (private items already left out). */
  readonly counts: ContextCountsByPath;
  /** Open pull requests from this repo's curator lane (the forge's count, not the run's claim). */
  readonly openCuratorPRs: number;
  /** `Policy.dataBoundaries.deny`. */
  readonly deny: readonly string[];
  /** ISO 8601 instant of the scheduled tick: the clock `stale_after` is read against. */
  readonly now: string;
  /**
   * Proposal IDs a person already saw and closed (their curator branch is still there, unmerged).
   * Never selected again: the curator backs off until the file changes, which makes a new ID
   * (correctness review w23 finding 2).
   */
  readonly declined?: readonly string[];
  /**
   * The paths this run may propose (MAP: its own app's context-review scope; correctness review
   * w23 finding 3). Absent: every path the guard admits.
   */
  readonly writable?: (path: string) => boolean;
}

export type PlanDecision =
  | { decision: 'off'; reason: 'curator-off' }
  | { decision: 'idle'; reason: 'empty-counts' | 'no-findings' | 'nothing-in-bounds' | 'declined' }
  | { decision: 'blocked'; reason: 'open-pr-limit' }
  | { decision: 'propose' };

export type CuratorPlan = PlanDecision & {
  readonly repo: string;
  readonly commit: string;
  readonly now: string;
  readonly lane: string | null;
  readonly findings: readonly Finding[];
  /** Every file's candidate proposal, best first; one file each. */
  readonly proposals: readonly CuratorProposal[];
  /** The one proposal this run carries (CUR-2), or null. */
  readonly selected: CuratorProposal | null;
};

/**
 * The proposal's ID, keyed by content (fix round, correctness review w23 finding 2): the repo,
 * the path, the kinds, the file's text it was planned on and the change, never the commit. So
 * the same proposal on an unchanged file has the same ID (and branch) after the branch moves on,
 * and a proposal a person closed is known again; a change to the file makes a new one.
 */
export function proposalId(
  repo: string,
  path: string,
  kinds: readonly string[],
  content: string,
  change: FileChange,
): string {
  const text = createHash('sha256').update(content).digest('hex');
  const h = createHash('sha256')
    .update(JSON.stringify([repo, path, kinds, text, change]))
    .digest('hex');
  return `cur-${h.slice(0, 16)}`;
}

/**
 * Bounds every proposal meets (CUR-2 and "never a rewrite"): at most 20 changed lines; removals
 * and replacements touch at most half the body (one line in a one-line body); the body never ends
 * empty (that is a file removal, proposed as such).
 */
export function withinBounds(doc: ParsedDoc, change: FileChange): 'over-line-cap' | 'rewrite' | null {
  if (change.type === 'delete') {
    return doc.lines.length > CURATOR_MAX_CHANGED_LINES ? 'over-line-cap' : null;
  }
  if (changedLineCount(change, doc.lines.length) > CURATOR_MAX_CHANGED_LINES) return 'over-line-cap';
  const body = bodyLineNumbers(doc);
  const touched = change.edits.filter((e) => e.op !== 'insert').length;
  if (touched > Math.max(1, Math.floor(body.length / 2))) return 'rewrite';
  const bodySet = new Set(body);
  let after = body.length;
  for (const e of change.edits) {
    if (e.op === 'insert') {
      after += e.text.filter((t) => t.trim() !== '').length;
    } else {
      const wasBody = bodySet.has(e.line);
      const isBody = e.op === 'replace' && e.text.trim() !== '';
      after += (isBody ? 1 : 0) - (wasBody ? 1 : 0);
    }
  }
  if (after < 1) return 'rewrite';
  return null;
}

function titleFor(kinds: readonly ProposalKind[], path: string, lines: number): string {
  const words: Record<ProposalKind, string> = {
    'remove-file': 'remove',
    prune: 'prune',
    'resolve-conflict': 'resolve conflict in',
    refresh: 'refresh',
    rule: 'add a rule to',
  };
  const verb = kinds.map((k) => words[k]).join(', ');
  const suffix = lines > 0 && !kinds.includes('remove-file') ? ` (${lines} lines)` : '';
  return maskLine(`context-review: ${verb} ${path}${suffix}`, 120);
}

function planFile(path: string, evidence: Finding[], input: PlanInput, lane: string): CuratorProposal | null {
  const file = input.snapshot.files.find((f) => f.path === path);
  if (!file) return null;
  const doc = parseDoc(file.content);
  const base = {
    repo: input.snapshot.repo,
    baseCommit: input.snapshot.commit,
    path,
    evidence,
    counts: input.counts[path] ?? null,
    summary: null,
    origin: 'service' as const,
    review: 'human' as const,
    autoMerge: false as const,
    lane,
    agent: CURATOR_AGENT,
  };
  const invites: ('refresh' | 'rule')[] = [];
  if (evidence.some((f) => f.code === 'overdue')) invites.push('refresh');
  if (evidence.some((f) => f.code === 'needs-rule')) invites.push('rule');
  const make = (kinds: ProposalKind[], change: FileChange, status: 'ready' | 'needs-text'): CuratorProposal => {
    const changedLines = changedLineCount(change, doc.lines.length);
    return {
      ...base,
      id: proposalId(base.repo, path, kinds, file.content, change),
      kinds,
      invites: kinds.includes('remove-file') ? [] : invites,
      status,
      change,
      changedLines,
      title: titleFor(kinds, path, changedLines),
    };
  };

  const orphanFile = evidence.find((f) => f.code === 'orphan-file');
  if (orphanFile && !isFixedContextFile(path, input.snapshot.appRoots)) {
    const del: FileChange = { type: 'delete' };
    if (withinBounds(doc, del) === null) return make(['remove-file'], del, 'ready');
  }

  // Deterministic removals: orphan lines, then conflict losers, in line order, as far as the bounds allow.
  const removable = new Map<number, ProposalKind>();
  for (const f of evidence) {
    if (f.code === 'orphan-line') for (const n of f.lines) removable.set(n, 'prune');
    if (f.code === 'conflict-loser')
      for (const n of f.lines) if (!removable.has(n)) removable.set(n, 'resolve-conflict');
  }
  const edits: LineEdit[] = [];
  const kinds = new Set<ProposalKind>();
  for (const n of [...removable.keys()].sort((a, b) => a - b)) {
    const next: LineEdit[] = [...edits, { op: 'remove', line: n, expect: doc.lines[n - 1] as string }];
    if (withinBounds(doc, { type: 'edit', edits: next }) !== null) break;
    edits.push(next[next.length - 1] as LineEdit);
    kinds.add(removable.get(n) as ProposalKind);
  }
  if (edits.length > 0) {
    const order: ProposalKind[] = ['prune', 'resolve-conflict'];
    return make(
      order.filter((k) => kinds.has(k)),
      { type: 'edit', edits },
      'ready',
    );
  }
  // Nothing deterministic: a skeleton for the skill, which writes the refresh or the rule.
  if (invites.length === 0) return null;
  return make([...invites], { type: 'edit', edits: [] }, 'needs-text');
}

function rank(p: CuratorProposal): number {
  if (p.kinds.includes('remove-file')) return 0;
  if (p.status === 'ready') return 1;
  if (p.kinds.includes('refresh')) return 2;
  return 3;
}

/**
 * Plans one scheduled run for one repo. Off unless the switch is on; nothing when counts are
 * empty (CUR-2); no selection while the repo's curator pull request is open (CUR-2).
 */
export function planCuration(input: PlanInput): CuratorPlan {
  const head = { repo: input.snapshot.repo, commit: input.snapshot.commit, now: input.now };
  if (!input.switch.on) {
    return { ...head, decision: 'off', reason: 'curator-off', lane: null, findings: [], proposals: [], selected: null };
  }
  const lane = input.switch.lane;
  const now = Date.parse(input.now);
  if (!Number.isFinite(now)) throw new Error('planCuration: `now` must be an ISO 8601 instant');
  const findings = scan(input.snapshot, input.counts, input.deny, now);
  if (countsAreEmpty(input.counts)) {
    return { ...head, decision: 'idle', reason: 'empty-counts', lane, findings, proposals: [], selected: null };
  }
  const byPath = new Map<string, Finding[]>();
  for (const f of findings) {
    if (f.code === 'conflict-undecided') continue; // raised for a person, never fixed
    const list = byPath.get(f.path) ?? [];
    list.push(f);
    byPath.set(f.path, list);
  }
  const proposals: CuratorProposal[] = [];
  for (const path of [...byPath.keys()].sort()) {
    if (input.writable && !input.writable(path)) continue; // another app's file (MAP): not this run's
    const p = planFile(path, byPath.get(path) as Finding[], input, lane);
    if (p) proposals.push(p);
  }
  proposals.sort((a, b) => rank(a) - rank(b) || b.changedLines - a.changedLines || (a.path < b.path ? -1 : 1));
  if (findings.length === 0) {
    return { ...head, decision: 'idle', reason: 'no-findings', lane, findings, proposals, selected: null };
  }
  if (proposals.length === 0) {
    return { ...head, decision: 'idle', reason: 'nothing-in-bounds', lane, findings, proposals, selected: null };
  }
  const budget = input.switch.maxOpenPRs;
  if (input.openCuratorPRs >= budget) {
    return { ...head, decision: 'blocked', reason: 'open-pr-limit', lane, findings, proposals, selected: null };
  }
  const declined = new Set(input.declined ?? []);
  const selected = proposals.find((p) => !declined.has(p.id));
  if (selected === undefined) {
    return { ...head, decision: 'idle', reason: 'declined', lane, findings, proposals, selected: null };
  }
  return { ...head, decision: 'propose', lane, findings, proposals, selected };
}
