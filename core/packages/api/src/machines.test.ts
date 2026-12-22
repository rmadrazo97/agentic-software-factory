import { describe, expect, it } from 'vitest';
import { ACTION_NAMES, MCP_SESSION_ACTION_NAMES, OPTIONAL_ACTIONS } from './actions.js';
import { MACHINES_LIMITS, MachineSchema, MachinesInputSchema, MachinesOutputSchema } from './machines.js';

const isolation = { plain: true, hostMounts: 0, hostLoopback: true, portForwardsBlocked: true };
const workspace = {
  id: 'asf',
  role: 'workspace',
  slot: 1,
  ciSlot: null,
  kind: 'lima-vm',
  host: 'this-machine',
  state: 'running',
  arch: 'aarch64',
  vmType: 'vz',
  limaVersion: '9.9.9',
  cpus: 2,
  memoryBytes: 2 * 1024 ** 3,
  diskBytes: 20 * 1024 ** 3,
  os: 'Example Linux 1',
  memoryUsedBytes: 1024 ** 3,
  diskUsedBytes: 5 * 1024 ** 3,
  uptimeSeconds: 3600,
  createdAt: null,
  isolation,
};
const clone = {
  ...workspace,
  id: 'asf-ci-1-1700000000',
  role: 'ci-runner',
  slot: null,
  ciSlot: 1,
  os: null,
  memoryUsedBytes: null,
  diskUsedBytes: null,
  uptimeSeconds: null,
  createdAt: '2023-11-14T22:13:20.000Z',
  isolation: { plain: false, hostMounts: 0, hostLoopback: false, portForwardsBlocked: true },
};
const ok = { at: '2026-12-20T10:00:00.000Z', source: 'lima', reason: null, machines: [workspace, clone] };

describe('the machines action', () => {
  it('is an optional read on the cli and console doors only: no MCP tool, no session, no chat', () => {
    const a = OPTIONAL_ACTIONS.machines;
    expect([...a.doors].sort()).toEqual(['cli', 'cli-https', 'console']);
    expect(a.mcpTool).toBeNull();
    expect(a.mutates).toBe(false);
    expect(a.path).toBe('/v1/machines');
    expect(ACTION_NAMES as readonly string[]).not.toContain('machines');
    expect(MCP_SESSION_ACTION_NAMES as readonly string[]).not.toContain('machines');
  });

  it('input: nothing at all', () => {
    expect(MachinesInputSchema.safeParse({}).success).toBe(true);
    expect(MachinesInputSchema.safeParse({ app: 'shop' }).success).toBe(false);
  });

  it('output: the contract shape; a reason with no machines; nulls everywhere a value is not reported', () => {
    expect(MachinesOutputSchema.safeParse(ok).success).toBe(true);
    const out = (o: Record<string, unknown>) => MachinesOutputSchema.safeParse({ ...ok, ...o }).success;
    expect(out({ source: null, reason: 'not-local', machines: [] })).toBe(true);
    expect(out({ source: null, reason: 'no-lima', machines: [] })).toBe(true);
    expect(out({ source: null, reason: 'failed', machines: [] })).toBe(true);
    expect(out({ reason: 'gone' })).toBe(false);
    expect(out({ source: 'ssh' })).toBe(false);
    expect(out({ extra: 1 })).toBe(false);
    expect(out({ at: 'today' })).toBe(false);
    expect(out({ machines: Array.from({ length: MACHINES_LIMITS.machines }, () => workspace) })).toBe(true);
    expect(out({ machines: Array.from({ length: MACHINES_LIMITS.machines + 1 }, () => workspace) })).toBe(false);
    const nulls = {
      ...workspace,
      slot: null,
      arch: null,
      vmType: null,
      limaVersion: null,
      cpus: null,
      memoryBytes: null,
      diskBytes: null,
      os: null,
      memoryUsedBytes: null,
      diskUsedBytes: null,
      uptimeSeconds: null,
      isolation: { plain: null, hostMounts: null, hostLoopback: null, portForwardsBlocked: null },
    };
    expect(MachineSchema.safeParse(nulls).success).toBe(true);
  });

  it('a machine: the id is a VM name only; closed sets hold; caps hold', () => {
    const m = (o: Record<string, unknown>) => MachineSchema.safeParse({ ...workspace, ...o }).success;
    expect(m({ id: 'asf-ci-base' })).toBe(true);
    expect(m({ id: '' })).toBe(false);
    expect(m({ id: '../x' })).toBe(false);
    expect(m({ id: 'a/b' })).toBe(false);
    expect(m({ id: '-x' })).toBe(false);
    expect(m({ id: 'a'.repeat(MACHINES_LIMITS.id + 1) })).toBe(false);
    expect(m({ role: 'server' })).toBe(false);
    expect(m({ kind: 'raspberry-pi' })).toBe(false);
    expect(m({ host: 'elsewhere' })).toBe(false);
    expect(m({ state: 'Running' })).toBe(false);
    expect(m({ state: 'other' })).toBe(true);
    expect(m({ slot: 0 })).toBe(false);
    expect(m({ slot: 5 })).toBe(false);
    expect(m({ cpus: -1 })).toBe(false);
    expect(m({ memoryBytes: 1.5 })).toBe(false);
    expect(m({ os: 'x'.repeat(MACHINES_LIMITS.text + 1) })).toBe(false);
    expect(m({ createdAt: 'yesterday' })).toBe(false);
    expect(m({ isolation: { ...isolation, hostMounts: -1 } })).toBe(false);
    expect(m({ isolation: { ...isolation, paths: ['/x'] } })).toBe(false);
    expect(m({ dir: '/x' })).toBe(false);
  });
});
