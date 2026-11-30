// Local commands (plan §10): `validate` (the service's own spec code), `start` (the launcher),
// `up` (start-up script), `logout` (drop the cached user token).
import { readFile, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { FACTORY_FILES, formatSpecProblem, type Repo } from '@asf/api';
import { repoFromRemote } from '../app.js';
import { connect } from '../connect.js';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line, renderFactoryStatus } from '../render.js';
import { mcpUrl } from '../service-config.js';
import { dropUserToken } from '../user-token.js';

/** The largest `.factory/` file `validate` reads. */
export const MAX_FACTORY_FILE_BYTES = 1024 * 1024;
/** Placeholder commit for a folder that is not a git repo (validation only; nothing is applied). */
const NO_COMMIT = '0'.repeat(40);

async function isDir(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function readFactoryFile(path: string): Promise<Buffer | null> {
  let st: Awaited<ReturnType<typeof stat>>;
  try {
    st = await stat(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new CliError(`cannot read ${path}`);
  }
  if (!st.isFile()) throw new CliError(`${path} is not a file`);
  if (st.size > MAX_FACTORY_FILE_BYTES) throw new CliError(`${path} is larger than ${MAX_FACTORY_FILE_BYTES} bytes`);
  return readFile(path);
}

/** `validate [path]`: `path` is a repo root holding `.factory/`, or the `.factory` folder itself. Exit 0 valid, 1 refused, 2 error. */
export async function validateCommand(deps: CliDeps, path: string | undefined): Promise<ExitCode> {
  let root = resolve(deps.cwd, path ?? '.');
  if (basename(root) === '.factory' && !(await isDir(join(root, '.factory')))) root = resolve(root, '..');
  if (!(await isDir(root))) throw new CliError(`${root} is not a folder`);

  const files = new Map<string, Buffer | null>();
  for (const f of FACTORY_FILES) files.set(f, await readFactoryFile(join(root, f)));
  const commit = (await deps.readHead(root)) ?? NO_COMMIT;
  const origin = await deps.readOrigin(root);
  const controlRepo: Repo = (origin ? repoFromRemote(origin) : null) ?? { owner: 'local', name: 'local' };

  const spec = await deps.loadSpec();
  const r = spec.load({ files, commit, controlRepo });
  if (r.ok) {
    const apps = Object.keys(r.config.apps);
    deps.io.out(
      `${root}: valid (${apps.length} app${apps.length === 1 ? '' : 's'}: ${apps.map(line).join(', ') || 'none'}; harness ${line(r.config.runner.harness.version)})`,
    );
    return EXIT.ok;
  }
  for (const p of r.problems) deps.io.out(line(formatSpecProblem(p)));
  deps.io.err(`${root}: refused, ${r.problems.length} problem${r.problems.length === 1 ? '' : 's'}`);
  return EXIT.refused;
}

/**
 * `start <key> --agent claude`: the local launcher (WP-8), not a service action. The launcher
 * checks the item (accepted brief, no live run), the folder and the branch; the CLI gives it the
 * read-only API client, the API token (the session-token HMAC key), the kit text and the MCP URL.
 */
export async function startCommand(
  deps: CliDeps,
  key: string,
  o: { agent: string; reviewed?: string },
): Promise<ExitCode> {
  const { client, apiToken } = await connect(deps);
  const kitText = await deps.loadSessionKit();
  const start = await deps.loadLauncher();
  const outcome = await start(
    { key, agent: o.agent, ...(o.reviewed ? { reviewed: o.reviewed } : {}) },
    {
      api: client,
      apiToken,
      kitText,
      mcpUrl: await mcpUrl(deps.homeDir),
      cwd: deps.cwd,
      env: deps.env,
      now: deps.now,
      out: deps.io.out,
    },
  );
  if (!outcome.ok) throw new CliError(`start refused (${outcome.code}): ${outcome.message}`, EXIT.refused);
  deps.io.out(`Session ended. Worktree ${outcome.worktree} on ${outcome.branch}.`);
  return outcome.exitCode === 0 ? EXIT.ok : EXIT.refused;
}

/** How long `up` waits for the service to answer after the start-up script. */
export const UP_WAIT_MS = 60_000;

export async function upCommand(deps: CliDeps, extra: readonly string[]): Promise<ExitCode> {
  const script = await deps.upScriptPath();
  if (!script) throw new CliError('the start-up script (scripts/poc.sh) was not found: run scripts/poc-setup.sh');
  const code = await deps.runScript(script, ['up', ...extra]);
  if (code !== 0) throw new CliError(`start-up failed (exit ${code})`);

  const { client, url } = await connect(deps);
  const deadline = deps.now().getTime() + UP_WAIT_MS;
  for (;;) {
    try {
      const s = await client.status({});
      if (s.kind === 'factory') {
        deps.io.out(renderFactoryStatus(s));
        return EXIT.ok;
      }
    } catch {
      // not answering yet
    }
    if (deps.now().getTime() >= deadline) throw new CliError(`the service did not answer at ${url}`);
    await deps.sleep(deps.pollMs);
  }
}

export async function logoutCommand(deps: CliDeps): Promise<ExitCode> {
  const dropped = await dropUserToken(deps.homeDir);
  deps.io.out(dropped ? 'Dropped the cached GitHub token.' : 'No cached GitHub token.');
  return EXIT.ok;
}
