// AU-11 (#18): named instances. `factory instances` lists every factory on this machine (the
// `default` install and each folder under ~/.config/asf/instances), its ports and whether its API
// port answers; `factory status` names the instance first when more than one exists. `--instance
// <name>` (or `ASF_INSTANCE`) picks the instance every other command talks to.
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_INSTANCE, INSTANCE_ENV, INSTANCES_DIR, instanceConfigDir, isInstanceName } from '@asf/api';
import { parse } from 'yaml';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { LocalFileError, localPath, readPrivateFile } from '../local-files.js';

export interface InstanceRow {
  name: string;
  /** The config folder, relative to home. */
  dir: string;
  /** From the instance's service.yaml; null before setup wrote it. */
  api: number | null;
  mcp: number | null;
  /** The Postgres socket number (from `postgres.url`); null when unknown. */
  pg: number | null;
  /** The service.yaml could not be read (its reason), or null. */
  problem: string | null;
}

/**
 * The instance a command names: `--instance`, else `ASF_INSTANCE`, else `default`. Refuses a bad
 * name, and an empty `--instance`. An empty `ASF_INSTANCE` is unset, as in poc.sh and the Slack door.
 */
export function pickInstance(flag: string | undefined, env: Readonly<Record<string, string | undefined>>): string {
  const name = flag ?? (env[INSTANCE_ENV] || DEFAULT_INSTANCE);
  if (!isInstanceName(name)) {
    throw new CliError(`${JSON.stringify(name.slice(0, 40))} is not an instance name (a-z, 0-9 and -, at most 16)`);
  }
  return name;
}

async function isDir(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);

/** The ports an instance's service.yaml names (setup writes them); nulls when it has none yet. */
export async function instancePorts(homeDir: string, name: string): Promise<InstanceRow> {
  const row: InstanceRow = { name, dir: instanceConfigDir(name), api: null, mcp: null, pg: null, problem: null };
  let text: string | null;
  try {
    text = await readPrivateFile(localPath(homeDir, 'serviceConfig', name));
  } catch (e) {
    row.problem = e instanceof LocalFileError ? e.message : 'service.yaml unreadable';
    return row;
  }
  if (text === null) return row;
  type Doc = { ports?: { api?: unknown; mcp?: unknown }; postgres?: { url?: unknown } } | null;
  let doc: Doc;
  try {
    doc = parse(text) as Doc;
  } catch {
    row.problem = 'service.yaml is not valid YAML';
    return row;
  }
  row.api = num(doc?.ports?.api);
  row.mcp = num(doc?.ports?.mcp);
  const url = doc?.postgres?.url;
  if (typeof url === 'string') {
    try {
      row.pg = num(Number(new URL(url).port || Number.NaN));
    } catch {
      row.pg = null;
    }
  }
  return row;
}

/** Every instance on this machine: `default` when its folder holds a setup, then the named ones. */
export async function listInstances(homeDir: string): Promise<InstanceRow[]> {
  const names: string[] = [];
  const base = join(homeDir, instanceConfigDir(DEFAULT_INSTANCE));
  if ((await exists(join(base, 'service.yaml'))) || (await isDir(join(base, 'setup')))) names.push(DEFAULT_INSTANCE);
  let entries: string[] = [];
  try {
    entries = (await readdir(join(homeDir, INSTANCES_DIR))).sort();
  } catch {
    entries = [];
  }
  for (const e of entries) {
    if (e !== DEFAULT_INSTANCE && isInstanceName(e) && (await isDir(join(homeDir, INSTANCES_DIR, e)))) names.push(e);
  }
  const rows: InstanceRow[] = [];
  for (const n of names) rows.push(await instancePorts(homeDir, n));
  return rows;
}

const cell = (v: number | null): string => (v === null ? '-' : String(v));

/** `factory instances`: one line per instance, the current one marked `*`. */
export async function instancesCommand(deps: CliDeps, o: { json?: boolean }): Promise<ExitCode> {
  const rows = await listInstances(deps.homeDir);
  const current = deps.instance ?? DEFAULT_INSTANCE;
  const withState = await Promise.all(
    rows.map(async (r) => ({
      ...r,
      current: r.name === current,
      running: r.api !== null && deps.probePort ? await deps.probePort(r.api) : null,
    })),
  );
  if (o.json) {
    deps.io.out(JSON.stringify(withState, null, 2));
    return EXIT.ok;
  }
  if (withState.length === 0) {
    deps.io.out('No factory instance on this machine: run scripts/poc-setup.sh (add --instance <name> for another).');
    return EXIT.ok;
  }
  const width = Math.max(8, ...withState.map((r) => r.name.length));
  deps.io.out(`  ${'instance'.padEnd(width)}  api    mcp    pg     state    config`);
  for (const r of withState) {
    const state = r.problem
      ? 'broken'
      : r.api === null
        ? 'no-config'
        : r.running === null
          ? '?'
          : r.running
            ? 'running'
            : 'stopped';
    deps.io.out(
      `${r.current ? '*' : ' '} ${r.name.padEnd(width)}  ${cell(r.api).padEnd(5)}  ${cell(r.mcp).padEnd(5)}  ${cell(r.pg).padEnd(5)}  ${state.padEnd(7)}  ~/${r.dir}${r.problem ? ` (${r.problem})` : ''}`,
    );
  }
  return EXIT.ok;
}

/**
 * The line `factory status` prints first, or null: only when this is a named instance or another
 * instance exists, so a single default install prints exactly what it did before AU-11.
 */
export async function instanceStatusLine(deps: CliDeps): Promise<string | null> {
  const current = deps.instance ?? DEFAULT_INSTANCE;
  if (current === DEFAULT_INSTANCE && !(await isDir(join(deps.homeDir, INSTANCES_DIR)))) return null;
  const r = await instancePorts(deps.homeDir, current);
  return `instance       ${current} (api ${cell(r.api)}, mcp ${cell(r.mcp)}, pg ${cell(r.pg)}; ~/${r.dir})`;
}
