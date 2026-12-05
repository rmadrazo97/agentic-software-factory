// AU-2 (plan-autonomy §4.5, §4.6): the pure parts of status comments and comment follow-ups. Each
// exclusion is one test: no comment on an item with no tracker issue, a gated item, an event item or
// a private item; brief mode posts the title only; a comment acts only when the owner's forge ID wrote
// it (never a member, a bot, an App, an App on the owner's behalf), and never as a `/` command.
import type { ItemComment, WorkItem } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { actsAsFollowUp } from './follow-up.js';
import { FAILED_LINES, mayComment, plainWords, renderUpdate } from './updates.js';

const ITEM = {
  id: '00000000-0000-4000-8000-000000000001',
  key: 'WEB-1',
  app: 'web',
  requesterId: 1001,
  state: 'running',
  route: 'direct',
  reason: null,
  parentId: null,
  trackerId: '200001',
  gated: false,
  eventKind: null,
} as unknown as WorkItem;

describe('mayComment (§4.6)', () => {
  it("a member's tracker item may carry status comments", () => {
    expect(mayComment(ITEM)).toBe(true);
  });
  it('never an item with no tracker issue', () => {
    expect(mayComment({ ...ITEM, trackerId: null })).toBe(false);
  });
  it("never a gated (non-member's) item", () => {
    expect(mayComment({ ...ITEM, gated: true })).toBe(false);
  });
  it('never an event item (an advisory)', () => {
    expect(mayComment({ ...ITEM, eventKind: 'security-update' } as unknown as WorkItem)).toBe(false);
  });
  it('never a private item', () => {
    expect(mayComment({ ...ITEM, raise: { private: true } } as unknown as WorkItem)).toBe(false);
  });
});

describe('renderUpdate (§4.6; plain words first, technical detail in <details>)', () => {
  const picked = {
    kind: 'picked-up' as const,
    ref: 'v1',
    key: 'WEB-1',
    title: plainWords('Make the save button blue', 120),
    route: 'direct' as const,
    questions: [] as string[],
    again: false,
    detail: null,
  };
  const lead = (s: string): string => s.split('\n')[0] ?? '';

  it('leads with what changes for users; the key, route and status command sit in a details block', () => {
    const s = renderUpdate(picked);
    expect(lead(s)).toBe("We're looking at this: Make the save button blue.");
    expect(s).toContain(
      '<details><summary>Details</summary>\n\n- Item: `WEB-1` (`factory status WEB-1`)\n- Route: direct',
    );
    expect(s.indexOf('<details>')).toBeGreaterThan(s.indexOf('blue.'));
    expect(s.trimEnd().endsWith('</details>')).toBe(true);
  });

  it('brief mode posts no intent or criteria; detailed puts them in a text block inside the details', () => {
    expect(renderUpdate(picked)).not.toContain('Intent:');
    const s = renderUpdate({ ...picked, detail: { intent: 'Why', acceptance: ['One', 'Two'] } });
    expect(s).toContain('```text\nIntent: Why\nAcceptance:\n- One\n- Two\n```');
    expect(s.indexOf('```text')).toBeGreaterThan(s.indexOf('<details>'));
  });

  it("lists triage's open questions in plain words and asks for an answer in a comment", () => {
    const s = renderUpdate({ ...picked, questions: ['Which pages?', 'Any brand colour to match?'] });
    expect(s).toContain('Before we start, a few questions:\n1. Which pages?\n2. Any brand colour to match?');
    expect(s).toContain('Reply in a comment here');
    expect(s.indexOf('1. Which pages?')).toBeLessThan(s.indexOf('<details>'));
    expect(lead(renderUpdate({ ...picked, ref: 'v2', again: true }))).toBe(
      'Thanks, the plan is updated: Make the save button blue.',
    );
  });

  it('every kind leads with the title; without a readable brief the key stands in', () => {
    const t = 'A title';
    expect(lead(renderUpdate({ kind: 'accepted', ref: 'v1', key: 'K-1', title: t, by: { by: 'owner' } }))).toBe(
      'Approved, the work is starting: A title.',
    );
    const pr = renderUpdate({
      kind: 'pr-opened',
      ref: 'pr-3',
      key: 'K-1',
      title: t,
      url: 'https://github.com/o/r/pull/3',
    });
    expect(lead(pr)).toBe('A change is ready for review: A title.');
    expect(pr).toContain('- Pull request: https://github.com/o/r/pull/3');
    const wait = renderUpdate({ kind: 'needs-you', ref: 'x', key: 'K-1', title: t, why: 'review', url: null });
    expect(lead(wait)).toBe('This needs someone before it can go on: A title.');
    const failed = renderUpdate({ kind: 'failed', ref: 'f', key: 'K-1', title: null, reason: 'budget' });
    expect(lead(failed)).toBe('This stopped and nothing more happens on its own: request K-1.');
    expect(failed).toContain(`- Reason: ${FAILED_LINES.budget}`);
  });

  it('accepted names the owner, a member, or the rule and its commit (in the details)', () => {
    const by = (b: Parameters<typeof renderUpdate>[0] & { kind: 'accepted' }): string => renderUpdate(b);
    expect(by({ kind: 'accepted', ref: 'v1', key: 'K-1', title: null, by: { by: 'owner' } })).toContain(
      '- Accepted by the owner',
    );
    expect(by({ kind: 'accepted', ref: 'v1', key: 'K-1', title: null, by: { by: 'member' } })).toContain('a member');
    expect(
      by({
        kind: 'accepted',
        ref: 'v1',
        key: 'K-1',
        title: null,
        by: { by: 'rule', index: 2, commit: 'a'.repeat(40) },
      }),
    ).toMatch(/- Accepted by standing rule 2 \(control repo commit a{12}\)/);
  });
});

describe('plainWords: nothing in the plain lead renders as markup, a mention or a link', () => {
  it('escapes Markdown and HTML, breaks mentions and issue references, drops links', () => {
    const s = plainWords('Ping @alice re #12: see https://evil.example/x and www.evil.example, **bold** <b>', 200);
    expect(s).not.toContain('@');
    expect(s).toContain('＠alice');
    expect(s).toContain('\\#12');
    expect(s).not.toMatch(/https?:|www\./);
    expect(s).toContain('(link)');
    expect(s).toContain('\\*\\*bold\\*\\*');
    expect(s).toContain('\\<b\\>');
  });
});

describe('actsAsFollowUp (§4.5: only the owner acts)', () => {
  const OWNER_ID = 1001;
  const c = (author: ItemComment['author'], body = 'Make it darker'): ItemComment => ({
    id: 1,
    author,
    createdAt: new Date(),
    body,
    truncated: false,
  });
  it("the owner's comment acts", () => {
    expect(actsAsFollowUp(c({ forgeId: OWNER_ID, reason: 'user' }), OWNER_ID)).toBe(true);
  });
  it("a member's comment never acts", () => {
    expect(actsAsFollowUp(c({ forgeId: 4242, reason: 'user' }), OWNER_ID)).toBe(false);
  });
  it("a bot's comment never acts", () => {
    expect(actsAsFollowUp(c({ forgeId: null, reason: 'bot' }), OWNER_ID)).toBe(false);
  });
  it("an App's comment never acts, ours included, even on the owner's behalf", () => {
    expect(actsAsFollowUp(c({ forgeId: null, reason: 'app' }), OWNER_ID)).toBe(false);
    expect(actsAsFollowUp(c({ forgeId: OWNER_ID, reason: 'app' } as unknown as ItemComment['author']), OWNER_ID)).toBe(
      false,
    );
  });
  it('a `/` command (AU-1) and an empty comment never act', () => {
    expect(actsAsFollowUp(c({ forgeId: OWNER_ID, reason: 'user' }, '\n  /accept'), OWNER_ID)).toBe(false);
    expect(actsAsFollowUp(c({ forgeId: OWNER_ID, reason: 'user' }, ' \n '), OWNER_ID)).toBe(false);
  });
});
