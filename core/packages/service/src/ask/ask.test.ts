// v1.x ASK (wave 1 wiring): who asks (the verified person, else the owner for a door token's own
// call; nobody else), and the mount as the step's worktree (text files, read-only).
import { describe, expect, it } from 'vitest';
import type { Caller, ServiceContext } from '../context.js';
import { askerOf, mountEntries } from './index.js';

const owner = { login: 'octo-owner', id: 1001 };
const ctx = {
  config: { owner },
  store: { personId: async (id: number) => ({ id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}` }) },
} as unknown as Pick<ServiceContext, 'store' | 'config'>;
const caller = (o: Partial<Caller> = {}) => ({ door: 'mcp', owner, actor: 'service', ...o }) as Caller;

describe('askerOf (ASK-5: the door never asserts who asks)', () => {
  it('a verified person at a level asks as themselves', async () => {
    const person = { opaqueId: '11111111-1111-4111-8111-111111111111', level: 'propose' as const };
    expect(await askerOf(ctx, caller({ person }), { login: 'ana', id: 7 })).toEqual({
      kind: 'member',
      personId: person.opaqueId,
      forge: { login: 'ana', id: 7 },
    });
  });

  it('a door token’s own call is the owner’s; a verified non-owner with no level is no member', async () => {
    expect(await askerOf(ctx, caller(), null)).toMatchObject({ kind: 'member', forge: owner });
    expect(await askerOf(ctx, caller(), { login: 'stranger', id: 9 })).toEqual({ kind: 'non-member' });
  });

  it('the console’s token is no person: without the person’s own sign-in nobody is answered', async () => {
    // It once fell back to the owner, so anyone at the console would read what only the owner may.
    await expect(askerOf(ctx, caller({ door: 'console' }), null)).rejects.toMatchObject({
      code: 'unauthorized',
      rule: 'user-token',
    });
    const person = { opaqueId: '11111111-1111-4111-8111-111111111111', level: 'propose' as const };
    expect(await askerOf(ctx, caller({ door: 'console', person }), { login: 'ana', id: 7 })).toMatchObject({
      forge: { login: 'ana', id: 7 },
    });
  });
});

describe('mountEntries', () => {
  it('each mounted file as a read-only text entry, sorted by path', () => {
    const e = mountEntries({ 'control/context/a.md': 'A', 'control/AGENTS.md': 'B' });
    expect(e.map((x) => (x.type === 'file' ? [x.path, x.mode, x.content.toString()] : [x.path]))).toEqual([
      ['control/AGENTS.md', 0o444, 'B'],
      ['control/context/a.md', 0o444, 'A'],
    ]);
  });
});
