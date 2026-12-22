// GH-115 part 2 (specs/GH-115/2-console-accept-door.md): the `console` door kind in the run log's
// actors and in the accept refusal checks.
import { describe, expect, it } from 'vitest';
import { CONSOLE_ACTIONS, DECISION_NONCE_TTL_MS, DecisionNonceSchema } from './actions.js';
import { DOOR_KINDS } from './door.js';
import { ActorSchema, BRIEF_REFUSAL_CHECKS, LOG_EVENTS, opaqueIdOfActor, ownerActor, personActor } from './events.js';

const OPAQUE = '0b1e5c3a-7d2f-4e8a-9c61-5f0a2b3c4d5e';

describe('GH-115 part 2: the console door kind', () => {
  it('is a door kind', () => {
    // Sign-in plan item 18 adds `cli-https`, the CLI on another computer.
    expect(DOOR_KINDS).toEqual(['cli', 'slack', 'mcp', 'console', 'cli-https']);
  });

  it('ActorSchema accepts the cli-https door (sign-in plan item 18), and no near miss', () => {
    expect(ActorSchema.safeParse('owner:1@cli-https').success).toBe(true);
    expect(ActorSchema.safeParse(`person:${OPAQUE}@cli-https`).success).toBe(true);
    expect(opaqueIdOfActor(`person:${OPAQUE}@cli-https`)).toBe(OPAQUE);
    for (const bad of ['owner:1@cli-http', 'owner:1@cli-', 'owner:1@cli-https-x', `person:${OPAQUE}@remote`]) {
      expect(ActorSchema.safeParse(bad).success, bad).toBe(false);
    }
    expect(opaqueIdOfActor(`person:${OPAQUE}@cli-httpsx`)).toBeNull();
  });

  it('ActorSchema accepts owner:1@console and person:<uuid>@console', () => {
    expect(ActorSchema.safeParse('owner:1@console').success).toBe(true);
    expect(ActorSchema.safeParse(`person:${OPAQUE}@console`).success).toBe(true);
    expect(ownerActor(1, 'console')).toBe('owner:1@console');
    expect(personActor(OPAQUE, 'console')).toBe(`person:${OPAQUE}@console`);
    expect(opaqueIdOfActor(`person:${OPAQUE}@console`)).toBe(OPAQUE);
  });

  it('still refuses an unknown door', () => {
    expect(ActorSchema.safeParse('owner:1@web').success).toBe(false);
    expect(ActorSchema.safeParse('owner:1@consoles').success).toBe(false);
    expect(ActorSchema.safeParse(`person:${OPAQUE}@chat`).success).toBe(false);
  });

  it('brief.refused names door-off, bad-nonce and stale-proof, and an unverified console refusal', () => {
    for (const c of ['door-off', 'bad-nonce', 'stale-proof'] as const) expect(BRIEF_REFUSAL_CHECKS).toContain(c);
    const refused = LOG_EVENTS['brief.refused'];
    expect(refused.safeParse({ check: 'bad-nonce', unverified: true, door: 'console' }).success).toBe(true);
    expect(refused.safeParse({ check: 'bad-nonce', unverified: false }).success).toBe(false);
    expect(refused.safeParse({ check: 'bad-nonce', door: 'web' }).success).toBe(false);
  });

  it('brief.accepted carries signedInAt', () => {
    const accepted = LOG_EVENTS['brief.accepted'];
    const row = {
      briefId: '00000000-0000-4000-8000-000000000001',
      version: 1,
      sha256: 'a'.repeat(64),
      acceptorId: OPAQUE,
      signedInAt: '2026-12-12T08:00:00.000Z',
    };
    expect(accepted.safeParse(row).success).toBe(true);
    expect(accepted.safeParse({ ...row, signedInAt: 'yesterday' }).success).toBe(false);
  });

  it('the console holds status, needsYou and accept (GH-115 part 3: adjust, cancel, answer; 2026-12-16: reads, run control, onboard); a nonce lives 10 minutes', () => {
    expect([...CONSOLE_ACTIONS]).toEqual([
      'status',
      'needsYou',
      'whoami',
      'history',
      'accept',
      'adjust',
      'cancel',
      'answer',
      'config',
      'digest',
      'request',
      'retry',
      'close',
      'pause',
      'resume',
      'kill',
      'onboard',
    ]);
    expect(DECISION_NONCE_TTL_MS).toBe(10 * 60 * 1000);
    expect(DecisionNonceSchema.safeParse('A'.repeat(43)).success).toBe(true);
    expect(DecisionNonceSchema.safeParse('A'.repeat(42)).success).toBe(false);
  });
});
