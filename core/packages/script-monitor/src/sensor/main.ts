// The sensor's entry point, bundled into `packs/security/templates/ci/script-monitor/monitor.mjs`.
// The workflow runs `node .github/script-monitor/monitor.mjs` from the protected branch's checkout.
// Exit 0: compared (issues may have been opened). Exit 1: a configuration or forge error; the job
// is red, which is the person's signal (a dead schedule is silent: the sheet names who checks it).
import { appendFile, lstat, readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { FetchLike } from './fetch.js';
import { type Forge, githubForge } from './forge.js';
import { type Inventory, InventoryError, parseInventory } from './inventory.js';
import { INVENTORY_FILE, MONITOR_DIR } from './layout.js';
import { type MonitorReport, runMonitor } from './monitor.js';

/** A repo file the sensor reads (inventory, baselines) is small; a bigger one is refused. */
const REPO_FILE_MAX = 1024 * 1024;
const RUN_ID_RE = /^[0-9]{1,20}$/;
/** TRG refuses hook secrets shorter than this; the sensor checks first, so a short one fails here. */
const SECRET_MIN_BYTES = 32;

export interface MainDeps {
  fetch: FetchLike;
  now: () => Date;
  log: (line: string) => void;
  /** Overrides the GitHub forge (tests). */
  forge?: Forge;
}

/** Reads `path` (repo-relative, built from inventory IDs) under `workspace`: a regular file, no link. */
export function repoReader(workspace: string): (path: string) => Promise<Uint8Array | null> {
  const root = resolve(workspace);
  return async (path) => {
    const full = resolve(root, path);
    const rel = relative(root, full);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new Error('path outside the checkout');
    let st: Awaited<ReturnType<typeof lstat>>;
    try {
      st = await lstat(full);
    } catch {
      return null;
    }
    if (!st.isFile() || st.size > REPO_FILE_MAX) throw new Error(`${path}: not a small regular file`);
    return new Uint8Array(await readFile(full));
  };
}

export function summaryMarkdown(report: MonitorReport): string {
  const short = (h: string | null) => (h === null ? '-' : h.slice(0, 12));
  const rows = report.items.map(
    (i) =>
      `| ${i.kind} | ${i.id} | ${i.state} | ${short(i.oldHash)} | ${short(i.newHash)} | ${i.pr === null ? '-' : `#${i.pr}`} | ${i.alert ?? '-'} |`,
  );
  return [
    '## Script monitor',
    '',
    '| Kind | ID | State | Old | New | Pull request | Alert |',
    '|---|---|---|---|---|---|---|',
    ...rows,
    '',
    `Issues opened: ${report.issuesOpened.length}. Alerts sent: ${report.alertsSent.length}. Errors: ${report.errors.length}.`,
    '',
  ].join('\n');
}

export async function main(env: NodeJS.ProcessEnv, deps: MainDeps): Promise<number> {
  const workspace = env.GITHUB_WORKSPACE ?? process.cwd();
  const read = repoReader(workspace);
  let inv: Inventory;
  try {
    const bytes = await read(join(MONITOR_DIR, INVENTORY_FILE));
    if (bytes === null) throw new InventoryError(`${MONITOR_DIR}/${INVENTORY_FILE} is missing`);
    inv = parseInventory(bytes);
  } catch (e) {
    deps.log(`script-monitor: ${e instanceof InventoryError ? e.message : 'the inventory could not be read'}`);
    return 1;
  }
  const runId = env.GITHUB_RUN_ID ?? '';
  if (!RUN_ID_RE.test(runId)) {
    deps.log('script-monitor: GITHUB_RUN_ID is not a run number');
    return 1;
  }
  let secret: Uint8Array | null = null;
  if (inv.factory !== null) {
    const s = env.ASF_ALERT_SECRET ?? '';
    if (Buffer.byteLength(s, 'utf8') < SECRET_MIN_BYTES) {
      deps.log(
        `script-monitor: the inventory names a factory, but ASF_ALERT_SECRET is missing or under ${SECRET_MIN_BYTES} bytes`,
      );
      return 1;
    }
    secret = new Uint8Array(Buffer.from(s, 'utf8'));
  }
  let forge: Forge;
  try {
    forge =
      deps.forge ??
      githubForge(deps.fetch, {
        api: env.GITHUB_API_URL ?? 'https://api.github.com',
        repo: env.GITHUB_REPOSITORY ?? '',
        base: env.BASE_BRANCH ?? '',
        token: env.GITHUB_TOKEN ?? '',
        timeoutMs: inv.timeoutMs,
      });
  } catch (e) {
    deps.log(`script-monitor: ${(e as Error).message}`);
    return 1;
  }
  const report = await runMonitor(inv, {
    fetch: deps.fetch,
    forge,
    readRepoFile: read,
    now: deps.now,
    runId,
    alertSecret: secret,
  });
  const summary = summaryMarkdown(report);
  deps.log(summary);
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, summary);
  for (const e of report.errors) deps.log(`script-monitor: ${e}`);
  return report.errors.length === 0 ? 0 : 1;
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main(process.env, {
    fetch: (url, init) => globalThis.fetch(url, init),
    now: () => new Date(),
    log: (line) => console.log(line),
  }).then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      console.log('script-monitor: failed');
      process.exitCode = 1;
    },
  );
}
