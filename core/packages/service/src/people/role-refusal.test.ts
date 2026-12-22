// Spec SA/RV SA-7 (owner decision D3): a role-gate refusal is a `decision.refused` row that names
// the person only when they already have an opaque ID; a stranger still gets none (inv-78).
import { type LogEntryInput, parseLogEntry } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { ServiceContext } from '../context.js';
import { ROLE_GATE_REFUSALS } from './role-gate.js';
import { ROLE_GATE_CHECKS, type RoleGateRefused, recordRoleRefusal, refusalActor } from './role-refusal.js';

const OWNER = 4242;
const KNOWN = 77;
const STRANGER = 99;
const KNOWN_ID = '00000000-0000-4000-8000-000000000077';
const ITEM_ID = '11111111-1111-4111-8111-111111111111';

function world(opts: { append?: () => Promise<void>; knownFails?: boolean } = {}) {
  const rows: LogEntryInput[] = [];
  const minted: number[] = [];
  const errors: { event: string; fields: unknown }[] = [];
  const known = new Map<number, string>([[KNOWN, KNOWN_ID]]);
  const ctx = {
    config: { owner: { id: OWNER, login: 'octo' } },
    store: {
      async knownPersonId(forgeId: number) {
        if (opts.knownFails) throw new Error('db down');
        return known.get(forgeId) ?? null;
      },
      async personId(forgeId: number) {
        minted.push(forgeId);
        return { id: KNOWN_ID, created: true };
      },
      async getWorkItemByKey(key: string) {
        return key === 'WEB-1' ? { id: ITEM_ID, key, app: 'web' } : null;
      },
      async appendLog(e: LogEntryInput) {
        if (opts.append) await opts.append();
        rows.push(e);
        return { id: rows.length };
      },
    },
    log: {
      info() {},
      warn() {},
      error(event: string, fields?: unknown) {
        errors.push({ event, fields });
      },
    },
  } as unknown as Pick<ServiceContext, 'config' | 'store' | 'log'>;
  return { ctx, rows, minted, errors, known };
}

const pauseTooLow = (forgeId: number, door: RoleGateRefused['door'] = 'console'): RoleGateRefused => ({
  forgeId,
  action: 'pause',
  input: {},
  door,
  refusal: ROLE_GATE_REFUSALS.tooLow,
  judged: { scope: 'control', role: 'write' },
});

/** Every row written must pass the store's own check (event data and actor). */
function parses(rows: LogEntryInput[]): void {
  for (const r of rows) expect(() => parseLogEntry(r), r.event).not.toThrow();
}

describe('refusalActor', () => {
  it('the owner keeps their own; a known person is named; a stranger and a forgotten person are the service', async () => {
    const w = world();
    expect(await refusalActor(w.ctx, OWNER, 'cli')).toBe(`owner:${OWNER}@cli`);
    expect(await refusalActor(w.ctx, KNOWN, 'console')).toBe(`person:${KNOWN_ID}@console`);
    expect(await refusalActor(w.ctx, STRANGER, 'console')).toBe('service');
    expect(await refusalActor(w.ctx, null, 'console')).toBe('service');
    w.known.delete(KNOWN);
    expect(await refusalActor(w.ctx, KNOWN, 'console')).toBe('service');
    expect(w.minted).toEqual([]);
  });

  it('a failed read names nobody', async () => {
    const w = world({ knownFails: true });
    expect(await refusalActor(w.ctx, KNOWN, 'cli')).toBe('service');
  });
});

describe('recordRoleRefusal', () => {
  it('a known person refused pause on the console: their row, the control role they hold', async () => {
    const w = world();
    await recordRoleRefusal(w.ctx, pauseTooLow(KNOWN));
    expect(w.rows).toEqual([
      {
        event: 'decision.refused',
        data: {
          action: 'pause',
          check: 'level-too-low',
          access: { scope: 'control', role: 'write', level: null, source: 'repo-role' },
        },
        workItemId: null,
        runId: null,
        stepId: null,
        decision: 'refused',
        reason: null,
        actor: `person:${KNOWN_ID}@console`,
      },
    ]);
    parses(w.rows);
    expect(w.minted).toEqual([]);
  });

  it('a stranger: the service’s row with the door, and no opaque ID is minted (inv-78)', async () => {
    const w = world();
    await recordRoleRefusal(w.ctx, { ...pauseTooLow(STRANGER, 'cli'), refusal: ROLE_GATE_REFUSALS.none });
    expect(w.rows).toHaveLength(1);
    expect(w.rows[0]).toMatchObject({
      actor: 'service',
      data: { action: 'pause', check: 'not-a-member', door: 'cli' },
    });
    parses(w.rows);
    expect(w.minted).toEqual([]);
  });

  it('the owner’s refusal is the owner’s row, with no door field', async () => {
    const w = world();
    await recordRoleRefusal(w.ctx, { ...pauseTooLow(OWNER, 'slack'), refusal: ROLE_GATE_REFUSALS.unreadable });
    expect(w.rows[0]).toMatchObject({ actor: `owner:${OWNER}@slack`, data: { check: 'level-unreadable' } });
    expect(w.rows[0]?.data).not.toHaveProperty('door');
    parses(w.rows);
  });

  it('a key names the item; the app the gate judged is on the row', async () => {
    const w = world();
    await recordRoleRefusal(w.ctx, {
      forgeId: KNOWN,
      action: 'retry',
      input: { key: 'WEB-1' },
      door: 'cli',
      refusal: ROLE_GATE_REFUSALS.tooLow,
      judged: { scope: 'app', app: 'web', role: 'triage' },
    });
    expect(w.rows[0]).toMatchObject({
      workItemId: ITEM_ID,
      data: { action: 'retry', check: 'level-too-low', access: { scope: 'app', app: 'web', role: 'triage' } },
    });
    parses(w.rows);
  });

  it('no judged part (a bad forge ID): the need’s scope, no role', async () => {
    const w = world();
    await recordRoleRefusal(w.ctx, {
      forgeId: STRANGER,
      action: 'kill',
      input: { key: 'WEB-1' },
      door: 'cli',
      refusal: ROLE_GATE_REFUSALS.none,
    });
    expect(w.rows[0]?.data).toMatchObject({ access: { scope: 'app', role: null } });
    parses(w.rows);
  });

  it('every logged action and every mapped rule makes a row that parses', async () => {
    for (const action of ['retry', 'close', 'kill', 'pause', 'resume', 'onboard', 'request'] as const) {
      for (const rule of ['none', 'tooLow', 'unreadable'] as const) {
        const w = world();
        await recordRoleRefusal(w.ctx, { ...pauseTooLow(KNOWN), action, refusal: ROLE_GATE_REFUSALS[rule] });
        expect(w.rows, `${action} ${rule}`).toHaveLength(1);
        parses(w.rows);
      }
    }
  });

  it('a refused read, a missing app or a partial view writes nothing', async () => {
    const w = world();
    for (const action of ['status', 'history', 'accessDecisions', 'replay', 'takeover', 'undo'] as const) {
      await recordRoleRefusal(w.ctx, { ...pauseTooLow(KNOWN), action });
    }
    await recordRoleRefusal(w.ctx, { ...pauseTooLow(KNOWN), refusal: ROLE_GATE_REFUSALS.noApp });
    await recordRoleRefusal(w.ctx, { ...pauseTooLow(KNOWN), refusal: ROLE_GATE_REFUSALS.someApps });
    expect(w.rows).toEqual([]);
    expect(ROLE_GATE_CHECKS['role-no-app']).toBeNull();
  });

  it('an item that does not exist or an app outside the configuration writes nothing (no role was read)', async () => {
    const w = world();
    await recordRoleRefusal(w.ctx, {
      forgeId: KNOWN,
      action: 'kill',
      input: { key: 'NOPE-1' },
      door: 'cli',
      refusal: ROLE_GATE_REFUSALS.none,
      judged: { scope: 'app', role: null },
    });
    await recordRoleRefusal(w.ctx, {
      forgeId: KNOWN,
      action: 'resume',
      input: { app: 'not-configured' },
      door: 'console',
      refusal: ROLE_GATE_REFUSALS.none,
      judged: { scope: 'control', role: 'write' },
    });
    expect(w.rows).toEqual([]);
  });

  it('a failed write is a service-log error, never a throw', async () => {
    const w = world({
      append: async () => {
        throw new Error('db down');
      },
    });
    await expect(recordRoleRefusal(w.ctx, pauseTooLow(KNOWN))).resolves.toBeUndefined();
    expect(w.errors).toEqual([
      {
        event: 'people.role_refusal_log_failed',
        fields: { action: 'pause', rule: 'role-too-low', error: 'Error' },
      },
    ]);
  });
});
