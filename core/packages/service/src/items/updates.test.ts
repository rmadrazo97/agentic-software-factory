// AU-2 (plan-autonomy §4.5, §4.6): the pure parts of status comments and comment follow-ups. Each
// exclusion is one test: no comment on an item with no tracker issue, a gated item, an event item or
// a private item; brief mode posts the title only; a comment acts only when the owner's forge ID wrote
// it (never a member, a bot, an App, an App on the owner's behalf), and never as a `/` command.
import type { AuthorOf, Brief, ItemComment, RunLogEntry, WorkItem } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { actsAsFollowUp } from './follow-up.js';
import {
  type BriefReader,
  claimKindOf,
  FAILED_LINES,
  issueRepoOf,
  mayComment,
  mayPostQuestions,
  plainWords,
  renderUpdate,
  type Update,
  type UpdatesDeps,
  updateOf,
} from './updates.js';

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

  it('accepted names the owner, a member, or the rule (in the details), never its control-repo commit', () => {
    const by = (b: Parameters<typeof renderUpdate>[0] & { kind: 'accepted' }): string => renderUpdate(b);
    expect(by({ kind: 'accepted', ref: 'v1', key: 'K-1', title: null, by: { by: 'owner' } })).toContain(
      '- Accepted by the owner',
    );
    expect(by({ kind: 'accepted', ref: 'v1', key: 'K-1', title: null, by: { by: 'member' } })).toContain('a member');
    const rule = by({ kind: 'accepted', ref: 'v1', key: 'K-1', title: null, by: { by: 'rule', index: 2 } });
    expect(rule).toMatch(/- Accepted by standing rule 2$/m);
    // AU fixes S-L2: the commit stays in status and the review brief.
    expect(rule).not.toMatch(/commit|[0-9a-f]{12}/);
  });

  // AU fixes S-L2
  it('questions not posted here: only their number and where to read them', () => {
    const s = renderUpdate({ ...picked, unposted: 2 });
    expect(s).toContain('Before we start, we have 2 questions: see `factory status WEB-1` or the console.');
    expect(s).not.toContain('Reply in a comment here');
    expect(renderUpdate({ ...picked, unposted: 1 })).toContain('we have 1 question:');
  });

  // AU fixes C-L2
  it('a conflict handed to a person and a hand-over to a follow-up, in plain words', () => {
    const url = 'https://github.com/o/r/pull/3';
    const c = renderUpdate({ kind: 'conflict', ref: 'conflict:aaaaaaaaaaaa', key: 'K-1', title: 'A title', url });
    expect(lead(c)).toBe('This change clashes with newer work and needs someone to sort it out: A title.');
    expect(c).toContain(`- Pull request: ${url}`);
    const h = renderUpdate({
      kind: 'handed-over',
      ref: 'handover-3-aaaaaaaaaaaa',
      key: 'K-1',
      title: 'A title',
      followUp: 'K-2',
      url,
    });
    expect(lead(h)).toBe('The changes you asked for go on in a new request, K-2: A title.');
    expect(h).toContain('- Continued in: `K-2` (`factory status K-2`)');
  });

  // Issue #69
  it('past the question backstop: a person decides; the number of questions only, never their text', () => {
    const u = {
      kind: 'asked-enough' as const,
      ref: 'questions:v4',
      key: 'WEB-1',
      title: 'A title',
      route: 'direct' as const,
      questions: 2,
    };
    const s = renderUpdate(u);
    expect(lead(s)).toBe('This needs a person before it can go on: A title.');
    expect(s).toContain(
      'Why: after 3 rounds of answers the plan still has 2 open questions, and the factory asks no more. Read the plan with `factory status WEB-1`, then accept it with `factory accept WEB-1` or close this issue.',
    );
    expect(s).not.toMatch(/Before we start|Reply in a comment|\/accept/);
    expect(renderUpdate({ ...u, questions: 1 })).toContain('still has 1 open question,');
    expect(claimKindOf(u)).toBe('needs-you');
  });

  it('claims: the two later updates reuse a stored kind with refs of their own', () => {
    expect(claimKindOf({ kind: 'conflict', ref: 'conflict:a', key: 'K-1', title: null, url: null })).toBe('needs-you');
    expect(
      claimKindOf({ kind: 'handed-over', ref: 'handover-1-a', key: 'K-1', title: null, followUp: 'K-2', url: null }),
    ).toBe('failed');
    expect(claimKindOf({ ...picked })).toBe('picked-up');
  });
});

// AU fixes S-L2: where triage's questions may be posted, and what `updateOf` makes of a draft.
describe('triage questions on the issue (brief: private repository or the requester wrote the issue)', () => {
  const REPO = { owner: 'o', name: 'tracker' };
  const draftRow = {
    id: 1,
    event: 'brief.drafted',
    data: { version: 1, briefId: 'b1', route: 'direct' },
    workItemId: ITEM.id,
    runId: null,
  } as unknown as RunLogEntry;
  const brief = {
    id: 'b1',
    body: { title: 'Brighter page', intent: 'Why', acceptance: ['One'], questions: ['Which pages?', 'Colour?'] },
  } as unknown as Brief;
  const reader: BriefReader = { byId: async () => brief, latest: async () => brief };
  function deps(o: { private?: boolean | 'throws'; author?: AuthorOf; requesterForge?: number | null }) {
    return {
      tracker: { keyPrefix: 'GH', authorOf: async () => o.author ?? { forgeId: null, reason: 'app' } },
      store: {
        itemRef: async () => ({ trackerKey: 'GH-7' }),
        forgeIdOf: async () => o.requesterForge ?? null,
        getRun: async () => null,
      },
      forge: {
        installation: async () => {
          if (o.private === 'throws') throw new Error('down');
          return { private: o.private === true };
        },
      },
      factory: { current: () => ({ apps: { web: { repo: { owner: 'o', name: 'web' } } } }) },
      config: { owner: { id: 1001, login: 'owner' }, deploy: { tracker: { repo: REPO, keyPrefix: 'GH' } } },
      clock: { now: () => new Date() },
      log: { info() {}, warn() {} },
    } as unknown as UpdatesDeps;
  }
  const item = { ...ITEM, requesterId: null, requester: 'opaque-1' } as unknown as WorkItem;

  // Issue #63 (was "the number only" under S-L2): the factory filed the issue with the masked
  // request, and triage reads nothing else, so the questions are posted, numbered, to answer inline.
  it('brief mode, public repository, an issue the factory filed for the requester: the questions are posted', async () => {
    const u = await updateOf(deps({ private: false }), draftRow, item, 'brief', reader);
    expect(u).toMatchObject({ kind: 'picked-up', questions: ['Which pages?', 'Colour?'] });
    expect(u).not.toHaveProperty('unposted');
    const s = renderUpdate(u as Update);
    expect(s).toContain('Before we start, a few questions:\n1. Which pages?\n2. Colour?');
    expect(s).not.toContain('factory status GH-7` or the console');
  });

  it('issue #63: an App-made issue on a gated item, a bot or an unreadable author: no questions', async () => {
    const gated = { ...item, gated: true } as WorkItem;
    expect(await mayPostQuestions(deps({ private: false }), gated, 'brief')).toBe(false);
    for (const author of [
      { forgeId: null, reason: 'bot' },
      { forgeId: null, reason: 'missing' },
    ] as AuthorOf[]) {
      const u = await updateOf(deps({ private: false, author }), draftRow, item, 'brief', reader);
      expect(u, author.reason).toMatchObject({ questions: [], unposted: 2 });
    }
  });

  it('brief mode, a visibility that cannot be read is public', async () => {
    const u = await updateOf(
      deps({ private: 'throws', author: { forgeId: 4242, reason: 'user' }, requesterForge: 1234 }),
      draftRow,
      item,
      'brief',
      reader,
    );
    expect(u).toMatchObject({ questions: [], unposted: 2 });
  });

  it('brief mode, another person wrote the issue: the number only', async () => {
    const u = await updateOf(
      deps({ author: { forgeId: 4242, reason: 'user' }, requesterForge: 1234 }),
      draftRow,
      item,
      'brief',
      reader,
    );
    expect(u).toMatchObject({ questions: [], unposted: 2 });
  });

  it('brief mode, a private repository: the questions are posted', async () => {
    const u = await updateOf(deps({ private: true }), draftRow, item, 'brief', reader);
    expect(u).toMatchObject({ questions: ['Which pages?', 'Colour?'] });
    expect(u).not.toHaveProperty('unposted');
  });

  it('brief mode, the requester wrote the issue themselves: the questions are posted', async () => {
    const u = await updateOf(
      deps({ author: { forgeId: 1234, reason: 'user' }, requesterForge: 1234 }),
      draftRow,
      item,
      'brief',
      reader,
    );
    expect(u).toMatchObject({ questions: ['Which pages?', 'Colour?'] });
  });

  it('detailed mode posts them, as it posts the intent and criteria', async () => {
    const u = await updateOf(deps({ private: false }), draftRow, item, 'detailed', reader);
    expect(u).toMatchObject({ questions: ['Which pages?', 'Colour?'] });
  });

  // AU fixes C-L2
  it('a conflict handed to a person and a hand-over to a follow-up become updates (once per head / run)', async () => {
    const head = 'c'.repeat(40);
    const conflict = {
      id: 5,
      event: 'conflict.needs_you',
      data: { headSha: head, baseSha: null, why: 'budget', conflictSteps: 1 },
      workItemId: ITEM.id,
      runId: 'run-1',
    } as unknown as RunLogEntry;
    expect(await updateOf(deps({}), conflict, item, 'brief', reader)).toEqual({
      kind: 'conflict',
      ref: `conflict:${head.slice(0, 12)}`,
      key: 'WEB-1',
      title: 'Brighter page',
      url: null,
    });
    const handover = {
      id: 6,
      event: 'followup.created',
      data: { key: 'WEB-2', prNumber: 7, headSha: head },
      workItemId: ITEM.id,
      runId: 'run-1',
    } as unknown as RunLogEntry;
    expect(await updateOf(deps({}), handover, item, 'brief', reader)).toEqual({
      kind: 'handed-over',
      ref: `handover-7-${head.slice(0, 12)}`,
      key: 'WEB-1',
      title: 'Brighter page',
      followUp: 'WEB-2',
      url: 'https://github.com/o/web/pull/7',
    });
  });

  it("the issue's repository: the app's own tracker by key prefix, else the control tracker's", () => {
    const d = deps({});
    expect(issueRepoOf(d, 'GH-7')).toEqual(REPO);
    const withApp = {
      ...d,
      factory: { current: () => ({ apps: { web: { repo: { owner: 'o', name: 'web' }, tracker: 'issues' } } }) },
    } as unknown as UpdatesDeps;
    expect(issueRepoOf(withApp, 'WEB-3')).toEqual({ owner: 'o', name: 'web' });
    expect(issueRepoOf(withApp, 'GH-7')).toEqual(REPO);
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

  // AU fixes S-L1
  it('escapes `&` first, so an entity-spelled mention, reference or link stays text', () => {
    const s = plainWords('Ping &#64;alice re &#35;12 at http&#58;//evil.example and &amp;', 200);
    expect(s).toContain('&amp;\\#64;alice');
    expect(s).toContain('&amp;\\#35;12');
    expect(s).toContain('http&amp;\\#58;//evil.example');
    expect(s).toContain('&amp;amp;');
    // No bare `&` remains that a renderer could read as the start of an entity.
    expect(s.replace(/&amp;/g, '')).not.toContain('&');
  });
});

describe('actsAsFollowUp (§4.5: only the owner acts)', () => {
  const OWNER_ID = 1001;
  // R-M3 (b): a follow-up comment starts with `/factory` (follow-up.test.ts has the word's own tests).
  const c = (author: ItemComment['author'], body = '/factory Make it darker'): ItemComment => ({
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
