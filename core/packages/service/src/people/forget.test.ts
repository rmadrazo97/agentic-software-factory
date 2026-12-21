// `factory-admin forget <id>`: drops the link row only; prints no forge ID.
import { describe, expect, it } from 'vitest';
import { createPeople, forgetCommand } from './index.js';
import { FakeTeams, MemoryPersonStore } from './testing/fakes.js';

describe('forget', () => {
  it('drops the link row; the opaque ID then names no one; a second forget finds nothing', async () => {
    const store = new MemoryPersonStore();
    const forge = new FakeTeams('acme');
    forge.perms.set(4242, 'write');
    const people = createPeople({
      forge,
      store,
      builtIn: () => 1,
      writersRepo: { owner: 'acme', name: 'control' },
    });
    const r = await people.authorize(4242, 'accept');
    const id = r.ok ? r.person.opaqueId : '';
    const out = await forgetCommand.run([id], { store });
    expect(out.code).toBe(0);
    expect(out.out).not.toContain('4242');
    expect(await store.forgeIdOf(id)).toBeNull();
    expect(store.log.map((l) => l.kind)).toEqual(['person.created', 'person.forgotten']);
    expect((await forgetCommand.run([id], { store })).code).toBe(1);
    // Acting again later makes a new, unlinked opaque ID: the old log rows stay anonymous.
    const again = await people.authorize(4242, 'accept');
    expect(again.ok && again.person.opaqueId !== id).toBe(true);
  });

  it('refuses a bad argument without touching the store', async () => {
    const store = new MemoryPersonStore();
    let calls = 0;
    const counting = {
      forgetPerson: async (id: string) => {
        calls++;
        return store.forgetPerson(id);
      },
    };
    for (const args of [[], ['a', 'b'], ['4242'], ['ABCDEF00-0000-4000-8000-000000000000'], ['not-a-uuid']]) {
      expect((await forgetCommand.run(args, { store: counting })).code).toBe(2);
    }
    expect(calls).toBe(0);
  });
});
