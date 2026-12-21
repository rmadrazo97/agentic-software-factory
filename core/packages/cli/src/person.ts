// Sign-in [13] (decision "sign in with GitHub" §5.2): with `access.fromGitHub` on, the CLI's person
// is the GitHub sign-in of item 12 (keychain, silent refresh), asked for on demand: any command
// that needs a person and finds nobody signed in starts the device flow at a terminal. `factory
// logout` deletes the sign-in (it cannot revoke it at GitHub: that needs the client secret, which
// the CLI never holds) and `factory whoami` says who is signed in on this computer.
//
// With the switch off (the default) nothing here touches the keychain, the clipboard or a browser:
// `factory login`, `accept`, the decisions and `logout` keep the 8-hour file of `user-token.ts`.
import { join } from 'node:path';
import type { ApiClient } from '@asf/api';
import type { CliDeps } from './deps.js';
import { CliError, EXIT } from './errors.js';
import { localPath, readPrivateFile, removePrivateFile, writePrivateFile } from './local-files.js';
import { deviceSignIn, forgetSignIn, type SignInInfo, signedInToken, signInInfo, signInKey } from './signin.js';

/** The one fix for a command that needs a person and finds no sign-in it may start. */
export const GITHUB_SIGN_IN_FIX = 'run `factory login` in your terminal, then try again';

/** Where a person revokes the CLI's sign-in at GitHub (the grant: access and refresh token both die). */
export const GITHUB_AUTHORIZATIONS_URL = 'https://github.com/settings/apps/authorizations';

/**
 * Reads `access.fromGitHub` from the service's `config` answer. The answer carries no `access` yet
 * (a separate api change adds `access: { fromGitHub: boolean }` to the config view), so this is
 * false today; any failure is false too, which keeps today's path.
 */
export async function readAccessSwitch(client: Pick<ApiClient, 'config'>): Promise<boolean> {
  try {
    const c = (await client.config({})) as { access?: { fromGitHub?: unknown } } | null | undefined;
    return c?.access?.fromGitHub === true;
  } catch {
    return false;
  }
}

const switches = new WeakMap<CliDeps, Promise<boolean>>();

/**
 * Whether `access.fromGitHub` is on for this factory, read once per command (`deps`). Every path
 * of this file is behind it. `deps.readAccessSwitch` replaces the reader (tests).
 */
export function fromGitHubOn(deps: CliDeps, client: Pick<ApiClient, 'config'>): Promise<boolean> {
  let on = switches.get(deps);
  if (!on) {
    on = (deps.readAccessSwitch ?? readAccessSwitch)(client).catch(() => false);
    switches.set(deps, on);
  }
  return on;
}

/**
 * A plain marker (no secret) beside the CLI's other files: this computer signed in through item 12,
 * so every call carries the signed-in person's token and `logout` has a keychain entry to delete.
 * Only a sign-in made with the switch on writes it; without it nothing reads the keychain.
 */
function markerPath(deps: CliDeps): string {
  return join(localPath(deps.homeDir, 'dir', deps.instance), `signin-${signInKey(deps.instance)}.on`);
}

export async function signedInHere(deps: CliDeps): Promise<boolean> {
  try {
    return (await readPrivateFile(markerPath(deps))) !== null;
  } catch {
    return false;
  }
}

/**
 * The token every call carries after a GitHub sign-in on this computer (the marker), refreshed
 * silently; null when there is none. Never prompts, never opens a browser.
 */
export async function carriedToken(deps: CliDeps): Promise<string | null> {
  if (!(await signedInHere(deps))) return null;
  try {
    return await signedInToken(deps);
  } catch {
    return null;
  }
}

/** Runs the device flow now (clipboard, browser) and marks this computer as signed in. */
export async function signInNow(deps: CliDeps): Promise<string> {
  const token = await deviceSignIn(deps);
  await writePrivateFile(markerPath(deps), 'sign-in [13]: calls carry the signed-in GitHub person\n');
  return token;
}

/** True when a device flow may be started for the person: a terminal, not an agent session. */
function mayAsk(deps: CliDeps, agent: boolean): boolean {
  return !agent && deps.io.isInteractive();
}

/**
 * The person's token for a command that needs one: the kept sign-in (refreshed silently), else at
 * a terminal outside an agent session the device flow, else a refusal that names `factory login`.
 */
export async function personTokenOnDemand(deps: CliDeps, agent: boolean): Promise<string> {
  const kept = await carriedToken(deps);
  if (kept) return kept;
  if (!mayAsk(deps, agent)) {
    throw new CliError(
      `this needs your GitHub sign-in, and nobody is signed in on this computer: ${GITHUB_SIGN_IN_FIX}`,
      EXIT.refused,
    );
  }
  return signInNow(deps);
}

/** Deletes the sign-in the service refused, so the next command that needs a person asks again. */
export async function dropRefusedSignIn(deps: CliDeps): Promise<void> {
  await forgetSignIn(deps);
  await removePrivateFile(markerPath(deps));
}

/** `factory logout`'s part: deletes this computer's GitHub sign-in. False when there was none. */
export async function signOutHere(deps: CliDeps): Promise<false | { store: string }> {
  if (!(await signedInHere(deps))) return false;
  const store = deps.secretStore?.kind ?? 'file';
  await forgetSignIn(deps);
  await removePrivateFile(markerPath(deps));
  return { store: store === 'file' ? '0600 file' : store };
}

/** The lines `factory logout` prints after deleting a GitHub sign-in. */
export function signedOutLines(where: string): string[] {
  return [
    `Signed out: deleted your GitHub sign-in from the ${where} on this computer.`,
    'It is not revoked at GitHub: that needs the sign-in app’s client secret, which the CLI never holds.',
    'A copy made before now still works: the access token until it expires (at most 8 hours), the refresh token until revoked.',
    `To end it at GitHub now, revoke the app at ${GITHUB_AUTHORIZATIONS_URL}.`,
  ];
}

/** What `factory whoami` adds with the switch on: the sign-in on this computer, never a token. */
export async function whoamiSignInLines(deps: CliDeps): Promise<string[]> {
  let info: SignInInfo | null = null;
  if (await signedInHere(deps)) info = await signInInfo(deps).catch(() => null);
  const out: string[] = [];
  if (!info) {
    out.push('GitHub sign-in on this computer: none. A command that needs you signs you in, or run `factory login`.');
  } else {
    const where = info.store === 'file' ? '0600 file' : info.store;
    out.push(
      `GitHub sign-in on this computer: kept in the ${where}` +
        (info.refreshUntil
          ? `, refreshed without asking while you use it (until ${info.refreshUntil})`
          : info.expiresAt
            ? `, until ${info.expiresAt}`
            : ''),
    );
  }
  out.push('roles: GitHub repo roles are not read by this CLI yet');
  return out;
}
