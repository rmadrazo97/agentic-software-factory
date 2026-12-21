// Sign-in plan item 9 (decision github-signin §5.6): `levelGate` with `access.fromGitHub` on reads the
// accountable person's role on the item's app's repository live; off, it asks `People.stepStart`
// (decision 60) and never reads a role. An app outside the configuration (an onboarding's proposed
// name) goes only for the configured owner. No database: the gate alone.
import type { EffectiveConfig } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { ServiceContext } from '../context.js';
import { FakeTeams } from '../people/testing/fakes.js';
import { levelGate } from './level.js';

const OWNER_ID = 1001;
const PERSON = 4402;
const APP_REPO = { owner: 'acme', name: 'my-app' };
const IDS: Record<string, number> = { owner: OWNER_ID, person: PERSON };

function world(on: boolean) {
  const forge = new FakeTeams('acme');
  const asked: string[] = [];
  const ctx = {
    forge,
    log: { warn: () => {} },
    config: { owner: { id: OWNER_ID } },
    store: { forgeIdOf: async (opaque: string) => IDS[opaque] ?? null },
    people: {
      stepStart: async (accountable: string) => {
        asked.push(accountable);
        return { go: true, level: 'build' } as const;
      },
    },
  } as unknown as Pick<ServiceContext, 'people' | 'store' | 'forge' | 'log' | 'config'>;
  const config = {
    apps: { 'my-app': { repo: APP_REPO } },
    policy: on ? { access: { fromGitHub: true } } : {},
  } as unknown as Pick<EffectiveConfig, 'policy' | 'apps'>;
  const item = (requester: string | null, app = 'my-app') => ({ requester, eventKind: null, app, requesterId: null });
  return { forge, ctx, config, item, asked };
}

describe('levelGate, sign-in plan item 9', () => {
  it('switch off: decision 60 (People.stepStart) decides and no role is read', async () => {
    const w = world(false);
    expect(await levelGate(w.ctx, w.config, w.item('person'))).toEqual({ go: true });
    expect(w.asked).toEqual(['person']);
    expect(w.forge.permissionCalls).toHaveLength(0);
  });

  it("switch on: write or above on the app's repository goes; triage, read, none or unreadable waits", async () => {
    const w = world(true);
    const gate = () => levelGate(w.ctx, w.config, w.item('person'));
    w.forge.perms.set(PERSON, 'write');
    expect(await gate()).toEqual({ go: true });
    w.forge.perms.set(PERSON, 'admin');
    expect(await gate()).toEqual({ go: true });
    // The roles the legacy permission cannot say: maintain goes, triage waits.
    w.forge.access.set('acme/my-app#4402', { permission: 'write', roleName: 'maintain' });
    expect(await gate()).toEqual({ go: true });
    w.forge.access.set('acme/my-app#4402', { permission: 'read', roleName: 'triage' });
    expect(await gate()).toEqual({ go: false, why: 'level-too-low' });
    w.forge.access.clear();
    w.forge.perms.set(PERSON, 'read');
    expect(await gate()).toEqual({ go: false, why: 'level-too-low' });
    w.forge.perms.delete(PERSON);
    expect(await gate()).toEqual({ go: false, why: 'not-a-member' });
    // A public repository answers `read` with no role: no role.
    w.forge.access.set('acme/my-app#4402', { permission: 'read', roleName: null });
    expect(await gate()).toEqual({ go: false, why: 'not-a-member' });
    w.forge.access.clear();
    w.forge.perms.set(PERSON, 'write');
    w.forge.permissionDown = true;
    expect(await gate()).toEqual({ go: false, why: 'level-unreadable' });
    expect(w.asked).toEqual([]);
    expect(w.forge.permissionCalls.every((c) => c.repo === APP_REPO)).toBe(true);
  });

  it('switch on: an app outside the configuration goes only for the configured owner', async () => {
    const w = world(true);
    w.forge.perms.set(PERSON, 'admin');
    expect(await levelGate(w.ctx, w.config, w.item('owner', 'new-app'))).toEqual({ go: true });
    expect(await levelGate(w.ctx, w.config, w.item('person', 'new-app'))).toEqual({
      go: false,
      why: 'not-a-member',
    });
    expect(await levelGate(w.ctx, w.config, w.item('nobody'))).toEqual({ go: false, why: 'not-a-member' });
    expect(w.forge.permissionCalls).toHaveLength(0);
  });
});
