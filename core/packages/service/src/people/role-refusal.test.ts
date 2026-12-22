// Spec SA/RV SA-7 (owner decision D3): a role-gate refusal is a `decision.refused` row that names
// the person only when they already have an opaque ID; a stranger still gets none (inv-78).
import { type GitHubRole, type LogEntryInput, parseLogEntry } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { ServiceContext } from '../context.js';
import { createRoleGate, ROLE_GATE_REFUSALS, type RoleGateDeps } from './role-gate.js';
import {
  createRefusalThrottle,
  REFUSAL_ROW_WINDOW_MS,
  type RefusalThrottle,
  ROLE_GATE_CHECKS,
  type RoleGateRefused,
  recordRoleRefusal,
  refusalActor,
} from './role-refusal.js';

const OWNER = 4242;
const KNOWN = 77;
const STRANGER = 99;
const KNOWN_ID = '00000000-0000-4000-8000-000000000077';
const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const ONB_ID = '22222222-2222-4222-8222-222222222222';
const APPS = { web: { repo: { owner: 'acme', name: 'web' } } } as const;
const CONTROL = { owner: 'acme', name: 'control' } as const;
/** Items by key: `NEW-1` is an onboarding, its app the proposed name (outside the configuration). */
const ITEMS: Record<string, { id: string; app: string }> = {
  'WEB-1': { id: ITEM_ID, app: 'web' },
  'NEW-1': { id: ONB_ID, app: 'newapp' },
};

function world(opts: { append?: () => Promise<void>; knownFails?: boolean; throttle?: RefusalThrottle } = {}) {
  const rows: LogEntryInput[] = [];
  const minted: number[] = [];
  const errors: { event: string; fields: unknown }[] = [];
  const known = new Map<number, string>([[KNOWN, KNOWN_ID]]);
  const ctx = {
    config: { owner: { id: OWNER, login: 'octo' } },
    factory: { current: () => ({ apps: APPS }) },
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
        const it = ITEMS[key];
        return it === undefined ? null : { ...it, key };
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
  } as unknown as Pick<ServiceContext, 'config' | 'factory' | 'store' | 'log'>;
  // No window unless a test asks for one: each call below is its own case.
  const throttle = opts.throttle ?? createRefusalThrottle({ windowMs: 0 });
  const record = (r: RoleGateRefused) => recordRoleRefusal(ctx, r, throttle);
  return { ctx, rows, minted, errors, known, record };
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
    await w.record(pauseTooLow(KNOWN));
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

  it('the mcp door (remote MCP with remoteMcp.write): owner, known and stranger rows are valid log rows', async () => {
    const w = world();
    await w.record({ ...pauseTooLow(OWNER, 'mcp'), refusal: ROLE_GATE_REFUSALS.unreadable });
    await w.record(pauseTooLow(KNOWN, 'mcp'));
    await w.record({ ...pauseTooLow(STRANGER, 'mcp'), refusal: ROLE_GATE_REFUSALS.none });
    expect(w.rows.map((r) => [r.actor, (r.data as { door?: string }).door])).toEqual([
      [`owner:${OWNER}@mcp`, undefined],
      [`person:${KNOWN_ID}@mcp`, undefined],
      ['service', 'mcp'],
    ]);
    parses(w.rows);
    expect(w.minted).toEqual([]);
  });

  it('a stranger: the service’s row with the door, and no opaque ID is minted (inv-78)', async () => {
    const w = world();
    await w.record({ ...pauseTooLow(STRANGER, 'cli'), refusal: ROLE_GATE_REFUSALS.none });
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
    await w.record({ ...pauseTooLow(OWNER, 'slack'), refusal: ROLE_GATE_REFUSALS.unreadable });
    expect(w.rows[0]).toMatchObject({ actor: `owner:${OWNER}@slack`, data: { check: 'level-unreadable' } });
    expect(w.rows[0]?.data).not.toHaveProperty('door');
    parses(w.rows);
  });

  it('a key names the item; the app the gate judged is on the row', async () => {
    const w = world();
    await w.record({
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
    await w.record({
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
        await w.record({ ...pauseTooLow(KNOWN), action, refusal: ROLE_GATE_REFUSALS[rule] });
        expect(w.rows, `${action} ${rule}`).toHaveLength(1);
        parses(w.rows);
      }
    }
  });

  it('a refused read, a missing app or a partial view writes nothing', async () => {
    const w = world();
    for (const action of ['status', 'history', 'accessDecisions', 'replay', 'takeover', 'undo'] as const) {
      await w.record({ ...pauseTooLow(KNOWN), action });
    }
    await w.record({ ...pauseTooLow(KNOWN), refusal: ROLE_GATE_REFUSALS.noApp });
    await w.record({ ...pauseTooLow(KNOWN), refusal: ROLE_GATE_REFUSALS.someApps });
    expect(w.rows).toEqual([]);
    expect(ROLE_GATE_CHECKS['role-no-app']).toBeNull();
  });

  it('an item that does not exist or an app outside the configuration writes nothing (no role was read)', async () => {
    const w = world();
    await w.record({
      forgeId: KNOWN,
      action: 'kill',
      input: { key: 'NOPE-1' },
      door: 'cli',
      refusal: ROLE_GATE_REFUSALS.none,
      judged: { scope: 'app', role: null },
    });
    await w.record({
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
    await expect(w.record(pauseTooLow(KNOWN))).resolves.toBeUndefined();
    expect(w.errors).toEqual([
      {
        event: 'people.role_refusal_log_failed',
        fields: { action: 'pause', rule: 'role-too-low', error: 'Error' },
      },
    ]);
  });
});

describe('the throttle: at most one row per person per minute (a refused account cannot flood the list)', () => {
  it('a failed write gives the slot back: the next refusal within the window writes its row', async () => {
    let fail = true;
    const w = world({
      throttle: createRefusalThrottle({ now: () => 0 }),
      append: async () => {
        if (fail) throw new Error('db down');
      },
    });
    await w.record(pauseTooLow(KNOWN));
    expect(w.rows).toEqual([]);
    expect(w.errors).toHaveLength(1);
    fail = false;
    await w.record(pauseTooLow(KNOWN));
    expect(w.rows).toHaveLength(1);
    await w.record(pauseTooLow(KNOWN));
    expect(w.rows).toHaveLength(1);
  });

  it('a second refusal within the window writes nothing; another person, or after the window, does', async () => {
    let t = 1_000_000;
    const w = world({ throttle: createRefusalThrottle({ now: () => t }) });
    await w.record(pauseTooLow(KNOWN));
    await w.record(pauseTooLow(KNOWN));
    await w.record({ ...pauseTooLow(KNOWN), action: 'resume' });
    expect(w.rows).toHaveLength(1);
    await w.record({ ...pauseTooLow(STRANGER), refusal: ROLE_GATE_REFUSALS.none });
    expect(w.rows).toHaveLength(2);
    t += REFUSAL_ROW_WINDOW_MS - 1;
    await w.record(pauseTooLow(KNOWN));
    expect(w.rows).toHaveLength(2);
    t += 1;
    await w.record(pauseTooLow(KNOWN));
    expect(w.rows).toHaveLength(3);
    parses(w.rows);
  });

  it('a call that writes no row takes no slot', async () => {
    const w = world({ throttle: createRefusalThrottle({ now: () => 0 }) });
    await w.record({ ...pauseTooLow(KNOWN), action: 'status' });
    await w.record({ ...pauseTooLow(KNOWN), refusal: ROLE_GATE_REFUSALS.noApp });
    await w.record({ ...pauseTooLow(KNOWN), action: 'kill', input: { key: 'NOPE-1' } });
    expect(w.rows).toEqual([]);
    await w.record(pauseTooLow(KNOWN));
    expect(w.rows).toHaveLength(1);
  });

  it('concurrent refusals by one person: one row', async () => {
    const w = world({ throttle: createRefusalThrottle({ now: () => 0 }) });
    await Promise.all(Array.from({ length: 20 }, () => w.record(pauseTooLow(KNOWN))));
    expect(w.rows).toHaveLength(1);
  });

  it('it remembers at most `max` people; expired ones are dropped first, and past that rows are dropped', () => {
    let t = 0;
    const th = createRefusalThrottle({ max: 2, windowMs: 10, now: () => t });
    expect(th.take(1)).toBe(true);
    expect(th.take(2)).toBe(true);
    expect(th.take(3)).toBe(false);
    t = 10;
    expect(th.take(3)).toBe(true);
    expect(th.take(1)).toBe(true);
  });
});

describe('the real gate’s refusals, fed to the recorder', () => {
  function realGate(roles: Record<string, GitHubRole | null>) {
    const deps: RoleGateDeps = {
      reader: {
        async roleFor(_forgeId, repo) {
          const r = roles[repo.name];
          return r === undefined || r === null ? { kind: 'none' } : { kind: 'role', role: r };
        },
      },
      apps: () => APPS,
      controlRepo: CONTROL,
      ownerId: OWNER,
      itemApp: async (key) => ITEMS[key]?.app ?? null,
      personId: async () => {
        throw new Error('no opaque ID is minted for a refusal');
      },
    };
    return createRoleGate(deps);
  }

  async function refuse(
    roles: Record<string, GitHubRole | null>,
    action: RoleGateRefused['action'],
    input: unknown,
  ): Promise<LogEntryInput[]> {
    const g = await realGate(roles).check(KNOWN, action, input);
    if (g.ok) throw new Error(`${action} passed`);
    const w = world();
    await w.record({ forgeId: KNOWN, action, input, door: 'cli', refusal: g.refusal, judged: g.judged });
    parses(w.rows);
    return w.rows;
  }

  it('an onboarding item (its app outside the configuration): no row, though the item exists', async () => {
    for (const action of ['retry', 'close', 'kill'] as const) {
      expect(await refuse({ control: 'write' }, action, { key: 'NEW-1' }), action).toEqual([]);
      expect(await refuse({ control: 'maintain' }, action, { key: 'NEW-1' }), action).toEqual([]);
    }
  });

  it('an item of a configured app: its row, with the app and the role on it', async () => {
    const rows = await refuse({ web: 'read' }, 'retry', { key: 'WEB-1' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      workItemId: ITEM_ID,
      data: { action: 'retry', check: 'level-too-low', access: { scope: 'app', app: 'web', role: 'read' } },
    });
  });

  it('`request` with its real input: a configured app is a row; a name outside the configuration is not', async () => {
    const rows = await refuse({ web: 'read' }, 'request', { app: 'web' });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.data).toMatchObject({ action: 'request', access: { app: 'web' } });
    expect(await refuse({ control: 'write' }, 'request', { app: 'not-an-app' })).toEqual([]);
  });

  it('`onboard` with its real input by a non-owner: the owner-only rule is stored as `level-too-low`', async () => {
    const rows = await refuse({ control: 'admin' }, 'onboard', {
      repo: { owner: 'acme', name: 'brand-new' },
      name: 'brand-new',
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.data).toMatchObject({
      action: 'onboard',
      check: 'level-too-low',
      access: { scope: 'control', role: null },
    });
  });
});
