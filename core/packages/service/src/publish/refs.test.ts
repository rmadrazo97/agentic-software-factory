// inv-73's publish half (plan-v0.8 3.2; V8-4): the service stamps the key and never completes an
// item. The only reference in a factory commit or pull request is `Refs: <key>`; brief or agent text
// cannot link or close a tracker item with `#n`, `owner/repo#n` or an issue URL after a closing word.
import { mask } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { commitMessage, noIssueRefs, prBody, prTitle, takeBackMergeMessage } from './message.js';

const HOSTILE = 'Fixes #12, closes owner/tracker#3 and resolves https://github.com/owner/tracker/issues/4';
const REF = /(?:^|[^\w-])#[0-9]|\/issues\/[0-9]/u;
const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b[:\s]+(?:[\w.-]+\/[\w.-]+)?#[0-9]/iu;
const RUN = '0b6e2c1a-1f3e-4a5b-9c7d-0123456789ab';

describe('inv-73: no issue reference but the Refs trailer', () => {
  it('noIssueRefs breaks every GitHub reference form and keeps the words', () => {
    const out = noIssueRefs(HOSTILE);
    expect(out).not.toMatch(REF);
    expect(out).not.toMatch(CLOSING);
    expect(out).toContain('Fixes #-12');
    expect(noIssueRefs('item GH-12 and C# 9 stay')).toBe('item GH-12 and C# 9 stay');
  });

  it('a commit stamps `Refs: <key>` only, whatever the brief title says', () => {
    const msg = commitMessage({ key: 'GH-7', runId: RUN, kind: 'build', title: HOSTILE, changed: 2, mask });
    expect(msg).not.toMatch(REF);
    expect(msg).not.toMatch(CLOSING);
    const trailers = msg.trimEnd().split('\n').slice(-2);
    expect(trailers).toEqual(['Refs: GH-7', `Run: ${RUN}`]);
  });

  it("a take-back's commit carries git's revert line, which the digest's number 3 reads", async () => {
    const { parseReverts } = await import('../observe/digest-reverts.js');
    const sha = 'a'.repeat(40);
    const msg = commitMessage({
      key: 'GH-9',
      runId: RUN,
      kind: 'undo',
      title: 'Take back GH-7',
      changed: 2,
      mask,
      reverts: [sha, 'not-a-sha'],
    });
    expect(msg).toContain(`This reverts commit ${sha}.`);
    expect(msg).not.toContain('not-a-sha');
    expect(msg.trimEnd().split('\n').slice(-2)).toEqual(['Refs: GH-9', `Run: ${RUN}`]);
    const at = new Date('2026-12-13T12:00:00Z');
    const out = parseReverts(
      `${at.getTime() / 1000}\n${msg}`,
      new Date('2026-12-01T00:00:00Z'),
      new Date('2026-12-31T00:00:00Z'),
    );
    expect(out).toEqual([{ reverted: sha, at }]);
    expect(commitMessage({ key: 'GH-7', runId: RUN, kind: 'build', title: null, changed: 1, mask })).not.toContain(
      'reverts',
    );
  });

  it("a take-back's squash body is its revert line and trailers; none without a full SHA", () => {
    const sha = 'b'.repeat(40);
    expect(takeBackMergeMessage({ key: 'GH-9', runId: RUN, reverts: [sha, 'abc'] })).toBe(
      `This reverts commit ${sha}.\n\nRefs: GH-9\nRun: ${RUN}\n`,
    );
    expect(takeBackMergeMessage({ key: 'GH-9', runId: RUN, reverts: ['abc'] })).toBeNull();
  });

  it('a pull request title and body carry no reference either', () => {
    expect(prTitle({ key: 'GH-7', title: HOSTILE, mask })).not.toMatch(REF);
    const body = prBody({
      key: 'GH-7',
      runId: RUN,
      kind: 'build',
      brief: { route: 'direct', title: HOSTILE, intent: HOSTILE, acceptance: [HOSTILE], questions: [] },
      report: { summary: HOSTILE, testsRun: [{ command: `npm test #1 ${HOSTILE}`, passed: true }] },
      changed: 2,
      mask,
    });
    expect(body).not.toMatch(REF);
    expect(body).not.toMatch(CLOSING);
    expect(body).not.toContain('running no tests');
  });

  it('a pull request whose agent ran no test says the agent reported none', () => {
    const body = prBody({
      key: 'GH-7',
      runId: RUN,
      kind: 'build',
      brief: null,
      report: { summary: 'Fixed the typo in the guide.', testsRun: [] },
      changed: 1,
      mask,
    });
    expect(body).toContain('The agent reported running no tests for this change.');
  });
});
