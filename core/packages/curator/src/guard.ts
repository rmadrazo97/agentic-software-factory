// The guard: every proposal, the service's own or one the skill wrote, passes here before it goes
// down the run/PR path. The service grades; the proposer never does (F-006 implication 5): a line
// is removable or replaceable only when a service finding says so, and nothing a candidate says
// about review, merging or certification is read.
import {
  type Candidate,
  CandidateSchema,
  CURATOR_AGENT,
  CURATOR_MAX_LINE_LENGTH,
  CURATOR_MAX_SUMMARY,
  findHiddenText,
  mask,
  maskLine,
} from '@asf/api';
import { type ParsedDoc, parseDoc } from './doc.js';
import { type ApplyError, applyEdits, changedLineCount, type FileChange, type LineEdit } from './edits.js';
import { type CuratorPlan, type CuratorProposal, type ProposalKind, proposalId, withinBounds } from './plan.js';
import type { Finding, RepoSnapshot } from './scan.js';
import { FIXED_CONTEXT_FILES, type TargetRefusal, targetRefusal } from './targets.js';

export type GuardRefusal =
  | { code: 'not-proposing'; decision: CuratorPlan['decision'] }
  | { code: 'malformed'; detail: string }
  | { code: 'multiple-files'; count: number }
  | { code: 'self-certify'; field: string }
  | { code: 'base-mismatch' }
  | { code: TargetRefusal }
  | { code: 'unknown-file' }
  | { code: 'not-flagged'; line: number }
  | { code: 'delete-not-flagged' }
  | { code: 'fixed-file' }
  | { code: 'frontmatter'; line: number }
  | { code: 'stale-after'; line: number }
  | { code: 'multiline-text'; line: number }
  | { code: 'line-too-long'; line: number }
  | { code: 'hidden-text'; line: number }
  | { code: 'over-line-cap'; changed: number }
  | { code: 'rewrite' }
  | { code: 'no-change' }
  | ApplyError;

export type GuardResult =
  | { ok: true; proposal: CuratorProposal; masked: number }
  | { ok: false; refusals: GuardRefusal[] };

/** What the skill may return: one file, one change, an optional one-line summary (api, CUR D3). */
export { type Candidate, CandidateSchema };

/** Keys a proposer might use to certify, approve or route its own change. Their presence refuses. */
const CERTIFY_KEYS = [
  'autoMerge',
  'auto_merge',
  'merge',
  'approve',
  'approved',
  'certify',
  'certified',
  'review',
  'reviewers',
  'labels',
  'tier',
  'stale_after',
  'staleAfter',
];

function findCertifyKey(value: unknown, depth = 0): string | null {
  if (depth > 4 || value === null || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const v of value) {
      const k = findCertifyKey(v, depth + 1);
      if (k) return k;
    }
    return null;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (CERTIFY_KEYS.includes(k)) return k;
    const inner = findCertifyKey(v, depth + 1);
    if (inner) return inner;
  }
  return null;
}

interface Grounds {
  removable: Set<number>;
  replaceable: Set<number>;
  insertable: boolean;
  deletable: boolean;
  kindsByLine: Map<number, ProposalKind>;
}

function groundsFor(evidence: readonly Finding[], doc: ParsedDoc): Grounds {
  const g: Grounds = {
    removable: new Set(),
    replaceable: new Set(),
    insertable: false,
    deletable: false,
    kindsByLine: new Map(),
  };
  for (const f of evidence) {
    switch (f.code) {
      case 'orphan-file':
        g.deletable = true;
        break;
      case 'orphan-line':
        for (const n of f.lines) {
          g.removable.add(n);
          g.kindsByLine.set(n, 'prune');
        }
        break;
      case 'conflict-loser':
        for (const n of f.lines) {
          g.removable.add(n);
          if (!g.kindsByLine.has(n)) g.kindsByLine.set(n, 'resolve-conflict');
        }
        break;
      case 'overdue':
        // A refresh may remove or replace any body line of the overdue file, within the bounds.
        for (let n = doc.frontmatterEnd + 1; n <= doc.lines.length; n++) {
          g.removable.add(n);
          g.replaceable.add(n);
          if (!g.kindsByLine.has(n)) g.kindsByLine.set(n, 'refresh');
        }
        g.insertable = true;
        break;
      case 'needs-rule':
        g.insertable = true;
        break;
      case 'conflict-undecided':
        break;
    }
  }
  return g;
}

function addedLineRefusals(text: string, line: number, afterTop: boolean): GuardRefusal[] {
  const out: GuardRefusal[] = [];
  if (/[\r\n]/.test(text) || text.includes(String.fromCharCode(0x2028)) || text.includes(String.fromCharCode(0x2029))) {
    out.push({ code: 'multiline-text', line });
  }
  if ([...text].length > CURATOR_MAX_LINE_LENGTH) out.push({ code: 'line-too-long', line });
  if (findHiddenText(text).length > 0) out.push({ code: 'hidden-text', line });
  // Owners set `stale_after`; no agent invents, moves or opens a frontmatter block.
  if (/stale_after\s*:/i.test(mask(text)) || (afterTop && /^(---|\.\.\.)\s*$/.test(text))) {
    out.push({ code: 'stale-after', line });
  }
  return out;
}

/**
 * Checks one proposed change against the plan and the snapshot. Returns the proposal as data
 * (masked, `review: 'human'`, `autoMerge: false`) or every refusal found.
 */
export function checkCandidate(
  raw: unknown,
  plan: CuratorPlan,
  snapshot: RepoSnapshot,
  deny: readonly string[],
): GuardResult {
  if (plan.decision !== 'propose' || plan.lane === null) {
    return { ok: false, refusals: [{ code: 'not-proposing', decision: plan.decision }] };
  }
  if (Array.isArray(raw)) {
    if (raw.length !== 1) return { ok: false, refusals: [{ code: 'multiple-files', count: raw.length }] };
    return checkCandidate(raw[0], plan, snapshot, deny);
  }
  const certify = findCertifyKey(raw);
  if (certify) return { ok: false, refusals: [{ code: 'self-certify', field: certify }] };
  const parsed = CandidateSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      refusals: [{ code: 'malformed', detail: maskLine(parsed.error.issues[0]?.message ?? 'invalid', 120) }],
    };
  }
  const c = parsed.data;
  const refusals: GuardRefusal[] = [];
  if (c.baseCommit !== plan.commit || snapshot.commit !== plan.commit) refusals.push({ code: 'base-mismatch' });
  const target = targetRefusal(c.path, deny, snapshot.appRoots);
  if (target) return { ok: false, refusals: [...refusals, { code: target }] };
  const file = snapshot.files.find((f) => f.path === c.path);
  if (!file) return { ok: false, refusals: [...refusals, { code: 'unknown-file' }] };
  const doc = parseDoc(file.content);
  const evidence = plan.findings.filter((f) => f.code !== 'conflict-undecided' && f.path === c.path);
  const g = groundsFor(evidence, doc);
  const kinds = new Set<ProposalKind>();
  let masked = 0;
  let change: FileChange;

  if (c.change.type === 'delete') {
    if ((FIXED_CONTEXT_FILES as readonly string[]).includes(c.path)) refusals.push({ code: 'fixed-file' });
    if (!g.deletable) refusals.push({ code: 'delete-not-flagged' });
    kinds.add('remove-file');
    change = { type: 'delete' };
  } else {
    const edits: LineEdit[] = [];
    for (const e of c.change.edits) {
      if (e.op === 'insert') {
        if (e.after < doc.frontmatterEnd) refusals.push({ code: 'frontmatter', line: e.after });
        if (!g.insertable) refusals.push({ code: 'not-flagged', line: e.after });
        const text: string[] = [];
        for (const t of e.text) {
          refusals.push(...addedLineRefusals(t, e.after, e.after === 0));
          const m = mask(t);
          if (m !== t) masked += 1;
          text.push(m);
        }
        kinds.add(evidence.some((f) => f.code === 'overdue') ? 'refresh' : 'rule');
        edits.push({ op: 'insert', after: e.after, text });
        continue;
      }
      if (e.line <= doc.frontmatterEnd) {
        refusals.push({ code: 'frontmatter', line: e.line });
        continue;
      }
      if (e.op === 'remove') {
        if (!g.removable.has(e.line)) refusals.push({ code: 'not-flagged', line: e.line });
        else kinds.add(g.kindsByLine.get(e.line) as ProposalKind);
        edits.push(e);
      } else {
        if (!g.replaceable.has(e.line)) refusals.push({ code: 'not-flagged', line: e.line });
        else kinds.add('refresh');
        refusals.push(...addedLineRefusals(e.text, e.line, false));
        const m = mask(e.text);
        if (m !== e.text) masked += 1;
        edits.push({ ...e, text: m });
      }
    }
    const applied = applyEdits(file.content, edits);
    if (!applied.ok) refusals.push(applied.error);
    else if (applied.content === file.content && refusals.length === 0) refusals.push({ code: 'no-change' });
    change = { type: 'edit', edits };
  }

  const changed = changedLineCount(change, doc.lines.length);
  const bound = withinBounds(doc, change);
  if (bound === 'over-line-cap') refusals.push({ code: 'over-line-cap', changed });
  else if (bound === 'rewrite') refusals.push({ code: 'rewrite' });

  let summary: string | null = null;
  if (c.summary !== undefined) {
    if (findHiddenText(c.summary).length > 0) refusals.push({ code: 'hidden-text', line: 0 });
    summary = maskLine(c.summary, CURATOR_MAX_SUMMARY);
  }
  if (refusals.length > 0) return { ok: false, refusals };

  const order: ProposalKind[] = ['remove-file', 'prune', 'resolve-conflict', 'refresh', 'rule'];
  const kindList = order.filter((k) => kinds.has(k));
  return {
    ok: true,
    masked,
    proposal: {
      id: proposalId(snapshot.repo, plan.commit, c.path, kindList),
      repo: snapshot.repo,
      baseCommit: plan.commit,
      path: c.path,
      kinds: kindList,
      invites: [],
      status: 'ready',
      change,
      changedLines: changed,
      evidence,
      counts: plan.proposals.find((p) => p.path === c.path)?.counts ?? null,
      title: maskLine(`context-review: ${kindList.join(', ')} ${c.path} (${changed} lines)`, 120),
      summary,
      origin: 'skill',
      review: 'human',
      autoMerge: false,
      lane: plan.lane,
      agent: CURATOR_AGENT,
    },
  };
}

/** Re-checks a service-planned proposal through the same guard (a test and a publish-time check). */
export function checkProposal(
  p: CuratorProposal,
  plan: CuratorPlan,
  snapshot: RepoSnapshot,
  deny: readonly string[],
): GuardResult {
  if (p.status !== 'ready') return { ok: false, refusals: [{ code: 'no-change' }] };
  const r = checkCandidate({ path: p.path, baseCommit: p.baseCommit, change: p.change }, plan, snapshot, deny);
  return r.ok ? { ok: true, masked: r.masked, proposal: p } : r;
}
