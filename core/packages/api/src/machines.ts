// The machines screen (console `#app/<id>/machines` and `#machines`, CLI `factory machines`): the
// machines the factory uses, view only. One read-only optional action (`OPTIONAL_ACTIONS.machines`),
// on the `cli` and `console` doors only (no MCP tool, no session door, no Slack), as the pipeline's.
// - Today every machine is a Lima VM on this machine (`kind: 'lima-vm'`, `host: 'this-machine'`),
//   read from `limactl list --json` with an allow-list of fields. `kind` and `host` are carried so a
//   remote machine is one more value, not a new shape.
// - `workspace`: a sandbox slot VM, exactly the VMs the service's own config names (`vm.sshTarget`
//   and `vm.slots[]`); `ci-template` and `ci-runner`: ci-local's `asf-ci-base` and its per-job clones
//   (`asf-ci-<slot>-<10-digit epoch>`). Every other VM is dropped and never returned.
// - `os`, `memoryUsedBytes`, `diskUsedBytes`, `uptimeSeconds`: workspaces only, from the slot runner's
//   read-only `stats` verb; null when not measured (a CI VM, an older runner, a probe that failed).
// - `reason`: why `machines` is empty or partial. `not-local`: the sandbox is not the PoC VM (no Lima
//   here); `no-lima`: no `limactl`; `failed`: `limactl` failed, timed out or said too much.
// - Every string is length-capped and masked; an unknown or malformed value is null, never a throw.
import { z } from 'zod';

export const MACHINES_LIMITS = {
  /** Machines in one answer (the `limactl` lines read are capped at the same number). */
  machines: 64,
  /** A free-text field (`arch`, `vmType`, `limaVersion`, `os`). */
  text: 200,
  /** A machine id: a Lima instance name. */
  id: 64,
} as const;

export const MACHINE_ROLES = ['workspace', 'ci-runner', 'ci-template'] as const;
export type MachineRole = (typeof MACHINE_ROLES)[number];

/** `running` / `stopped` as Lima says `Running` / `Stopped`; `other` for anything else. */
export const MACHINE_STATES = ['running', 'stopped', 'other'] as const;
export type MachineState = (typeof MACHINE_STATES)[number];

export const MACHINES_REASONS = ['not-local', 'no-lima', 'failed'] as const;
export type MachinesReason = (typeof MACHINES_REASONS)[number];

const Text = z.string().max(MACHINES_LIMITS.text);
const Count = z.number().int().nonnegative();
const Bytes = z.number().int().nonnegative();

/** A Lima instance name, as `limactl` allows it: it goes into a door's route, so nothing else passes. */
export const MachineIdSchema = z
  .string()
  .min(1)
  .max(MACHINES_LIMITS.id)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);

export const MachinesInputSchema = z.object({}).strict();
export type MachinesInput = z.infer<typeof MachinesInputSchema>;

/**
 * What Lima's own config says of the VM's reach to this machine. `plain`: `config.plain`;
 * `hostMounts`: how many host folders are mounted (a count, never a path; an absent or empty list is
 * 0); `hostLoopback`: `config.networkOpts.hostLoopback` (the Lima setting only); `portForwardsBlocked`:
 * true when `plain` is true or a rule ignores every guest port. Null: not reported.
 */
export const MachineIsolationSchema = z
  .object({
    plain: z.boolean().nullable(),
    hostMounts: Count.nullable(),
    hostLoopback: z.boolean().nullable(),
    portForwardsBlocked: z.boolean().nullable(),
  })
  .strict();
export type MachineIsolation = z.infer<typeof MachineIsolationSchema>;

export const MachineSchema = z
  .object({
    id: MachineIdSchema,
    role: z.enum(MACHINE_ROLES),
    /** A workspace's sandbox slot (1..4); null for CI. */
    slot: z.number().int().min(1).max(4).nullable(),
    /** A CI clone's ci-local slot number; null otherwise. */
    ciSlot: z.number().int().min(0).max(999).nullable(),
    kind: z.literal('lima-vm'),
    host: z.literal('this-machine'),
    state: z.enum(MACHINE_STATES),
    arch: Text.nullable(),
    vmType: Text.nullable(),
    limaVersion: Text.nullable(),
    cpus: Count.nullable(),
    memoryBytes: Bytes.nullable(),
    diskBytes: Bytes.nullable(),
    /** Workspaces: the guest's `PRETTY_NAME`, from the stats verb. */
    os: Text.nullable(),
    memoryUsedBytes: Bytes.nullable(),
    diskUsedBytes: Bytes.nullable(),
    /** Workspaces: seconds since the guest booted, from the stats verb. */
    uptimeSeconds: Count.nullable(),
    /** CI clones: when ci-local made the clone (the epoch suffix of its name). */
    createdAt: z.iso.datetime().nullable(),
    isolation: MachineIsolationSchema,
  })
  .strict();
export type Machine = z.infer<typeof MachineSchema>;

export const MachinesOutputSchema = z
  .object({
    /** When the machines were read. */
    at: z.iso.datetime(),
    /** Where the list came from: `lima`, or null when it was not read (`reason`). */
    source: z.literal('lima').nullable(),
    reason: z.enum(MACHINES_REASONS).nullable(),
    machines: z.array(MachineSchema).max(MACHINES_LIMITS.machines),
  })
  .strict();
export type MachinesOutput = z.infer<typeof MachinesOutputSchema>;
