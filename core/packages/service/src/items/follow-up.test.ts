// R-M3 (b): only `/factory <request>` by the owner's forge ID makes a follow-up; a "thanks" or any
// other plain comment does not, and `/accept`, `/approve` stay commands. The triage answer poll keeps
// reading plain comments (`plainCommentBy`). R-M3 (c): the fixed line the "picked up" comment shows.
import type { ItemComment } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { actsAsFollowUp, followUpRequestOf, plainCommentBy } from './follow-up.js';
import { followUpWaitLine } from './follow-up-parent.js';

const OWNER_ID = 1001;
const c = (body: string, author: ItemComment['author'] = { forgeId: OWNER_ID, reason: 'user' }): ItemComment => ({
  id: 1,
  author,
  createdAt: new Date(),
  body,
  truncated: false,
});

describe('followUpRequestOf (R-M3 (b))', () => {
  it('`/factory <request>` gives the request, any case, the rest of the comment included', () => {
    expect(followUpRequestOf(c('/factory Make it a darker blue'), OWNER_ID)).toBe('Make it a darker blue');
    expect(followUpRequestOf(c('/FACTORY make it darker'), OWNER_ID)).toBe('make it darker');
    expect(followUpRequestOf(c('\n  /Factory\tAdd a test\nand a changelog line\n'), OWNER_ID)).toBe(
      'Add a test\nand a changelog line',
    );
    expect(followUpRequestOf(c('/factory\nThe request on the next line'), OWNER_ID)).toBe(
      'The request on the next line',
    );
    expect(followUpRequestOf(c('/factory Windows line\r\nnext'), OWNER_ID)).toBe('Windows line\nnext');
  });
  it('a plain comment ("thanks", a remark) is never a follow-up', () => {
    for (const body of ['Thanks!', 'Looks good to me', 'Make it darker please', 'factory: make it darker']) {
      expect(followUpRequestOf(c(body), OWNER_ID), body).toBeNull();
      expect(actsAsFollowUp(c(body), OWNER_ID), body).toBe(false);
    }
  });
  it('other `/` commands stay commands; `/factory` must be the whole word; an empty request is none', () => {
    for (const body of ['/accept', '/approve', '/factoryx do it', '/factory-it do it', '/factory', '/factory   \n ']) {
      expect(followUpRequestOf(c(body), OWNER_ID), body).toBeNull();
    }
    // Only the first non-blank line counts: a `/factory` further down is not the command.
    expect(followUpRequestOf(c('Thanks!\n/factory make it darker'), OWNER_ID)).toBeNull();
  });
  it('only the owner’s forge ID as a person: never a member, a bot, an App', () => {
    expect(followUpRequestOf(c('/factory x', { forgeId: 4242, reason: 'user' }), OWNER_ID)).toBeNull();
    expect(followUpRequestOf(c('/factory x', { forgeId: null, reason: 'bot' }), OWNER_ID)).toBeNull();
    expect(followUpRequestOf(c('/factory x', { forgeId: null, reason: 'app' }), OWNER_ID)).toBeNull();
  });
});

describe('plainCommentBy (the answer poll’s predicate, unchanged by R-M3)', () => {
  it('a plain comment by that person counts; any `/` command and an empty one do not', () => {
    expect(plainCommentBy(c('Use the blue from the logo'), OWNER_ID)).toBe(true);
    expect(plainCommentBy(c('/factory make it darker'), OWNER_ID)).toBe(false);
    expect(plainCommentBy(c('/accept'), OWNER_ID)).toBe(false);
    expect(plainCommentBy(c('  \n '), OWNER_ID)).toBe(false);
    expect(plainCommentBy(c('Blue', { forgeId: 4242, reason: 'user' }), OWNER_ID)).toBe(false);
  });
});

describe('followUpWaitLine (R-M3 (c))', () => {
  it('names the unmerged pull request and the one thing to do', () => {
    expect(followUpWaitLine({ why: 'parent-unmerged', prNumber: 12 })).toBe(
      'This builds on pull request #12, which is not merged yet, so a person starts it: comment `/accept` here.',
    );
    expect(followUpWaitLine({ why: 'change-request' })).toContain('`/accept`');
    expect(followUpWaitLine({ why: 'unreadable' })).toContain('`/accept`');
  });
});
