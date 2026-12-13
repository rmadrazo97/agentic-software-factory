// `factory start <key> --agent claude` (plan §10, attended slice; attended lane; model access).
// A local launcher, not a service action: it reads the API and never stops, resumes or writes
// to a run (attended-lane invariant 1); its one write is the takeover marker after a passed
// takeover check (`takeover`, a run-log row). v0.3 §3.6: the session's MCP config names the
// door's read-only `/session` endpoint and holds no token; the person signs in once.
import {
  ACTIVE_RUN_STATES,
  type ActionOutput,
  ApiError,
  CLAUDE_CLEAR_LIST,
  DEFAULT_PORTS,
  GET_STEP_INPUT_TOOL,
  LOOPBACK_HOST,
  MCP_PATH,
  MCP_SERVER_NAME,
  MCP_SESSION_PATH,
  type RunState,
  ShaSchema,
  terminalLine,
  WorkItemKeySchema,
} from '@asf/api';
import { childEnv, claudeArgs, resolveAgentBinary, runInteractive, writeSessionFiles } from './claude.js';
import { makeGit } from './git.js';
import { sameRepo } from './origin.js';
import {
  LAUNCHER_AGENTS,
  type LauncherAgent,
  OWN_COUNT_WARNING,
  type StartDeps,
  type StartOptions,
  type StartOutcome,
  StartRefused,
} from './types.js';
import { prepareWorktree } from './worktree.js';

type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;

const LOOPBACK_NAMES = new Set([LOOPBACK_HOST, 'localhost', '[::1]']);

export function defaultMcpUrl(): string {
  return `http://${LOOPBACK_HOST}:${DEFAULT_PORTS.mcp}${MCP_PATH}`;
}

/**
 * The URL the session's MCP config names: the door's origin (plain http on loopback, no
 * credentials or query) with the path always `MCP_SESSION_PATH`, whatever path `raw` had. The
 * `/session` endpoint lists only read-only tools (v0.3 §3.6, §13 call 1): the session may read
 * run-written text, so it must never be handed the door's full tool list at `/mcp`.
 */
export function sessionMcpUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new StartRefused('bad-mcp-url', 'the MCP door URL is not a URL');
  }
  if (u.protocol !== 'http:' || !LOOPBACK_NAMES.has(u.hostname) || u.username || u.password || u.search) {
    throw new StartRefused('bad-mcp-url', 'the MCP door URL must be plain http on loopback');
  }
  return new URL(MCP_SESSION_PATH, u.origin).toString();
}

type OAuthView = ActionOutput<'config'>['oauth'];

/** The sign-in hint (v0.3 §3.6): the config holds no token, so the person signs the agent in once. */
export function signInLines(oauth: OAuthView, key: string): string[] {
  if (oauth === null) {
    return [
      `warning: the factory's MCP door has no sign-in set up (service.yaml oauth), so this session cannot call ${GET_STEP_INPUT_TOOL}.`,
    ];
  }
  const at =
    oauth && URL.canParse(oauth.issuer)
      ? ` with ${terminalLine(new URL(oauth.issuer).host)}`
      : ' with your forge account';
  return [
    `The factory MCP server holds no token: sign in${at} once, in the session's /mcp menu (server ${MCP_SERVER_NAME}).`,
    `Its tools here are read-only. The agent reads the brief with ${GET_STEP_INPUT_TOOL} and key ${key}.`,
  ];
}

/** Records the passed takeover check; the marker's expiry (ISO), or null when the service refused it. */
async function recordTakeover(deps: StartDeps, key: string, runId: string): Promise<string | null> {
  try {
    const m = await deps.api.takeover({ key, runId });
    return m.runId === runId ? m.expiresAt : null;
  } catch {
    return null;
  }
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

interface SessionCount {
  /** Ready session pull requests in the item's app's lane (held or waiting); drafts are not counted. */
  open: number;
  /** Ready session pull requests of the item's app waiting for a review slot; null: unknown. */
  waiting: number | null;
  max: number | null;
}

async function sessionCount(deps: StartDeps, app: string): Promise<SessionCount | null> {
  try {
    const n = await deps.api.needsYou({});
    if (n.forgeUnavailable) return null;
    const lane = n.sessionLane?.find((l) => l.app === app);
    // Review nit: `openSessionPrs` counts drafts and every app; the lane counts only ready pull
    // requests of this app. It is used only when the service sends no lane.
    return {
      open: lane ? lane.held + lane.waiting : n.openSessionPrs,
      waiting: lane?.waiting ?? null,
      max: lane?.max ?? null,
    };
  } catch {
    return null;
  }
}

/** The count print (v0.2 §1): every start, warning from `OWN_COUNT_WARNING`. */
export function sessionCountLines(c: SessionCount | null): string[] {
  if (c === null) return ['Your unreviewed session pull requests: unknown, the forge could not be read'];
  const waiting = c.waiting === null ? 'unknown' : String(c.waiting);
  const lane = c.max === null ? '' : ` (review slots: ${c.max})`;
  const lines = [`Your unreviewed session pull requests: ${c.open} · waiting for a slot: ${waiting}${lane}`];
  if (c.open >= OWN_COUNT_WARNING) {
    lines.push(`warning: ${c.open} session pull requests are already open and wait for review`);
  }
  return lines;
}

/** `--reviewed` takes a full commit SHA only: an abbreviation could name another object. */
function parseReviewed(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const sha = raw.trim().toLowerCase();
  if (!ShaSchema.safeParse(sha).success) {
    throw new StartRefused(
      'bad-reviewed',
      '--reviewed takes the full commit SHA (40 hex characters) the check printed',
    );
  }
  return sha;
}

async function run(opts: StartOptions, deps: StartDeps): Promise<StartOutcome> {
  const { out } = deps;
  if (!isAgent(opts.agent)) {
    throw new StartRefused('unsupported-agent', `factory start opens --agent ${LAUNCHER_AGENTS.join('|')} only`);
  }
  const reviewed = parseReviewed(opts.reviewed);
  if (!WorkItemKeySchema.safeParse(opts.key).success) {
    throw new StartRefused('no-item', 'a work item key looks like ASF-12');
  }
  const key = opts.key;
  const mcpUrl = sessionMcpUrl(deps.mcpUrl ?? defaultMcpUrl());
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

  const run = item.run;
  const wt = await prepareWorktree({
    git: makeGit(deps.env),
    cwd: deps.cwd,
    repo: app.repo,
    key,
    out,
    ...(run ? { run: { branch: run.branch, state: run.state, headSha: run.headSha, prNumber: run.prNumber } } : {}),
    ...(reviewed !== undefined ? { reviewed } : {}),
    appRoots: config.apps.filter((a) => sameRepo(a.repo, app.repo)).flatMap((a) => a.path ?? []),
  });

  // The title is model output from untrusted request text: escape it before the terminal (review M3).
  out(`${key} · ${terminalLine(item.brief?.title ?? '')}`);
  const from =
    wt.from === 'takeover'
      ? `run commit ${wt.commit ?? ''}`
      : wt.from === 'session'
        ? `existing ${terminalLine(wt.branch)}`
        : terminalLine(wt.defaultBranch);
  out(
    `${wt.created ? 'Created' : 'Reusing'} worktree ${terminalLine(wt.path)} on ${terminalLine(wt.branch)} (from ${from})`,
  );
  for (const line of sessionCountLines(await sessionCount(deps, app.name))) out(line);
  out(
    `Cleared from ${opts.agent}'s environment: ${CLAUDE_CLEAR_LIST.join(', ')}` +
      (cleared.length ? ` (set here: ${cleared.join(', ')})` : ' (none was set)'),
  );
  out('An apiKeyHelper setting also outranks your login: check /status in the session.');
  out(`The brief arrives from the factory MCP tool ${GET_STEP_INPUT_TOOL}; it is in no prompt, argument or file.`);
  for (const line of signInLines(config.oauth, key)) out(line);

  const takeover = wt.from === 'takeover';
  if (takeover) {
    out('Project settings (.claude/settings*.json) are not loaded in this session (--setting-sources user):');
    out('  their hooks, status line and helpers would run files this run wrote. Read the diff before you load them.');
  }
  if (item.item.state === 'failed' || item.item.state === 'cancelled') {
    // v0.2 review M1, kept under OAuth: the takeover check passed, so the service records a short
    // marker for this item and run; the session's `/session` brief read honours it while the run
    // is still the item's latest and ended. No takeover, or a refused marker: no brief is served.
    const marked = takeover && run ? await recordTakeover(deps, key, run.id) : null;
    out(
      marked
        ? `${key} is ${item.item.state}: the factory serves its accepted brief to this session until ${marked} (the run you took over stays ended).`
        : `${key} is ${item.item.state}: the factory may serve no brief for it in this session; show the agent its criteria yourself if so.`,
    );
  }

  const files = writeSessionFiles({
    ...(deps.tmpDir ? { tmpDir: deps.tmpDir } : {}),
    mcpUrl,
    kitText: deps.kitText,
  });
  try {
    const r = await runInteractive({
      binary,
      args: claudeArgs({ mcpConfig: files.mcpConfig, kit: files.kit, takeover }),
      cwd: wt.path,
      env,
    });
    return {
      ok: true,
      worktree: wt.path,
      branch: wt.branch,
      created: wt.created,
      from: wt.from,
      ...(wt.commit ? { commit: wt.commit } : {}),
      ...r,
    };
  } finally {
    files.remove();
  }
}

/** Runs `factory start`. Refusals come back as `{ ok: false }`; anything else is a bug and throws. */
export async function factoryStart(opts: StartOptions, deps: StartDeps): Promise<StartOutcome> {
  try {
    return await run(opts, deps);
  } catch (e) {
    if (e instanceof StartRefused) {
      return { ok: false, code: e.code, message: e.message, ...(e.detail ? { ...e.detail } : {}) };
    }
    throw e;
  }
}
