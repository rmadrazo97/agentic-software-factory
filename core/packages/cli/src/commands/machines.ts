// `factory machines`: the machines screen on the command line. One line per machine (the workspace
// slot VMs, then ci-local's template and runner clones) with its state, size and, for a workspace,
// what its runner reported; `--json` prints the answer as it is. When the list is empty the reason
// is said in words. Reads the optional `machines` action; an older service that does not serve it
// says so. A value the factory did not read is "not reported", never a guess.
import { type ApiClient, ApiError, type Machine, type MachinesOutput, type MachinesReason } from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line } from '../render.js';

const OLDER = 'this factory does not serve the machines list yet (an older service): update it to see the machines';

const REASON: Record<MachinesReason, string> = {
  'not-local': 'the sandbox is not the local Lima VM, so there are no local machines to list',
  'no-lima': 'limactl was not found on this machine',
  failed: 'limactl list failed, timed out or said too much',
};

const GIB = 1024 ** 3;
const size = (b: number): string => (b >= 10 * GIB ? `${Math.round(b / GIB)} GiB` : `${(b / GIB).toFixed(1)} GiB`);

const ago = (s: number): string => {
  if (s < 60) return `${Math.max(0, Math.floor(s))}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d`;
};

function roleText(m: Machine): string {
  if (m.role === 'workspace') return `workspace, slot ${m.slot ?? '?'}`;
  if (m.role === 'ci-template') return 'CI template';
  return `CI runner${m.ciSlot === null ? '' : `, ci slot ${m.ciSlot}`}`;
}

function sizeText(m: Machine): string {
  const parts = [
    m.cpus === null ? null : `${m.cpus} CPU`,
    m.memoryBytes === null ? null : `${size(m.memoryBytes)} memory`,
    m.diskBytes === null ? null : `${size(m.diskBytes)} disk`,
  ].filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join(', ') : 'size not reported';
}

function usageText(m: Machine, at: number): string {
  if (m.role === 'ci-runner') {
    if (m.createdAt === null) return '';
    return ` · created ${ago((at - Date.parse(m.createdAt)) / 1000)} ago`;
  }
  if (m.role !== 'workspace') return '';
  const used = (u: number | null, total: number | null) =>
    u === null ? 'not reported' : total === null ? size(u) : `${size(u)} of ${size(total)}`;
  return [
    ` · ${m.os === null ? 'OS not reported' : line(m.os)}`,
    `memory used ${used(m.memoryUsedBytes, m.memoryBytes)}`,
    `disk used ${used(m.diskUsedBytes, m.diskBytes)}`,
    `up ${m.uptimeSeconds === null ? 'not reported' : ago(m.uptimeSeconds)}`,
  ].join(' · ');
}

export function renderMachines(v: MachinesOutput): string {
  if (v.machines.length === 0) {
    return v.reason === null
      ? 'No machines: no workspace or CI runner VM was found.'
      : `No machines: ${REASON[v.reason]}.`;
  }
  const at = Date.parse(v.at);
  const width = Math.min(28, Math.max(0, ...v.machines.map((m) => m.id.length)));
  const out = v.machines.map((m) =>
    line(`${m.id.padEnd(width)}  ${roleText(m)} · ${m.state} · ${sizeText(m)}${usageText(m, at)}`),
  );
  const ws = v.machines.filter((m) => m.role === 'workspace');
  if (ws.length > 0 && ws.every((m) => m.os === null && m.uptimeSeconds === null)) {
    out.push('', 'Workspace usage is not reported: the slot runners do not answer the stats read yet.');
  }
  return out.join('\n');
}

export async function machinesCommand(deps: CliDeps, client: ApiClient, o: { json?: boolean }): Promise<ExitCode> {
  const call = client.machines;
  if (!call) throw new CliError('this client cannot read the machines');
  let v: MachinesOutput;
  try {
    v = await call({});
  } catch (e) {
    if (e instanceof ApiError && e.code === 'not-found') throw new CliError(OLDER);
    throw e;
  }
  deps.io.out(o.json ? JSON.stringify(v, null, 2) : renderMachines(v));
  return EXIT.ok;
}
