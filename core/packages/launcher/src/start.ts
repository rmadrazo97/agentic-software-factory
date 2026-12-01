// `factory start <key> --agent claude` (plan §10, attended slice; attended lane; model access).
// A local launcher, not a service action: it reads the API, never writes it, and never stops,
// resumes or writes to a run (attended-lane invariant 1).
import {
  ACTIVE_RUN_STATES,
  type ActionOutput,
  ApiError,
  CLAUDE_CLEAR_LIST,
  DEFAULT_PORTS,
  deriveSessionToken,
  LOOPBACK_HOST,
  MCP_PATH,
  type RunState,
  SESSION_TOKEN_MAX_MS,
  terminalLine,
  WorkItemKeySchema,
} from '@asf/api';
import { childEnv, claudeArgs, resolveAgentBinary, runInteractive, writeSessionFiles } from './claude.js';
import { makeGit } from './git.js';
import {
  DEFAULT_SESSION_TTL_MS,
  LAUNCHER_AGENTS,
  type LauncherAgent,
  OWN_COUNT_WARNING,
  type StartDeps,
  type StartOptions,
  type StartOutcome,
  StartRefused,
} from './types.js';
import { prepareWorktree, TAKEOVER_NOTE } from './worktree.js';

type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;

const LOOPBACK_NAMES = new Set([LOOPBACK_HOST, 'localhost', '[::1]']);

export function defaultMcpUrl(): string {
  return `http://${LOOPBACK_HOST}:${DEFAULT_PORTS.mcp}${MCP_PATH}`;
}

function checkMcpUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new StartRefused('bad-mcp-url', 'the MCP door URL is not a URL');
  }
  if (u.protocol !== 'http:' || !LOOPBACK_NAMES.has(u.hostname) || u.username || u.password || u.search) {
    throw new StartRefused('bad-mcp-url', 'the MCP door URL must be plain http on loopback');
  }
  return u.toString();
}

function isAgent(a: string): a is LauncherAgent {
  return (LAUNCHER_AGENTS as readonly string[]).includes(a);
}

async function readItem(deps: StartDeps, key: string): Promise<ItemStatus> {
  let s: ActionOutput<'status'>;
  try {
    s = await deps.api.status({ key });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'not-found') throw new StartRefused('no-item', `no item ${key}`);
    const why = e instanceof ApiError ? `${e.code}: ${e.message}` : 'the service did not answer';
    throw new StartRefused(
      'service-unavailable',
      `cannot read ${key} from the service (${why}); no item check, no start`,
    );
  }
  if (s.kind !== 'item') throw new StartRefused('service-unavailable', `the service answered no item for ${key}`);
  return s;
}

/** Steps 1 and 2: an accepted brief, and no live run (which the launcher never stops). */
export function checkItem(key: string, s: ItemStatus): void {
  if (s.brief?.status !== 'accepted') {
    throw new StartRefused('no-accepted-brief', `${key} has no accepted brief; accept it first: factory accept ${key}`);
  }
  const live = (state: RunState | null | undefined): boolean => !!state && ACTIVE_RUN_STATES.includes(state);
  const runState = s.run?.state ?? s.item.runState;
  if (live(s.run?.state) || live(s.item.runState)) {
    throw new StartRefused(
      'live-run',
      `${key} has a run that is ${runState}; factory start stops nothing. End it first with: factory kill ${key}`,
    );
  }
}

async function openSessionCount(deps: StartDeps): Promise<number | null> {
  try {
    const n = await deps.api.needsYou({});
    return n.forgeUnavailable ? null : n.openSessionPrs;
  } catch {
    return null;
  }
}

async function run(opts: StartOptions, deps: StartDeps): Promise<StartOutcome> {
  const { out } = deps;
  if (!isAgent(opts.agent)) {
    throw new StartRefused('unsupported-agent', `v0.1 opens --agent ${LAUNCHER_AGENTS.join('|')} only`);
  }
  if (opts.reviewed !== undefined) throw new StartRefused('takeover-v0.2', `--reviewed: ${TAKEOVER_NOTE}`);
  if (!WorkItemKeySchema.safeParse(opts.key).success) {
    throw new StartRefused('no-item', 'a work item key looks like ASF-12');
  }
  const key = opts.key;
  const mcpUrl = checkMcpUrl(deps.mcpUrl ?? defaultMcpUrl());
  const ttl = deps.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
  if (!(ttl > 0 && ttl <= SESSION_TOKEN_MAX_MS)) throw new RangeError('session token lifetime must be within 8 hours');
  if (deps.kitText.trim() === '') throw new RangeError('kit start text is empty');

  const item = await readItem(deps, key);
  checkItem(key, item);

  let config: ActionOutput<'config'>;
  try {
    config = await deps.api.config({});
  } catch {
    throw new StartRefused('service-unavailable', 'cannot read the applied configuration from the service');
  }
  const app = config.apps.find((a) => a.name === item.item.app);
  if (!app) throw new StartRefused('unknown-app', `${key}'s app ${item.item.app} is not in the applied configuration`);

  // Everything that can refuse without side effects comes before the worktree is made.
  const binary = resolveAgentBinary(opts.agent, deps.env.PATH);
  const { env, cleared } = childEnv(deps.env);

  const wt = await prepareWorktree({ git: makeGit(deps.env), cwd: deps.cwd, repo: app.repo, key, out });

  // The title is model output from untrusted request text: escape it before the terminal (review M3).
  out(`${key} · ${terminalLine(item.brief?.title ?? '')}`);
  out(
    `${wt.created ? 'Created' : 'Reusing'} worktree ${terminalLine(wt.path)} on ${terminalLine(wt.branch)} (from ${terminalLine(wt.defaultBranch)})`,
  );
  if (item.run?.branch) out(`Run branch ${terminalLine(item.run.branch)} is not opened: ${TAKEOVER_NOTE}.`);
  const count = await openSessionCount(deps);
  const lane = config.lanes?.attended?.maxOpenPRs;
  const laneText = lane === undefined ? '' : ` (session lane maxOpenPRs: ${lane}, applied at review from v0.2)`;
  if (count === null) out(`Your open session pull requests: unknown, the forge could not be read${laneText}`);
  else {
    out(`Your open session pull requests: ${count}${laneText}`);
    if (count >= OWN_COUNT_WARNING) out(`warning: ${count} session pull requests are already open and wait for review`);
  }
  out(
    `Cleared from ${opts.agent}'s environment: ${CLAUDE_CLEAR_LIST.join(', ')}` +
      (cleared.length ? ` (set here: ${cleared.join(', ')})` : ' (none was set)'),
  );
  out('An apiKeyHelper setting also outranks your login: check /status in the session.');
  out('The brief arrives from the factory MCP tool get_step_input; it is in no prompt, argument or file.');

  const now = deps.now();
  const token = deriveSessionToken({ apiToken: deps.apiToken, key, now, expiresAt: new Date(now.getTime() + ttl) });
  const files = writeSessionFiles({
    ...(deps.tmpDir ? { tmpDir: deps.tmpDir } : {}),
    mcpUrl,
    token,
    kitText: deps.kitText,
  });
  try {
    const r = await runInteractive({
      binary,
      args: claudeArgs({ mcpConfig: files.mcpConfig, kit: files.kit }),
      cwd: wt.path,
      env,
    });
    return { ok: true, worktree: wt.path, branch: wt.branch, created: wt.created, ...r };
  } finally {
    files.remove();
  }
}

/** Runs `factory start`. Refusals come back as `{ ok: false }`; anything else is a bug and throws. */
export async function factoryStart(opts: StartOptions, deps: StartDeps): Promise<StartOutcome> {
  try {
    return await run(opts, deps);
  } catch (e) {
    if (e instanceof StartRefused) return { ok: false, code: e.code, message: e.message };
    throw e;
  }
}
