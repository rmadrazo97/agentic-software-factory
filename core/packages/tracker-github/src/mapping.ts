// Pure mapping between GitHub Issues and the tracker seam: keys, the issue and event shapes (read
// as untrusted input: every field is type-checked, nothing is trusted for its claims), status,
// authorship, and the fixed-field texts this adapter writes.

import {
  APP_LABEL_PREFIX,
  type AuthorOf,
  appLabelsOf,
  EVENT_KINDS,
  type EventFields,
  type ItemComment,
  type ItemFacts,
  type ItemStatus,
  mermaidBlockFor,
  PACKAGE_TOKEN_RE,
  // AU-1
  TRACKER_ACCEPT_COMMENT,
  TRACKER_ACCEPT_LABEL,
  type TrackerAcceptSignal,
  TrackerError,
  WORK_ITEM_KEY_RE,
} from '@asf/seams';
import { malformed } from './errors.js';
import { badKey, LABEL_RE, type ResolvedOptions } from './options.js';

/** The label `setMerged` adds: the "Merged" status (signals, close the loop 1). */
export const MERGED_LABEL = 'factory:merged';
/** Extra label on an event item. */
export const eventLabel = (kind: string): string => `factory:event:${kind}`;

/** GitHub's own limits on issue text. A request over them is refused, never cut. */
export const ISSUE_LIMITS = { title: 256, body: 65536 } as const;

/** GitHub's placeholder for a deleted account. */
const GHOST_ID = 10137;

// ---- keys ----

export function formatKey(prefix: string, n: number): string {
  return `${prefix}-${n}`;
}

/** The issue number a key names: `<prefix>-<n>`, or a Ring 0 legacy key. Throws `bad-key`. */
export function issueNumberOf(key: string, o: Pick<ResolvedOptions, 'keyPrefix' | 'legacyKeys'>): number {
  if (typeof key !== 'string' || !WORK_ITEM_KEY_RE.test(key)) throw badKey();
  const legacy = o.legacyKeys.get(key);
  if (legacy !== undefined) return legacy;
  const dash = key.lastIndexOf('-');
  if (key.slice(0, dash) !== o.keyPrefix) throw badKey();
  const n = Number(key.slice(dash + 1));
  if (!Number.isSafeInteger(n) || n <= 0) throw badKey();
  return n;
}

// ---- issues (untrusted input) ----

export interface GhIssue {
  id: number;
  number: number;
  state: 'open' | 'closed';
  stateReason: string | null;
  labels: string[];
  user: { id: number; type: string; login: string } | null;
  /** The App an issue was created through (on a person's behalf or as its bot), or null. */
  viaAppId: number | null;
  repositoryUrl: string;
  closedAt: Date | null;
  updatedAt: Date;
  updatedAtRaw: string;
  isPullRequest: boolean;
  title: string;
  body: string;
}

function obj(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function posInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null;
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export function parseTime(v: unknown): Date | null {
  if (typeof v !== 'string' || !ISO_RE.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** One issue from the REST API. Anything off-shape is `malformed` (fail closed, no text echoed). */
export function parseIssue(data: unknown): GhIssue {
  const d = obj(data);
  if (!d) throw malformed('issue');
  const id = posInt(d.id);
  const number = posInt(d.number);
  const state = d.state;
  const updatedAt = parseTime(d.updated_at);
  if (id === null || number === null || (state !== 'open' && state !== 'closed') || !updatedAt) {
    throw malformed('issue');
  }
  if (typeof d.repository_url !== 'string') throw malformed('issue');
  const closedAt = d.closed_at === null || d.closed_at === undefined ? null : parseTime(d.closed_at);
  if (state === 'closed' && !closedAt) throw malformed('issue');
  const labels: string[] = [];
  if (!Array.isArray(d.labels)) throw malformed('issue');
  for (const l of d.labels) {
    const name = typeof l === 'string' ? l : obj(l)?.name;
    if (typeof name === 'string') labels.push(name);
  }
  let user: GhIssue['user'] = null;
  const u = obj(d.user);
  if (u) {
    const uid = posInt(u.id);
    if (uid !== null && typeof u.type === 'string' && typeof u.login === 'string') {
      user = { id: uid, type: u.type, login: u.login };
    }
  }
  const via = obj(d.performed_via_github_app);
  // Present but unreadable counts as "through an App" (fail closed in `judgeAuthor`).
  const viaAppId = via ? (posInt(via.id) ?? -1) : null;
  return {
    id,
    number,
    state,
    stateReason: typeof d.state_reason === 'string' ? d.state_reason : null,
    labels,
    user,
    viaAppId,
    repositoryUrl: d.repository_url,
    closedAt,
    updatedAt,
    updatedAtRaw: d.updated_at as string,
    isPullRequest: d.pull_request !== undefined && d.pull_request !== null,
    title: typeof d.title === 'string' ? d.title : '',
    body: typeof d.body === 'string' ? d.body : '',
  };
}

/**
 * The issue is an issue (not a pull request, which shares the numbering) of the tracker repo with
 * the number asked for. A transferred issue answers from another repository: not ours.
 */
export function isTrackerIssue(i: GhIssue, o: Pick<ResolvedOptions, 'apiBaseUrl' | 'repo'>, n?: number): boolean {
  if (i.isPullRequest) return false;
  if (n !== undefined && i.number !== n) return false;
  const want = `${o.apiBaseUrl}/repos/${o.repo.owner}/${o.repo.name}`.toLowerCase();
  return i.repositoryUrl.toLowerCase() === want;
}

export interface GhEvent {
  event: string;
  at: Date;
}

export function parseEvents(data: unknown): GhEvent[] {
  if (!Array.isArray(data)) throw malformed('issue events');
  const out: GhEvent[] = [];
  for (const raw of data) {
    const e = obj(raw);
    if (!e || typeof e.event !== 'string') throw malformed('issue events');
    if (e.event !== 'reopened') continue;
    const at = parseTime(e.created_at);
    if (!at) throw malformed('issue events');
    out.push({ event: e.event, at });
  }
  return out;
}

// ---- status ----

/**
 * Closed as `completed` (or with no reason, GitHub's old default) is completed; closed for any
 * other reason is cancelled: completion is never claimed on a reason we cannot read. Open with
 * the "Merged" label is merged.
 */
export function statusOfIssue(i: GhIssue): ItemStatus {
  if (i.state === 'closed') return i.stateReason === 'completed' || i.stateReason === null ? 'completed' : 'cancelled';
  return i.labels.includes(MERGED_LABEL) ? 'merged' : 'open';
}

export function factsOf(key: string, i: GhIssue, events: GhEvent[]): ItemFacts {
  const status = statusOfIssue(i);
  const appLabels = appLabelsOf(i.labels);
  return {
    key,
    trackerId: String(i.id),
    status,
    completedAt: status === 'completed' || status === 'cancelled' ? i.closedAt : null,
    reopenedAt: events
      .filter((e) => e.event === 'reopened')
      .map((e) => e.at)
      .sort((a, b) => a.getTime() - b.getTime()),
    ...(appLabels.length > 0 ? { appLabels } : {}),
  };
}

// ---- authorship (signals 1, inv-71) ----

/**
 * The forge's record of who created the issue: the `user` GitHub set from the creating token.
 * Never the login, the `author_association` field or anything in the text. A bot, an issue made
 * through any App (a support tool filing on a person's behalf, or our own App), a deleted or
 * non-person account, or an unreadable record gives no person.
 */
export function judgeAuthor(i: Pick<GhIssue, 'viaAppId' | 'user'>): AuthorOf {
  if (i.viaAppId !== null) return { forgeId: null, reason: 'app' };
  const u = i.user;
  if (!u) return { forgeId: null, reason: 'missing' };
  if (u.type === 'Bot' || /\[bot\]$/i.test(u.login)) return { forgeId: null, reason: 'bot' };
  if (u.type !== 'User' || u.id === GHOST_ID) return { forgeId: null, reason: 'missing' };
  return { forgeId: u.id, reason: 'user' };
}

// ---- AU-1: accept signals (plan-autonomy §4.2, §4.5) ----

/**
 * Who acted, as the forge records it: a person's numeric ID and login, or null for anything that is
 * not one person acting for themself (a bot, any App, the factory's own App, a deleted account, an
 * unreadable record). Never the `author_association` field or anything in the text.
 */
function personActor(user: unknown, via: unknown): { id: number; login: string } | null {
  if (via !== null && via !== undefined) return null;
  const u = obj(user);
  if (!u) return null;
  const id = posInt(u.id);
  if (id === null || id === GHOST_ID || typeof u.login !== 'string' || u.type !== 'User') return null;
  if (/\[bot\]$/i.test(u.login)) return null;
  return { id, login: u.login };
}

/**
 * The accept signals among an issue's comments and events, oldest first: a comment whose whole
 * text, trimmed, is `TRACKER_ACCEPT_COMMENT`, and each `labeled` event adding `TRACKER_ACCEPT_LABEL`.
 * A comment's text is compared, never kept. An off-shape entry is skipped (it accepts nothing).
 *
 * AU fixes S-L3: a `labeled` event counts only while the label stays: an `unlabeled` event for the
 * same label after it (later, or the same second and later in the forge's list) withdraws it,
 * whoever removed the label; an `unlabeled` event whose time cannot be read withdraws every one.
 */
export function parseAcceptSignals(comments: unknown, events: unknown): TrackerAcceptSignal[] {
  if (!Array.isArray(comments)) throw malformed('issue comments');
  if (!Array.isArray(events)) throw malformed('issue events');
  const out: TrackerAcceptSignal[] = [];
  for (const raw of comments) {
    const c = obj(raw);
    if (!c || typeof c.body !== 'string' || c.body.trim() !== TRACKER_ACCEPT_COMMENT) continue;
    const at = parseTime(c.created_at);
    if (!at) continue;
    const who = personActor(c.user, c.performed_via_github_app);
    out.push({ kind: 'comment', actorId: who?.id ?? null, actorLogin: who?.login ?? null, at });
  }
  const labels: { signal: TrackerAcceptSignal; index: number }[] = [];
  const removals: { at: number; index: number }[] = [];
  events.forEach((raw, index) => {
    const e = obj(raw);
    if ((e?.event !== 'labeled' && e?.event !== 'unlabeled') || obj(e.label)?.name !== TRACKER_ACCEPT_LABEL) return;
    const at = parseTime(e.created_at);
    if (e.event === 'unlabeled') {
      removals.push({ at: at ? at.getTime() : Number.POSITIVE_INFINITY, index });
      return;
    }
    if (!at) return;
    const who = personActor(e.actor, e.performed_via_github_app);
    labels.push({ signal: { kind: 'label', actorId: who?.id ?? null, actorLogin: who?.login ?? null, at }, index });
  });
  for (const l of labels) {
    const t = l.signal.at.getTime();
    if (!removals.some((r) => r.at > t || (r.at === t && r.index > l.index))) out.push(l.signal);
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}
// ---- end AU-1 ----

// ---- texts this adapter writes (fixed fields only) ----

const APP_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const GHSA_RE = /^GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}$/;
// v0.8 agentic defence (plan-v0.8-security §4): `unknown` joins the advisory severities.
const SEVERITIES = ['low', 'medium', 'high', 'critical', 'unknown'] as const;
const EVENT_FIELD_KEYS = new Set([
  'kind',
  'commit',
  'checkRunId',
  'pullRequest',
  'advisory',
  'alertNumber',
  'severity',
  // v0.8 agentic defence (VS-4, request VS-4 §2): a watch finding's package and version, shape-checked.
  'package',
  'version',
]);

function badInput(what: string): TrackerError {
  return new TrackerError('bad-input', `tracker: ${what}`);
}

export function checkApp(app: unknown): string {
  if (typeof app !== 'string' || !APP_RE.test(app)) throw badInput('app name is malformed');
  return app;
}

/** Checks a member's request text against GitHub's limits. Refused, never cut. */
export function checkRequestText(title: unknown, body: unknown): { title: string; body: string } {
  if (typeof title !== 'string' || title.trim().length === 0) throw badInput('title is empty');
  if (typeof body !== 'string') throw badInput('body is not text');
  if (title.length > ISSUE_LIMITS.title) throw badInput('title is too long');
  if (body.length > ISSUE_LIMITS.body) throw badInput('body is too long');
  return { title, body };
}

/**
 * Title, body and labels of an event item, from fixed fields alone (decision 50, inv-81). Every
 * field is checked against its exact shape; an unknown field is refused, so free text (a check
 * name, a branch, an advisory title) cannot ride along.
 */
export function renderEvent(
  appIn: unknown,
  fieldsIn: unknown,
  pollLabel: string,
): { title: string; body: string; labels: string[] } {
  const app = checkApp(appIn);
  const f = obj(fieldsIn);
  if (!f) throw badInput('event fields are not an object');
  for (const k of Object.keys(f)) if (!EVENT_FIELD_KEYS.has(k)) throw badInput('unknown event field');
  const kind = f.kind;
  if (typeof kind !== 'string' || !(EVENT_KINDS as readonly string[]).includes(kind)) throw badInput('event kind');
  const lines = [`Kind: ${kind}`, `App: ${app}`];
  const e = f as Partial<Record<keyof EventFields, unknown>>;
  if (e.commit !== undefined) {
    if (typeof e.commit !== 'string' || !SHA_RE.test(e.commit)) throw badInput('event commit');
    lines.push(`Commit: ${e.commit}`);
  }
  if (e.checkRunId !== undefined) {
    if (posInt(e.checkRunId) === null) throw badInput('event check run');
    lines.push(`Check run: ${e.checkRunId}`);
  }
  if (e.pullRequest !== undefined) {
    if (posInt(e.pullRequest) === null) throw badInput('event pull request');
    lines.push(`Pull request: number ${e.pullRequest}`);
  }
  if (e.advisory !== undefined) {
    if (typeof e.advisory !== 'string' || !GHSA_RE.test(e.advisory)) throw badInput('event advisory');
    lines.push(`Advisory: ${e.advisory}`);
  }
  if (e.alertNumber !== undefined) {
    if (posInt(e.alertNumber) === null) throw badInput('event alert');
    lines.push(`Alert: number ${e.alertNumber}`);
  }
  if (e.severity !== undefined) {
    if (typeof e.severity !== 'string' || !(SEVERITIES as readonly string[]).includes(e.severity)) {
      throw badInput('event severity');
    }
    lines.push(`Severity: ${e.severity}`);
  }
  // A package name and version are data: shape-checked (no space, quote, backtick or newline can
  // pass) and quoted in code spans, so neither renders as a link, a mention or markup.
  const f2 = f as Record<string, unknown>;
  for (const [k, label] of [
    ['package', 'Package'],
    ['version', 'Version'],
  ] as const) {
    const v = f2[k];
    if (v === undefined) continue;
    if (kind !== 'security-update' || typeof v !== 'string' || !PACKAGE_TOKEN_RE.test(v)) throw badInput(`event ${k}`);
    lines.push(`${label}: \`${v}\``);
  }
  lines.push('', 'Opened by the factory from fixed event fields.');
  const label = eventLabel(kind);
  if (!LABEL_RE.test(label)) throw badInput('event label');
  return { title: `Factory event: ${kind} in ${app}`, body: lines.join('\n'), labels: [pollLabel, label] };
}

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * A pull request URL on the configured web host, re-rendered from its parsed parts so nothing
 * but owner, name and number is ever written. Throws `bad-input` on anything else.
 */
export function canonicalPrUrl(url: unknown, webBaseUrl: string): string {
  if (typeof url !== 'string' || !url.startsWith(`${webBaseUrl}/`)) throw badInput('not a pull request URL');
  const parts = url.slice(webBaseUrl.length + 1).split('/');
  if (parts.length !== 4 || parts[2] !== 'pull') throw badInput('not a pull request URL');
  const [owner, name, , num] = parts as [string, string, string, string];
  if (!OWNER_RE.test(owner) || !NAME_RE.test(name) || name === '.' || name === '..') {
    throw badInput('not a pull request URL');
  }
  if (!/^[1-9][0-9]{0,9}$/.test(num)) throw badInput('not a pull request URL');
  return `${webBaseUrl}/${owner}/${name}/pull/${Number(num)}`;
}

/**
 * The comment `setMerged` writes: fixed words and the canonical URL. Never `#n`, never a closing
 * keyword. Whole-release review Q-L: `diagram` folds the status diagram below (fixed words only).
 */
export function mergedComment(prUrl: string, diagram = false): string {
  const line = `Merged in pull request ${prUrl}. The factory never completes this item; the release step does.`;
  if (!diagram) return line;
  return [
    line,
    '',
    '<details><summary>Details</summary>',
    '',
    mermaidBlockFor({ state: 'merged' }),
    '',
    '</details>',
  ].join('\n');
}

// ---- AU-2 (proposed decision 87): the app label, status comments, the owner's comments ----

/** The `app:<name>` label `create` adds when asked (decision 84's routing label). */
export function appLabelFor(app: string): string {
  const label = `${APP_LABEL_PREFIX}${checkApp(app)}`;
  if (!LABEL_RE.test(label)) throw badInput('app label');
  return label;
}

/** A status comment: non-empty text within GitHub's body limit. Refused, never cut. */
export function checkCommentText(body: unknown): string {
  if (typeof body !== 'string' || body.trim().length === 0) throw badInput('comment is empty');
  if (body.length > ISSUE_LIMITS.body) throw badInput('comment is too long');
  return body;
}

/**
 * Issue comments from the REST API, created at or after `since` (GitHub's `since` filters on the
 * update time), oldest first. The author is judged as an issue's is (`judgeAuthor`): a comment made
 * through any App, ours included, has no person. Bodies are cut to `bodyCap`. Off-shape: malformed.
 */
export function parseComments(data: unknown, since: Date, bodyCap: number): ItemComment[] {
  if (!Array.isArray(data)) throw malformed('issue comments');
  const out: ItemComment[] = [];
  for (const raw of data) {
    const d = obj(raw);
    const id = d ? posInt(d.id) : null;
    const createdAt = d ? parseTime(d.created_at) : null;
    if (!d || id === null || !createdAt) throw malformed('issue comments');
    if (createdAt.getTime() < since.getTime()) continue;
    let user: GhIssue['user'] = null;
    const u = obj(d.user);
    if (u) {
      const uid = posInt(u.id);
      if (uid !== null && typeof u.type === 'string' && typeof u.login === 'string') {
        user = { id: uid, type: u.type, login: u.login };
      }
    }
    const via = obj(d.performed_via_github_app);
    const viaAppId = via ? (posInt(via.id) ?? -1) : null;
    const body = typeof d.body === 'string' ? d.body : '';
    const cut = body.length > bodyCap;
    out.push({
      id,
      author: judgeAuthor({ viaAppId, user }),
      createdAt,
      body: cut ? body.slice(0, bodyCap) : body,
      truncated: cut,
    });
  }
  return out.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id);
}

// ---- poll cursor ----

const CURSOR_PREFIX = 'gh1:';

export function encodeCursor(updatedAtRaw: string): string {
  return `${CURSOR_PREFIX}${updatedAtRaw}`;
}

/** The ISO time a cursor holds; null for a null cursor. Anything else is `bad-input`. */
export function decodeCursor(cursor: string | null): string | null {
  if (cursor === null) return null;
  if (typeof cursor !== 'string' || !cursor.startsWith(CURSOR_PREFIX)) throw badInput('cursor is not ours');
  const iso = cursor.slice(CURSOR_PREFIX.length);
  if (!parseTime(iso)) throw badInput('cursor is not ours');
  return iso;
}
