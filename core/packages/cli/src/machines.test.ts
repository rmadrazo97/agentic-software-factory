// `factory machines`: one line per machine with its role, state and size, a workspace's reported
// usage or "not reported", a CI clone's age, the reason in words when the list is empty, --json as
// served, and a plain line when the service is too old to serve the action.
import type { Machine, MachinesOutput } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTestEnv, type TestEnv } from './testing/env.js';

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

const GIB = 1024 ** 3;
const isolation = { plain: true, hostMounts: 0, hostLoopback: true, portForwardsBlocked: true };
const ws: Machine = {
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
  memoryBytes: 4 * GIB,
  diskBytes: 20 * GIB,
  os: 'Example Linux 1 \u001b[31m',
  memoryUsedBytes: 1.5 * GIB,
  diskUsedBytes: 5 * GIB,
  uptimeSeconds: 2 * 3600 + 5 * 60,
  createdAt: null,
  isolation,
};
const OUT: MachinesOutput = {
  at: '2026-01-01T00:13:00.000Z',
  source: 'lima',
  reason: null,
  machines: [
    ws,
    {
      ...ws,
      id: 'asf-2',
      slot: 2,
      state: 'stopped',
      os: null,
      memoryUsedBytes: null,
      diskUsedBytes: null,
      uptimeSeconds: null,
    },
    { ...ws, id: 'asf-ci-base', role: 'ci-template', slot: null, os: null, state: 'stopped', cpus: null },
    {
      ...ws,
      id: 'asf-ci-1-1767225600',
      role: 'ci-runner',
      slot: null,
      ciSlot: 1,
      os: null,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ],
};

describe('factory machines', () => {
  it('prints one line per machine: role, state, size, usage or "not reported", a clone age', async () => {
    t.server.onOptional('machines', () => OUT);
    expect(await t.run('machines')).toBe(0);
    const out = t.stdout();
    expect(out).toContain(
      'asf                  workspace, slot 1 · running · 2 CPU, 4.0 GiB memory, 20 GiB disk · Example Linux 1',
    );
    expect(out).toContain('memory used 1.5 GiB of 4.0 GiB · disk used 5.0 GiB of 20 GiB · up 2h 5m');
    expect(out).toContain(
      'asf-2                workspace, slot 2 · stopped · 2 CPU, 4.0 GiB memory, 20 GiB disk · OS not reported · memory used not reported · disk used not reported · up not reported',
    );
    expect(out).toContain('asf-ci-base          CI template · stopped · 4.0 GiB memory, 20 GiB disk');
    expect(out).toContain(
      'asf-ci-1-1767225600  CI runner, ci slot 1 · running · 2 CPU, 4.0 GiB memory, 20 GiB disk · created 13m ago',
    );
    expect(out).not.toContain('\u001b');
    expect(out).not.toContain('slot runners do not answer');
  });

  it('says when no workspace reported its usage', async () => {
    const quiet = OUT.machines.map((m) => ({ ...m, os: null, uptimeSeconds: null }));
    t.server.onOptional('machines', () => ({ ...OUT, machines: quiet }));
    expect(await t.run('machines')).toBe(0);
    expect(t.stdout()).toContain('Workspace usage is not reported');
  });

  it('an empty list gives the reason in words', async () => {
    t.server.onOptional('machines', () => ({ ...OUT, source: null, reason: 'not-local', machines: [] }));
    expect(await t.run('machines')).toBe(0);
    expect(t.stdout()).toContain('No machines: the sandbox is not the local Lima VM');
    t.server.onOptional('machines', () => ({ ...OUT, source: null, reason: 'no-lima', machines: [] }));
    expect(await t.run('machines')).toBe(0);
    expect(t.stdout()).toContain('No machines: limactl was not found');
  });

  it('--json prints the answer as it is', async () => {
    t.server.onOptional('machines', () => OUT);
    expect(await t.run('machines', '--json')).toBe(0);
    expect(JSON.parse(t.stdout())).toEqual(OUT);
  });

  it('an older service: says it does not serve the machines list yet', async () => {
    expect(await t.run('machines')).not.toBe(0);
    expect(t.stderr()).toContain('does not serve the machines list yet');
  });
});
