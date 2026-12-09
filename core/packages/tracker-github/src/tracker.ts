// The tracker door on GitHub Issues (plan v0.8 §3.2, V8-3). One tracker repo; REST through
// Octokit as the client's App, with a token scoped to that repo and to `issues` only. Polled:
// no webhook. Everything read from an issue is untrusted input; only `rawText` returns text.
//
// Writes are exactly three, all from fixed fields: create an issue (a member's request, or an
// event rendered from `EventFields`), add the "Merged" label, and one comment linking the merged
// pull request. There is no code path that closes, reopens, edits or deletes an issue (inv-73).
// AU-2 (proposed decision 87) adds one more write, a status comment built by the service from fixed
// text, links and the brief's title (`comment`), and one read, the issue's comments (`comments`),
// whose bodies only the follow-up path takes, as request text, after an owner check.
// Issue #35 adds one write that touches no issue: the poll label itself, created on the tracker
// repo when it is missing (`ensureLabel`), from fixed fields only (the configured name, a fixed
// colour and description). A label is never edited, renamed or deleted.

import type {
  AuthorOf,
  CreateItem,
  EnsureLabelResult,
  ItemComment,
  ItemFacts,
  RawText,
  SetMergedResult,
  Tracker,
  TrackerAcceptSignal,
} from '@asf/seams';
import { TrackerError } from '@asf/seams';
import { TrackerAuth } from './auth.js';
import { call, malformed, refusedByPermission, statusOf, toTrackerError } from './errors.js';
import {
  appLabelFor,
  canonicalPrUrl,
  checkApp,
  checkCommentText,
  checkRequestText,
  factsOf,
  formatKey,
  type GhEvent,
  type GhIssue,
  issueNumberOf,
  isTrackerIssue,
  judgeAuthor,
  MERGED_LABEL,
  mergedComment,
  parseAcceptSignals,
  parseComments,
  parseEvents,
  parseIssue,
  renderEvent,
} from './mapping.js';
import { type GitHubTrackerOptions, type ResolvedOptions, resolveOptions } from './options.js';
import { pollChanged } from './poll.js';

/** The first cursor: GitHub reads `since` as "updated at or after". */
const EPOCH = '1970-01-01T00:00:00Z';

/** Issue #35: the fixed colour and description of the poll label when the factory creates it. */
export const POLL_LABEL_COLOR = '5319e7';
export const POLL_LABEL_DESCRIPTION = 'Work for the software factory: it polls issues with this label';

function cut(s: string, n: number): { text: string; cut: boolean } {
  return s.length <= n ? { text: s, cut: false } : { text: s.slice(0, n), cut: true };
}

export class GitHubTracker implements Tracker {
  private readonly o: ResolvedOptions;
  private readonly auth: TrackerAuth;

  constructor(options: GitHubTrackerOptions) {
    this.o = resolveOptions(options);
    this.auth = new TrackerAuth(this.o);
  }

  get keyPrefix(): string {
    return this.o.keyPrefix;
  }

  url(key: string): string {
    const n = issueNumberOf(key, this.o);
    return `${this.o.webBaseUrl}/${this.o.repo.owner}/${this.o.repo.name}/issues/${n}`;
  }

  private get repoArgs(): { owner: string; repo: string } {
    return { owner: this.o.repo.owner, repo: this.o.repo.name };
  }

  /** The issue `n` of the tracker repo, or null when there is none (gone, moved, a pull request). */
  private async issue(n: number): Promise<GhIssue | null> {
    const kit = this.auth.kit('read');
    let res: { status: number; data: unknown };
    try {
      res = await kit.rest.issues.get({ ...this.repoArgs, issue_number: n });
    } catch (e) {
      const err = toTrackerError(e, 'GET issue');
      if (err.code === 'not-found') return null;
      throw err;
    }
    // 301: transferred to another repository. Redirects are not followed.
    if (res.status !== 200) return null;
    const i = parseIssue(res.data);
    return isTrackerIssue(i, this.o, n) ? i : null;
  }

  private async events(n: number): Promise<GhEvent[]> {
    const kit = this.auth.kit('read');
    const data = await call('GET issue events', () =>
      kit.paginate(kit.rest.issues.listEvents, { ...this.repoArgs, issue_number: n, per_page: 100 }),
    );
    return parseEvents(data);
  }

  async create(i: CreateItem): Promise<ItemFacts> {
    let title: string;
    let body: string;
    let labels: string[];
    if (i?.kind === 'request') {
      checkApp(i.app);
      ({ title, body } = checkRequestText(i.title, i.body));
      labels = [this.o.label];
      // AU-2 (proposed decision 87): the app label, when the service asks for it.
      if (i.appLabel === true) labels.push(appLabelFor(i.app));
    } else if (i?.kind === 'event') {
      ({ title, body, labels } = renderEvent(i.app, i.event, this.o.label));
    } else {
      throw new TrackerError('bad-input', 'tracker: unknown item kind');
    }
    const kit = this.writeKit();
    const res = await call('POST issue', () => kit.rest.issues.create({ ...this.repoArgs, title, body, labels }));
    if (res.status !== 201) throw malformed('created issue');
    const issue = parseIssue(res.data);
    if (!isTrackerIssue(issue, this.o) || issue.state !== 'open') throw malformed('created issue');
    return factsOf(formatKey(this.o.keyPrefix, issue.number), issue, []);
  }

  private writeKit() {
    return this.auth.kit('write');
  }

  async facts(keys: string[]): Promise<ItemFacts[]> {
    if (!Array.isArray(keys)) throw new TrackerError('bad-input', 'tracker: keys');
    const numbers = keys.map((k) => issueNumberOf(k, this.o));
    const out: ItemFacts[] = [];
    for (const [idx, n] of numbers.entries()) {
      const issue = await this.issue(n);
      if (!issue) continue;
      out.push(factsOf(keys[idx] as string, issue, await this.events(n)));
    }
    return out;
  }

  async changedSince(cursor: string | null): Promise<{ items: ItemFacts[]; cursor: string }> {
    const polled = await pollChanged(this.auth.kit('read'), this.o, cursor);
    const items: ItemFacts[] = [];
    for (const issue of polled.issues) {
      items.push(factsOf(formatKey(this.o.keyPrefix, issue.number), issue, await this.events(issue.number)));
    }
    return { items, cursor: polled.cursor ?? `gh1:${EPOCH}` };
  }

  async rawText(key: string): Promise<RawText> {
    const n = issueNumberOf(key, this.o);
    const issue = await this.issue(n);
    if (!issue) throw new TrackerError('not-found', 'tracker: no such item');
    const title = cut(issue.title, this.o.rawTextLimits.title);
    const body = cut(issue.body, this.o.rawTextLimits.body);
    return { title: title.text, body: body.text, truncated: title.cut || body.cut };
  }

  async setMerged(key: string, prUrl: string, opts?: { diagram?: boolean }): Promise<SetMergedResult> {
    const url = canonicalPrUrl(prUrl, this.o.webBaseUrl);
    const n = issueNumberOf(key, this.o);
    const issue = await this.issue(n);
    if (!issue) throw new TrackerError('not-found', 'tracker: no such item');
    // Completed or cancelled: a person decided; nothing is written (the service never reopens).
    if (issue.state === 'closed') return 'closed';
    if (issue.labels.includes(MERGED_LABEL)) return 'already';
    const kit = this.writeKit();
    // The label is the status and goes first; the comment only links. A retry after a failed
    // comment sees the label and writes nothing more (no duplicate comment).
    await call('POST labels', () =>
      kit.rest.issues.addLabels({ ...this.repoArgs, issue_number: n, labels: [MERGED_LABEL] }),
    );
    await call('POST comment', () =>
      kit.rest.issues.createComment({
        ...this.repoArgs,
        issue_number: n,
        body: mergedComment(url, opts?.diagram === true),
      }),
    );
    return 'set';
  }

  // ---- AU-1 ----
  /**
   * The issue's accept signals (`parseAcceptSignals`). Reads the comments only to compare each to
   * the fixed `/accept` text, and the issue events for the `factory:accept` label; no text is
   * returned. A gone issue is `not-found`; any forge failure throws (nothing is accepted).
   */
  async acceptSignals(key: string): Promise<TrackerAcceptSignal[]> {
    const n = issueNumberOf(key, this.o);
    const issue = await this.issue(n);
    if (!issue) throw new TrackerError('not-found', 'tracker: no such item');
    const kit = this.auth.kit('read');
    const comments = await call('GET issue comments', () =>
      kit.paginate(kit.rest.issues.listComments, { ...this.repoArgs, issue_number: n, per_page: 100 }),
    );
    const events = await call('GET issue events', () =>
      kit.paginate(kit.rest.issues.listEvents, { ...this.repoArgs, issue_number: n, per_page: 100 }),
    );
    return parseAcceptSignals(comments, events);
  }
  // ---- end AU-1 ----

  // ---- AU-2 (proposed decision 87): status comments and the owner's comments ----

  /** One status comment on the item's issue (the service's fixed text). Nothing else is written. */
  async comment(key: string, body: string): Promise<void> {
    const text = checkCommentText(body);
    const n = issueNumberOf(key, this.o);
    const issue = await this.issue(n);
    if (!issue) throw new TrackerError('not-found', 'tracker: no such item');
    const kit = this.writeKit();
    await call('POST comment', () => kit.rest.issues.createComment({ ...this.repoArgs, issue_number: n, body: text }));
  }

  /** Comments on the item's issue created at or after `since`, oldest first, bodies capped. */
  async comments(key: string, since: Date): Promise<ItemComment[]> {
    const n = issueNumberOf(key, this.o);
    if (!(since instanceof Date) || Number.isNaN(since.getTime()))
      throw new TrackerError('bad-input', 'tracker: since');
    const kit = this.auth.kit('read');
    const data = await call('GET issue comments', () =>
      kit.paginate(kit.rest.issues.listComments, {
        ...this.repoArgs,
        issue_number: n,
        since: since.toISOString(),
        per_page: 100,
      }),
    );
    return parseComments(data, since, this.o.rawTextLimits.body);
  }

  // ---- issue #35: the poll label ----

  /**
   * Makes sure the poll label exists on the tracker repo (a person can only pick a label that
   * exists, and GitHub's mobile app cannot make one). Reads it first: there, `exists`, and nothing
   * more is asked. Otherwise the installation's permissions are read again (so a permission granted
   * since counts without a restart); without Issues write it is `refused` and nothing is sent, and a
   * label the App cannot even read is `refused` too. Then it is created from fixed fields; a 403 is
   * `refused`, and a 422 is a label made meanwhile, read again to be sure. Any other failure
   * throws. Never edits, renames or deletes a label.
   */
  async ensureLabel(): Promise<EnsureLabelResult> {
    let before = await this.labelOnRepo();
    if (before === 'exists') return 'exists';
    const canWrite = await this.auth.holdsIssuesWrite(true);
    // Not readable with the permissions read before: once more with the fresh ones.
    if (before === 'refused') before = await this.labelOnRepo();
    if (before === 'exists') return 'exists';
    if (before === 'refused' || !canWrite) return 'refused';
    const kit = this.writeKit();
    try {
      await kit.rest.issues.createLabel({
        ...this.repoArgs,
        name: this.o.label,
        color: POLL_LABEL_COLOR,
        description: POLL_LABEL_DESCRIPTION,
      });
      return 'created';
    } catch (e) {
      if (refusedByPermission(e)) return 'refused';
      if (statusOf(e) === 422 && (await this.labelOnRepo()) === 'exists') return 'exists';
      throw toTrackerError(e, 'POST label');
    }
  }

  /** The poll label on the tracker repo: there, not there, or not readable by the App at all. */
  private async labelOnRepo(): Promise<'exists' | 'absent' | 'refused'> {
    const kit = this.auth.kit('read');
    try {
      await kit.rest.issues.getLabel({ ...this.repoArgs, name: this.o.label });
      return 'exists';
    } catch (e) {
      if (statusOf(e) === 404) return 'absent';
      if (refusedByPermission(e)) return 'refused';
      throw toTrackerError(e, 'GET label');
    }
  }

  async authorOf(key: string): Promise<AuthorOf> {
    let n: number;
    try {
      n = issueNumberOf(key, this.o);
    } catch {
      return { forgeId: null, reason: 'not-found' };
    }
    try {
      const issue = await this.issue(n);
      if (!issue) return { forgeId: null, reason: 'not-found' };
      return judgeAuthor(issue);
    } catch {
      // A forge error is a non-member (signals 1): fail closed, never throw.
      return { forgeId: null, reason: 'unavailable' };
    }
  }
}

export function createGitHubTracker(options: GitHubTrackerOptions): GitHubTracker {
  return new GitHubTracker(options);
}
