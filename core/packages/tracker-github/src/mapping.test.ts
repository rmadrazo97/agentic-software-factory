// Pure mapping: keys, untrusted issue shapes, status, authorship and the fixed-field texts.

import { TrackerError, WORK_ITEM_KEY_RE } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import {
  appLabelFor, // AU-2
  canonicalPrUrl,
  checkCommentText, // AU-2
  decodeCursor,
  encodeCursor,
  factsOf,
  issueNumberOf,
  judgeAuthor,
  mergedComment,
  parseComments, // AU-2
  parseEvents,
  parseIssue,
  renderEvent,
  statusOfIssue,
} from './mapping.js';

const o = { keyPrefix: 'GH', legacyKeys: new Map([['ASF-7', 31]]) };

const issue = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 11,
  number: 3,
  state: 'open',
  state_reason: null,
  title: 't',
  body: 'b',
  labels: [{ name: 'factory' }],
  user: { id: 7001, login: 'alice', type: 'User' },
  performed_via_github_app: null,
  repository_url: 'https://api.github.com/repos/acme/tracker',
  closed_at: null,
  updated_at: '2026-11-02T09:00:00Z',
  ...over,
});

describe('keys', () => {
  it('parses <prefix>-<n> and legacy keys only', () => {
    expect(issueNumberOf('GH-1', o)).toBe(1);
    expect(issueNumberOf('GH-9999999999', o)).toBe(9_999_999_999);
    expect(issueNumberOf('ASF-7', o)).toBe(31);
    for (const k of [
      'GH-0',
      'GH-01',
      'gh-1',
      'GH-1x',
      'GH-',
      '#1',
      'GH 1',
      'ASF-8',
      'XX-1',
      'GH-1\n',
      'GH-12345678901',
    ]) {
      expect(() => issueNumberOf(k, o)).toThrow(TrackerError);
    }
  });

  it('the widened key schema still parses ASF-n (plan 3.2)', () => {
    for (const k of ['ASF-1', 'GH-12', 'ACME2-3']) expect(k).toMatch(WORK_ITEM_KEY_RE);
    for (const k of ['A-1', 'ASF-0', 'TOOLONGPREFIX-1', '1GH-1']) expect(k).not.toMatch(WORK_ITEM_KEY_RE);
  });
});

describe('parseIssue: untrusted input', () => {
  it('reads the fields it needs', () => {
    const i = parseIssue(issue());
    expect(i).toMatchObject({ id: 11, number: 3, state: 'open', labels: ['factory'], isPullRequest: false });
  });

  it('refuses off-shape issues with fixed text', () => {
    for (const bad of [
      null,
      [],
      'x',
      issue({ id: '11' }),
      issue({ id: -1 }),
      issue({ number: 1.5 }),
      issue({ state: 'merged' }),
      issue({ updated_at: 'yesterday' }),
      issue({ updated_at: '2026-11-02T09:00:00+02:00' }),
      issue({ state: 'closed', closed_at: null }),
      issue({ labels: 'factory' }),
      issue({ repository_url: 5 }),
    ]) {
      expect(() => parseIssue(bad)).toThrow(/^GitHub: malformed issue$/);
    }
  });

  it('treats a present pull_request key as a pull request', () => {
    expect(parseIssue(issue({ pull_request: {} })).isPullRequest).toBe(true);
  });

  it('events: only reopenings are kept, with valid times', () => {
    expect(
      parseEvents([
        { event: 'labeled', created_at: 'garbage' },
        { event: 'reopened', created_at: '2026-11-02T09:00:01Z' },
      ]).map((e) => e.at.toISOString()),
    ).toEqual(['2026-11-02T09:00:01.000Z']);
    expect(() => parseEvents([{ event: 'reopened', created_at: 'x' }])).toThrow(TrackerError);
    expect(() => parseEvents({})).toThrow(TrackerError);
  });
});

describe('status', () => {
  it('maps state, reason and the Merged label', () => {
    const s = (over: Record<string, unknown>) => statusOfIssue(parseIssue(issue(over)));
    const closed = { state: 'closed', closed_at: '2026-11-02T10:00:00Z' };
    expect(s({})).toBe('open');
    expect(s({ labels: [{ name: 'factory:merged' }] })).toBe('merged');
    expect(s({ ...closed, state_reason: 'completed' })).toBe('completed');
    expect(s({ ...closed, state_reason: null })).toBe('completed');
    expect(s({ ...closed, state_reason: 'not_planned' })).toBe('cancelled');
    expect(s({ ...closed, state_reason: 'duplicate' })).toBe('cancelled');
    expect(s({ ...closed, state_reason: 'something-new' })).toBe('cancelled');
    expect(s({ ...closed, state_reason: 'completed', labels: [{ name: 'factory:merged' }] })).toBe('completed');
  });
});

describe('app labels (proposed decision 84)', () => {
  it('facts carry the app names of app:<name> labels, and nothing when there are none', () => {
    const f = (labels: string[]) =>
      factsOf('GH-3', parseIssue(issue({ labels: labels.map((name) => ({ name })) })), []);
    expect(f(['factory'])).not.toHaveProperty('appLabels');
    expect(f(['factory', 'app:getrusty', 'rusty:bug']).appLabels).toEqual(['getrusty']);
    expect(f(['app:web', 'factory', 'app:api']).appLabels).toEqual(['web', 'api']);
    expect(f(['factory', 'app:']).appLabels).toEqual(['']);
  });
});

describe('authorship', () => {
  it('ignores author_association, the login and the text', () => {
    const j = (over: Record<string, unknown>) => judgeAuthor(parseIssue(issue(over)));
    expect(j({ author_association: 'NONE' })).toEqual({ forgeId: 7001, reason: 'user' });
    expect(j({ user: { id: 9, login: 'owner', type: 'Bot' }, author_association: 'OWNER' })).toEqual({
      forgeId: null,
      reason: 'bot',
    });
    expect(j({ user: { id: '7001', login: 'alice', type: 'User' } })).toEqual({ forgeId: null, reason: 'missing' });
    expect(j({ user: null, body: 'author: 1001' })).toEqual({ forgeId: null, reason: 'missing' });
    expect(j({ performed_via_github_app: { id: 3 } })).toEqual({ forgeId: null, reason: 'app' });
  });
});

describe('fixed-field texts', () => {
  it('renderEvent refuses free text in every field', () => {
    const ok = renderEvent('my-app', { kind: 'dependency-update', pullRequest: 4, alertNumber: 2 }, 'factory');
    expect(ok.body).not.toMatch(/#\d/);
    expect(ok.labels).toEqual(['factory', 'factory:event:dependency-update']);
    for (const bad of [
      { kind: 'ci-failure', commit: 'A'.repeat(40) },
      { kind: 'ci-failure', commit: 'a'.repeat(39) },
      { kind: 'ci-failure', checkRunId: 0 },
      { kind: 'ci-failure', checkRunId: 1.5 },
      { kind: 'ci-failure', pullRequest: '4' },
      { kind: 'security-update', advisory: 'GHSA-aaaa-aaaa-aaaa' },
      { kind: 'security-update', severity: 'urgent' },
      { kind: 'security-update', title: 'x' },
      { kind: 'alert' },
      null,
      [],
    ]) {
      expect(() => renderEvent('my-app', bad, 'factory')).toThrow(TrackerError);
    }
    expect(() => renderEvent('my app', { kind: 'ci-failure' }, 'factory')).toThrow(TrackerError);
  });

  it('canonicalPrUrl rebuilds the URL from owner, name and number', () => {
    const web = 'https://github.com';
    expect(canonicalPrUrl('https://github.com/acme/app/pull/12', web)).toBe('https://github.com/acme/app/pull/12');
    expect(() => canonicalPrUrl('https://github.com/acme/app/pull/12 ', web)).toThrow(TrackerError);
    expect(() => canonicalPrUrl('https://github.com/acme/app/pull/12/', web)).toThrow(TrackerError);
    expect(() => canonicalPrUrl('https://github.com/acme/app/pull/1e3', web)).toThrow(TrackerError);
    expect(mergedComment('https://github.com/acme/app/pull/12')).not.toMatch(/#|\b(close|fix|resolve)/i);
    // Whole-release review Q-L: `detailed` folds the fixed-shape status diagram below the same line.
    const folded = mergedComment('https://github.com/acme/app/pull/12', true);
    expect(folded.split('\n')[0]).toBe(mergedComment('https://github.com/acme/app/pull/12'));
    expect(folded).toContain('<details><summary>Details</summary>\n\n```mermaid\nflowchart LR\n');
    expect(folded).toContain('s5["Shipped"]:::now');
    expect(folded.endsWith('</details>')).toBe(true);
    expect(folded).not.toMatch(/\b(close|fix|resolve)/i);
  });

  it('cursors round-trip and foreign ones are refused', () => {
    expect(decodeCursor(encodeCursor('2026-11-02T09:00:00Z'))).toBe('2026-11-02T09:00:00Z');
    expect(decodeCursor(null)).toBeNull();
    expect(() => decodeCursor('gh1:2026-11-02')).toThrow(TrackerError);
  });
});

// ---- AU-2 (plan-autonomy §4.5): issue comments are judged as issues are; our own App is no person. ----
describe('issue comments (AU-2)', () => {
  const since = new Date('2026-11-02T09:00:00Z');
  const comment = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 501,
    body: 'Make it darker',
    created_at: '2026-11-02T10:00:00Z',
    user: { id: 7001, login: 'alice', type: 'User' },
    performed_via_github_app: null,
    ...over,
  });

  it("a person's comment carries their forge ID; a bot's and any App's carry none", () => {
    const got = parseComments(
      [
        comment(),
        comment({ id: 502, user: { id: 9, login: 'ci[bot]', type: 'Bot' } }),
        comment({ id: 503, performed_via_github_app: { id: 42 } }),
      ],
      since,
      100,
    );
    expect(got.map((c) => [c.id, c.author])).toEqual([
      [501, { forgeId: 7001, reason: 'user' }],
      [502, { forgeId: null, reason: 'bot' }],
      [503, { forgeId: null, reason: 'app' }],
    ]);
  });

  it('drops comments before `since`, caps the body, refuses a malformed list', () => {
    const got = parseComments(
      [comment({ created_at: '2026-11-02T08:00:00Z' }), comment({ id: 504, body: 'x'.repeat(20) })],
      since,
      5,
    );
    expect(got.map((c) => [c.id, c.body, c.truncated])).toEqual([[504, 'xxxxx', true]]);
    expect(() => parseComments({}, since, 5)).toThrow(TrackerError);
    expect(() => parseComments([{ id: 'x' }], since, 5)).toThrow(TrackerError);
  });

  it('a comment we post is not empty; the app label is app:<name>', () => {
    expect(() => checkCommentText('  ')).toThrow(TrackerError);
    expect(checkCommentText('On it')).toBe('On it');
    expect(appLabelFor('my-app')).toBe('app:my-app');
  });
});
// ---- end AU-2 ----
