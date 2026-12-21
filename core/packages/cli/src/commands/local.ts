// Local commands (plan §10): `start` (the launcher), `up` (start-up script), `logout` (drop the
// cached user token). `validate` is in validate.ts.
import { type ApiClient, ApiError, DEFAULT_INSTANCE } from '@asf/api';
import { accessSwitch, connect, withPersonDecisions } from '../connect.js';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { carriedToken, revokePage, signedOutLines, signInNow, signOutHere } from '../person.js';
import { line, renderFactoryStatus } from '../render.js';
import { identityClient } from '../service-config.js';
import { dropUserToken, getUserToken, markActAsPerson } from '../user-token.js';

/**
 * Launcher refusal codes that mean "the takeover check found hits" (v0.2 §3.6 step 4): the CLI
 * exits 3 so a script can tell "read these files, then `--reviewed`" from any other refusal.
 * A string set, not the launcher's union, so the CLI builds against a launcher of either rung.
 */
export const TAKEOVER_HIT_CODES: ReadonlySet<string> = new Set(['takeover-hits']);

/** What a `takeover-hits` refusal carries (v0.2 launcher), read structurally for the same reason. */
interface TakeoverHitsDetail {
  hits?: readonly { path: string; class: string; note?: string }[];
  commit?: string;
}

/** `path  class` per hit, and the commit they were found at (§3.6 step 4). Paths come from a run: cleaned. */
function printHits(deps: CliDeps, d: TakeoverHitsDetail): void {
  if (!d.hits?.length) return;
  deps.io.out(`Takeover check${d.commit ? ` at ${line(d.commit)}` : ''}: read these on the forge first`);
  for (const h of d.hits) deps.io.out(`  ${line(h.path)}  ${line(h.class)}${h.note ? ` (${line(h.note)})` : ''}`);
}

/**
 * `start <key> --agent claude`: the local launcher (WP-8), not a service action. The launcher
 * checks the item (accepted brief, no live run), the folder and the branch; the CLI gives it the
 * read-only API client and the kit text and MCP URL the service serves in the `config` action
 * (`session`). v0.3 §3.6: no API token: the session token is retired and the session's MCP
 * config holds no secret. v0.2: `--reviewed <commit>` (a full SHA,
 * checked by the parser) is passed through; the launcher checks it against the run branch.
 */
export async function startCommand(
  deps: CliDeps,
  key: string,
  o: { agent: string; reviewed?: string },
): Promise<ExitCode> {
  // signin 0.2: the takeover marker is a decision: it names the signed-in person. The launcher goes on
  // without a marker when it is refused (the session gets no brief), so the refusal is printed here.
  const signed = withPersonDecisions(deps, (await connect(deps)).client);
  const client: ApiClient = {
    ...signed,
    takeover: async (input) => {
      try {
        return await signed.takeover(input);
      } catch (e) {
        const why = e instanceof CliError || e instanceof ApiError ? line(e.message) : 'it was refused';
        deps.io.err(`factory: the takeover was not recorded: ${why}`);
        throw e;
      }
    },
  };
  const { session } = await client.config({});
  const start = await deps.loadLauncher();
  const outcome = await start(
    { key, agent: o.agent, ...(o.reviewed ? { reviewed: o.reviewed } : {}) },
    {
      api: client,
      kitText: session.kitText,
      mcpUrl: session.mcpUrl,
      cwd: deps.cwd,
      env: deps.env,
      now: deps.now,
      out: deps.io.out,
    },
  );
  if (!outcome.ok) {
    const hits = TAKEOVER_HIT_CODES.has(outcome.code);
    if (hits) printHits(deps, outcome as TakeoverHitsDetail);
    throw new CliError(`start refused (${outcome.code}): ${outcome.message}`, hits ? EXIT.takeoverHits : EXIT.refused);
  }
  const opened = outcome as { from?: string; commit?: string };
  const at = opened.from === 'takeover' && opened.commit ? ` (taken over at run commit ${line(opened.commit)})` : '';
  deps.io.out(`Session ended. Worktree ${outcome.worktree} on ${outcome.branch}${at}.`);
  return outcome.exitCode === 0 ? EXIT.ok : EXIT.refused;
}

/** How long `up` waits for the service to answer after the start-up script. */
export const UP_WAIT_MS = 60_000;

export async function upCommand(deps: CliDeps, extra: readonly string[]): Promise<ExitCode> {
  const script = await deps.upScriptPath();
  if (!script) throw new CliError('the start-up script (scripts/poc.sh) was not found: run scripts/poc-setup.sh');
  // #18: the instance is always passed (`default` too), so the script and the CLI never disagree
  // (an ASF_INSTANCE the script would read differently, or none).
  const code = await deps.runScript(script, ['--instance', deps.instance ?? DEFAULT_INSTANCE, 'up', ...extra]);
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

/**
 * v0.8 (3.5): signs in with GitHub (the identity-only device flow, at most once per 8 hours) and
 * marks this CLI as the person's. While the token is cached every call of this CLI carries it, and the service acts as that person at the
 * level their host teams give them now (not as the owner whose API token the host holds).
 */
export async function loginCommand(deps: CliDeps): Promise<ExitCode> {
  // Sign-in [13]: with `access.fromGitHub` on, the GitHub sign-in of this computer (keychain,
  // refreshed while used). The switch is read from the service; unreachable reads as off.
  if (await accessSwitch(deps)) {
    const kept = await carriedToken(deps);
    const who = kept ? await signedInAs(deps, kept) : null;
    if (who) {
      deps.io.out(`Already signed in with GitHub on this computer as ${line(who)}. \`factory logout\` signs out.`);
      return EXIT.ok;
    }
    await signInNow(deps);
    deps.io.out('Signed in: this CLI now acts as you, with your GitHub role on each repo, until `factory logout`.');
    return EXIT.ok;
  }
  await getUserToken(deps);
  await markActAsPerson(deps.homeDir, deps.instance);
  deps.io.out('Signed in: this CLI now acts as you, at your level, until the token expires or `factory logout`.');
  return EXIT.ok;
}

/**
 * The login the service verifies for `token`, or null when it refuses the sign-in itself (a new
 * sign-in follows). Any other failure (service down, unavailable) stops: it says nothing about the
 * sign-in, so no new device flow is started for it.
 */
async function signedInAs(deps: CliDeps, token: string): Promise<string | null> {
  try {
    return (await (await connect(deps, { userToken: token })).client.whoami({})).login;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'unauthorized') return null;
    throw new CliError(
      `the service could not check your GitHub sign-in (${e instanceof Error ? e.message : String(e)}); try \`factory login\` again`,
      EXIT.error,
    );
  }
}

/**
 * Drops the 8-hour file and, when this computer signed in with GitHub (item 12's keychain
 * sign-in), deletes that too. Needs no service. It cannot revoke at GitHub: that needs the sign-in
 * app's client secret, which the CLI never holds, so it says so and names where to revoke.
 */
export async function logoutCommand(deps: CliDeps): Promise<ExitCode> {
  const dropped = await dropUserToken(deps.homeDir, deps.instance);
  const signedOut = await signOutHere(deps);
  if (signedOut !== false && signedOut.kept) {
    deps.io.err(`Could not delete your GitHub sign-in from the ${signedOut.store}: run \`factory logout\` again.`);
    return EXIT.error;
  }
  if (signedOut) {
    const kind = await identityClient(deps.homeDir, deps.env, deps.instance).then(
      (c) => c.kind,
      () => 'github-app',
    );
    for (const l of signedOutLines(signedOut.store, revokePage(kind))) deps.io.out(l);
    if (dropped) deps.io.out('Dropped the cached GitHub token as well.');
    return EXIT.ok;
  }
  deps.io.out(dropped ? 'Dropped the cached GitHub token.' : 'No cached GitHub token.');
  return EXIT.ok;
}
