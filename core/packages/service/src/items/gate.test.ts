// inv-71 (V8-4's half): the gate's table, author × trigger × stage. Unknown author, bot author and
// forge error fail closed; a gated item starts triage only until a member accepts its brief; its
// fix carries `non-member` in every report. The merge half (the blocker in `autoMergeReport`) is
// V8-6's; the database's one-way `gated` is V8-1's migration test.
import { type AuthorOf, RUN_TRIGGERS } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { itemBlockers, judgeAuthor, mayStart } from './gate.js';
import { TablePeople } from './testing/memory.js';

const people = () => new TablePeople({ 7: 'ship', 8: 'build', 9: 'propose' });

describe('inv-71: judgeAuthor (authorOf → people → level)', () => {
  const cases: [string, AuthorOf, { gated: boolean; reason?: string }][] = [
    ['a Ship-level person', { forgeId: 7, reason: 'user' }, { gated: false }],
    ['a Build-level person', { forgeId: 8, reason: 'user' }, { gated: false }],
    ['a Propose-level person', { forgeId: 9, reason: 'user' }, { gated: false }],
    ['a person in no levelled team', { forgeId: 42, reason: 'user' }, { gated: true, reason: 'no-level' }],
    ['a bot', { forgeId: null, reason: 'bot' }, { gated: true, reason: 'bot' }],
    ['an App acting for someone', { forgeId: null, reason: 'app' }, { gated: true, reason: 'app' }],
    ['a deleted account', { forgeId: null, reason: 'missing' }, { gated: true, reason: 'missing' }],
    ['an item gone from the tracker', { forgeId: null, reason: 'not-found' }, { gated: true, reason: 'not-found' }],
    ['a forge error', { forgeId: null, reason: 'unavailable' }, { gated: true, reason: 'unavailable' }],
  ];
  for (const [name, author, want] of cases) {
    it(`${name}: ${want.gated ? `gated (${want.reason})` : 'member'}`, async () => {
      const v = await judgeAuthor(author, people());
      expect(v.gated).toBe(want.gated);
      if (v.gated) expect(v.reason).toBe(want.reason);
      else expect(v.requester).toMatch(/^[0-9a-f-]{36}$/);
    });
  }

  it('levels that cannot be read gate (unavailable); a throwing reader gates too', async () => {
    const p = people();
    p.down = true;
    expect(await judgeAuthor({ forgeId: 7, reason: 'user' }, p)).toEqual({ gated: true, reason: 'unavailable' });
    p.down = false;
    p.throws = true;
    expect(await judgeAuthor({ forgeId: 7, reason: 'user' }, p)).toEqual({ gated: true, reason: 'unavailable' });
  });

  it('a malformed answer from the tracker gates and never reaches people', async () => {
    const p = people();
    for (const bad of [
      { forgeId: 0, reason: 'user' },
      { forgeId: -3, reason: 'user' },
      { forgeId: 1.5, reason: 'user' },
      { forgeId: 7, reason: 'bot' },
    ]) {
      const v = await judgeAuthor(bad as unknown as AuthorOf, p);
      expect(v.gated).toBe(true);
    }
    expect(p.calls).toEqual([]);
  });

  it('asks people about the request action only', async () => {
    const p = people();
    await judgeAuthor({ forgeId: 8, reason: 'user' }, p);
    expect(p.calls).toEqual([{ forgeId: 8, action: 'request' }]);
  });
});

describe('inv-71: mayStart, on any trigger', () => {
  for (const trigger of RUN_TRIGGERS) {
    it(`${trigger}: a gated item starts triage only, and its run only after a member accepted`, () => {
      expect(mayStart({ gated: true }, 'triage', trigger, false)).toBe(true);
      expect(mayStart({ gated: true }, 'run', trigger, false)).toBe(false);
      expect(mayStart({ gated: true }, 'run', trigger, true)).toBe(true);
      expect(mayStart({ gated: false }, 'run', trigger, false)).toBe(true);
      expect(mayStart({}, 'run', trigger, false)).toBe(true);
    });
  }
});

describe('inv-71: itemBlockers', () => {
  it('a gated item carries non-member, before and after accept, on every path', () => {
    expect(itemBlockers({ gated: true })).toEqual(['non-member']);
    expect(itemBlockers({ gated: false })).toEqual([]);
    expect(itemBlockers({})).toEqual([]);
  });
});
