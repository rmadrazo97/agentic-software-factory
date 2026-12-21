// Sign-in plan item 25: `factory setup signin` (decision "sign in with GitHub" §5.7, §6 step 1-2).
// One click on GitHub creates the sign-in App from a manifest; the client ID and secret come back
// through a one-shot listener on 127.0.0.1 and are saved, so nothing is pasted:
//   - the client secret waits in `signin-client-secret.pending-<client ID>` until device flow is on;
//   - then the client ID goes to `identityApp` in `host.yaml` and `service.yaml` (whichever exist)
//     and to `scripts/poc-setup.sh`'s state (so a later setup run keeps it), and the secret moves to
//     `~/.config/asf/signin-client-secret` (0600, exact bytes, no newline; the console's), with the
//     client ID it belongs to beside it in `signin-client-secret.client-id`.
// With a sign-in App already set (every installed factory has one), plain `factory setup signin`
// adopts it: nothing on GitHub changes, the owner pastes its client secret at a hidden prompt, and
// setup prints the console's callback URL to add on the App's page. `--replace` makes a new App.
// The App's private key and webhook secret come back too: they are dropped unread and never written.
// Nothing here changes who may do what: that waits for `access.fromGitHub: true` in the control repo.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { lstat, rename } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { HOST_CONFIG_FILE, HostConfigSchema, isGitHubIssuer, LOOPBACK_HOST } from '@asf/api';
import { parseDocument } from 'yaml';
import { z } from 'zod';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { LocalFileError, readPrivateFile, writePrivateFile } from '../local-files.js';
import { line } from '../render.js';
import { agentSessionRefusal } from './accept.js';
import {
  appSettingsUrl,
  callbackUrls,
  LOOPBACK_CALLBACKS,
  pendingSecretPath,
  probeDeviceFlow,
  readSecretApp,
  readSignInFacts,
  type SignInFacts,
  secretAppPath,
  secretPath,
  setupStateDir,
} from './signin-app.js';

export interface SetupSigninOptions {
  /** https origins people open the console on (`--url`, repeatable). */
  urls?: string[];
  /** The App's name on GitHub (default `factory-signin-<account>`). */
  name?: string;
  /** Create the App under this organisation (default: `organisation` in host.yaml). */
  org?: string;
  /** A private App: only the account (or the organisation's members) may sign in. */
  private?: boolean;
  /** Make a new sign-in App and switch to it (without it, an App already set is adopted). */
  replace?: boolean;
  /** Finish with an App created earlier: probe its device flow and write its client ID. */
  clientId?: string;
  /** How long to wait for GitHub's redirect (default 10 minutes). */
  timeoutMs?: number;
}

/** GitHub caps an App's name at 34 characters. */
const APP_NAME_MAX = 34;
const AppNameSchema = z
  .string()
  .min(1)
  .max(APP_NAME_MAX)
  .regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/);
const ClientIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
const OrgSchema = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/);
/** The manifest code GitHub puts in the redirect (opaque, short-lived, single-use). */
const CodeSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
/** A GitHub App's client secret (40 hex characters today; kept loose). */
const SecretSchema = z.string().regex(/^[A-Za-z0-9._-]{8,256}$/);
/** Device flow is ticked by hand; the owner is asked this many times before setup stops. */
const TICK_TRIES = 3;
const DEFAULT_TIMEOUT_MS = 10 * 60_000;

/**
 * What the conversion answers that setup keeps. `pem` and `webhook_secret` are not in it: zod drops
 * them, and nothing reads or writes them.
 */
const ConversionSchema = z.object({
  id: z.number().int().positive(),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
  client_id: ClientIdSchema,
  client_secret: SecretSchema,
  html_url: z.url().optional(),
});

export function defaultAppName(account: string | null): string {
  return (account ? `factory-signin-${account}` : 'factory-signin').slice(0, APP_NAME_MAX).replace(/-+$/, '');
}

/** The manifest GitHub's new-App page takes (no permission, no events, no webhook). */
export function signInManifest(i: {
  name: string;
  account: string | null;
  callbacks: readonly string[];
  redirectUrl: string;
  public: boolean;
}): Record<string, unknown> {
  return {
    name: i.name,
    url: i.account ? `https://github.com/${i.account}` : 'https://github.com',
    description: 'Sign-in for the agentic software factory: proves who you are. No permission on any repository.',
    public: i.public,
    redirect_url: i.redirectUrl,
    callback_urls: [...i.callbacks],
    request_oauth_on_install: false,
    setup_on_update: false,
    default_permissions: {},
    default_events: [],
  };
}

function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );
}

function page(title: string, body: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body style="font:16px system-ui;margin:3rem auto;max-width:36rem">${body}</body></html>`;
}

function sameState(got: string, want: string): boolean {
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The one-click part. A listener on 127.0.0.1 (a random port) serves a page that posts the manifest
 * to GitHub's new-App page with a fresh `state`; GitHub sends the browser back to `/done` with a
 * code. Only a request to this exact host and port, with this `state`, ends it. Resolves the code.
 */
async function manifestCode(
  deps: CliDeps,
  build: (redirectUrl: string) => Record<string, unknown>,
  org: string | null,
  timeoutMs: number,
): Promise<string> {
  const state = randomBytes(16).toString('hex');
  const server = createServer();
  await new Promise<void>((res, rej) => {
    server.once('error', rej);
    server.listen(0, LOOPBACK_HOST, () => res());
  });
  const port = (server.address() as AddressInfo).port;
  const origin = `http://${LOOPBACK_HOST}:${port}`;
  const manifest = build(`${origin}/done`);
  const action = `${org ? `https://github.com/organizations/${org}/settings/apps/new` : 'https://github.com/settings/apps/new'}?state=${state}`;
  const html = (status: number, title: string, body: string) => ({ status, text: page(title, body) });
  try {
    return await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new CliError('no answer from GitHub in time; nothing was saved (run factory setup signin again)')),
        timeoutMs,
      );
      timer.unref();
      const end = (err: CliError | null, code?: string) => {
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(code as string);
      };
      server.on('request', (req, res) => {
        const send = (r: { status: number; text: string }) => {
          res.writeHead(r.status, {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'referrer-policy': 'no-referrer',
          });
          res.end(r.text);
        };
        // DNS rebinding: only the loopback address and this port, as typed.
        if (req.headers.host !== `${LOOPBACK_HOST}:${port}` || req.method !== 'GET') {
          res.writeHead(421).end();
          return;
        }
        const url = new URL(req.url ?? '/', origin);
        if (url.pathname === '/start') {
          send(
            html(
              200,
              'Create the sign-in App',
              `<p>Sending you to GitHub to create the factory's sign-in App. On GitHub, click <b>Create GitHub App</b>.</p>` +
                `<form method="post" action="${escapeHtml(action)}"><input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">` +
                `<button type="submit">Continue to GitHub</button></form><script>document.forms[0].submit()</script>`,
            ),
          );
          return;
        }
        if (url.pathname === '/done') {
          const code = CodeSchema.safeParse(url.searchParams.get('code') ?? '');
          if (!sameState(url.searchParams.get('state') ?? '', state)) {
            // Not this setup's answer: refused and ignored, so a stray request cannot end the setup
            // after the App exists on GitHub.
            send(html(400, 'Refused', '<p>This answer is not for the setup running in your terminal.</p>'));
            return;
          }
          if (!code.success) {
            send(html(400, 'Refused', '<p>GitHub sent no usable code.</p>'));
            end(new CliError('GitHub sent no usable code; nothing was saved'));
            return;
          }
          send(html(200, 'Created', '<p>The sign-in App was created. Go back to your terminal.</p>'));
          end(null, code.data);
          return;
        }
        res.writeHead(404).end();
      });
      const start = `${origin}/start`;
      deps.io.out(`Opening ${start} in your browser; it sends you to GitHub with the App filled in.`);
      deps.io.out('If no browser opens, open that address yourself. On GitHub, click "Create GitHub App".');
      void deps.openUrl?.(start);
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

interface CreatedApp {
  slug: string;
  clientId: string;
  htmlUrl: string | null;
}

/** Swaps the one-time code for the App's credentials; keeps the secret in `write` only. */
async function convert(
  deps: CliDeps,
  code: string,
  org: string | null,
  write: (secret: string, clientId: string) => Promise<void>,
): Promise<CreatedApp> {
  const f = deps.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(`https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`, {
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'asf-factory-cli',
      },
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new CliError(
      `could not reach GitHub to finish; the App may exist without its secret: delete it on ${appSettingsUrl(null, org)} and run setup again`,
    );
  }
  if (res.status !== 201) {
    throw new CliError(
      `GitHub refused to finish the App (HTTP ${res.status}); nothing was saved. The code works once and for one hour: run setup again`,
    );
  }
  const parsed = ConversionSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) {
    throw new CliError(
      `GitHub's answer was not an App; nothing was saved. Check ${appSettingsUrl(null, org)} and delete a half-made App there`,
    );
  }
  await write(parsed.data.client_secret, parsed.data.client_id);
  return { slug: parsed.data.slug, clientId: parsed.data.client_id, htmlUrl: parsed.data.html_url ?? null };
}

/**
 * Writes `identityApp.clientId` (kind `github-app`) into every config file present, and moves the
 * MCP door's `oauth.clientId` with it where it named the old App on GitHub (the schema keeps the two
 * equal). Every file is checked before any is written; `host.yaml` must still parse as the service
 * reads it. Comments and other keys stay as they were.
 */
async function writeClientId(facts: SignInFacts, clientId: string): Promise<string[]> {
  const out: { path: string; text: string; name: string }[] = [];
  for (const f of facts.files) {
    const doc = parseDocument(f.text);
    const old = doc.getIn(['identityApp', 'clientId']);
    doc.setIn(['identityApp', 'clientId'], clientId);
    doc.setIn(['identityApp', 'kind'], 'github-app');
    const issuer = doc.getIn(['oauth', 'issuer']);
    if (typeof issuer === 'string' && isGitHubIssuer(issuer) && doc.getIn(['oauth', 'clientId']) === old) {
      doc.setIn(['oauth', 'clientId'], clientId);
    }
    if (f.name === HOST_CONFIG_FILE) {
      const r = HostConfigSchema.safeParse(doc.toJS());
      if (!r.success) {
        const issue = r.error.issues[0];
        throw new CliError(
          `${f.path} would not be valid (${issue?.path.join('.') || '(root)'}: ${issue?.message ?? 'invalid'}); nothing was written to it`,
        );
      }
    }
    out.push({ path: f.path, text: doc.toString(), name: f.name });
  }
  for (const o of out) await writePrivateFile(o.path, o.text);
  return out.map((o) => o.name);
}

function refuseFactoryApp(facts: SignInFacts, clientId: string): void {
  if (facts.factoryClientId !== null && facts.factoryClientId === clientId) {
    throw new CliError(
      'that is the factory App’s client ID: the sign-in App must be a separate App with no permission',
    );
  }
}

/** Waits for the owner to tick "Enable Device Flow", re-asking GitHub after each Enter. */
async function waitForDeviceFlow(deps: CliDeps, clientId: string, settings: string): Promise<boolean> {
  for (let i = 0; i < TICK_TRIES; i += 1) {
    const p = await probeDeviceFlow(deps, clientId);
    if (p === 'on') return true;
    if (p === 'unknown-client') throw new CliError(`GitHub does not know client ID ${clientId}`);
    if (p === 'unreachable') deps.io.err('could not ask GitHub whether device flow is on');
    const a = await deps.io.prompt(
      `Tick "Enable Device Flow" on ${settings}, click "Save changes", then press Enter (or type q to stop): `,
    );
    if (a === null || a.trim().toLowerCase() === 'q') return false;
  }
  return (await probeDeviceFlow(deps, clientId)) === 'on';
}

function finishLine(clientId: string, replace: boolean): string {
  return `factory setup signin --client-id ${clientId}${replace ? ' --replace' : ''}`;
}

/** Writes the client secret (exact bytes) and the client ID it belongs to. */
async function saveSecret(deps: CliDeps, clientId: string, secret: string): Promise<void> {
  await writePrivateFile(secretPath(deps), secret);
  await writePrivateFile(secretAppPath(deps), `${clientId}\n`);
}

/** Moves a new App's pending secret into place; false when there is none. */
async function promotePending(deps: CliDeps, clientId: string): Promise<boolean> {
  const pending = pendingSecretPath(deps, clientId);
  try {
    // The checked reader: a planted link or a file that is not ours is refused, not moved.
    if ((await readPrivateFile(pending)) === null) return false;
  } catch (e) {
    if (e instanceof LocalFileError) throw new CliError(e.message);
    throw e;
  }
  await rename(pending, secretPath(deps));
  await writePrivateFile(secretAppPath(deps), `${clientId}\n`);
  return true;
}

async function isDir(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * `scripts/poc-setup.sh` renders `identityApp` (and the MCP door's `oauth.clientId`) into
 * `service.yaml` and `host.yaml` from its state on every run: the state moves with the files, or the
 * next setup run would put the old App back. Only where setup has run (its folder exists).
 */
async function writeSetupState(deps: CliDeps, old: string | null, clientId: string): Promise<void> {
  const dir = setupStateDir(deps);
  if (!(await isDir(dir))) return;
  await writePrivateFile(join(dir, 'identity-client-id'), `${clientId}\n`);
  await writePrivateFile(join(dir, 'identity-client-kind'), 'github-app\n');
  const oauthPath = join(dir, 'oauth-client-id');
  let oauth: string | null;
  try {
    oauth = (await readPrivateFile(oauthPath))?.trim() ?? null;
  } catch (e) {
    if (e instanceof LocalFileError) throw new CliError(e.message);
    throw e;
  }
  if (oauth !== null && old !== null && oauth === old) await writePrivateFile(oauthPath, `${clientId}\n`);
}

async function saveAndSay(deps: CliDeps, facts: SignInFacts, clientId: string): Promise<ExitCode> {
  const written = await writeClientId(facts, clientId);
  await writeSetupState(deps, facts.identity?.clientId ?? null, clientId);
  deps.io.out(`Saved: identityApp.clientId ${clientId} in ${written.join(' and ')} and in setup's state.`);
  if (await promotePending(deps, clientId)) {
    deps.io.out(`Saved: its client secret to ${secretPath(deps)} (0600). It is never printed.`);
  } else if ((await readSecretApp(deps)) !== clientId) {
    deps.io.err(
      'No client secret is saved for this App: the console’s web sign-in needs it. Run factory setup signin again to paste it (hidden).',
    );
  }
  deps.io.out('The factory reads it at its next start. Then run factory login once on each computer.');
  deps.io.out(
    'Nothing changes for anyone else until access.fromGitHub: true is merged in the control repo; until then you stay the only person who decides.',
  );
  return EXIT.ok;
}

function sayCallbacks(deps: CliDeps, callbacks: readonly string[], settings: string): void {
  deps.io.out('Callback URLs on the App:');
  for (const c of callbacks) {
    const why = c === LOOPBACK_CALLBACKS[0] ? '  (the console on this computer, any port)' : '';
    deps.io.out(`  ${c}${why}`);
  }
  deps.io.out(
    `GitHub has no API to change them later: to add a URL, add "<https origin>/_console/signin/callback" on ${settings}.`,
  );
}

/**
 * Adopts the sign-in App already set: nothing on GitHub or in the config changes. Asks for its
 * client secret at a hidden prompt (decision §9's fallback) unless one is saved for it, and prints
 * the console's callback URL to add on the App's page (GitHub has no API for it).
 */
async function adopt(deps: CliDeps, facts: SignInFacts, clientId: string, o: SetupSigninOptions): Promise<ExitCode> {
  if (!deps.io.isInteractive()) {
    throw new CliError('factory setup signin needs you at a terminal: run it in your own terminal');
  }
  refuseFactoryApp(facts, clientId);
  const org = o.org ?? facts.organisation;
  const settings = appSettingsUrl(null, org);
  deps.io.out(`The sign-in App already set (client ID ${clientId}, in ${facts.identity?.from}) is kept.`);
  const p = await probeDeviceFlow(deps, clientId);
  if (p === 'unknown-client')
    throw new CliError(`GitHub does not know client ID ${clientId}: --replace makes a new App`);
  if (p === 'off') deps.io.err(`device flow is off on it: tick "Enable Device Flow" on its page (${settings})`);
  if ((await readSecretApp(deps)) === clientId && (await isFile(secretPath(deps)))) {
    deps.io.out(`Its client secret is already saved in ${secretPath(deps)}.`);
  } else {
    if (deps.io.promptSecret === undefined) {
      throw new CliError('this terminal cannot hide what you type; nothing was saved');
    }
    deps.io.out(`On its page (${settings}), click "Generate a new client secret" and copy it.`);
    const a = await deps.io.promptSecret('Paste the client secret (hidden), then press Enter: ');
    const secret = a?.trim() ?? '';
    if (secret === '') {
      deps.io.err('no secret given; nothing was saved');
      return EXIT.refused;
    }
    if (!SecretSchema.safeParse(secret).success) throw new CliError('that is not a client secret; nothing was saved');
    await saveSecret(deps, clientId, secret);
    deps.io.out(`Saved: the client secret to ${secretPath(deps)} (0600). It is never printed.`);
  }
  const callbacks = callbackUrls(o.urls ?? []);
  deps.io.out(`Check these callback URLs are on its page (${settings}); add any that is missing by hand:`);
  for (const c of callbacks) deps.io.out(`  ${c}`);
  deps.io.out(
    'To switch to a new App instead: factory setup signin --replace (everyone then runs factory login again).',
  );
  return EXIT.ok;
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isFile();
  } catch {
    return false;
  }
}

export async function setupSigninCommand(deps: CliDeps, o: SetupSigninOptions): Promise<ExitCode> {
  const agent = agentSessionRefusal(deps, 'setup signin');
  if (agent) throw new CliError(agent);
  const facts = await readSignInFacts(deps);
  if (facts.files.length === 0) {
    throw new CliError('no host.yaml or service.yaml for this factory: run scripts/poc-setup.sh first');
  }
  const replace = o.replace === true;
  const target = o.clientId;
  if (target !== undefined && !ClientIdSchema.safeParse(target).success) throw new CliError('--client-id is malformed');
  if (facts.identity && target !== undefined && facts.identity.clientId !== target && !replace) {
    deps.io.err(
      `a sign-in App is already set (client ID ${facts.identity.clientId}, in ${facts.identity.from}): add --replace to switch to ${target}`,
    );
    return EXIT.refused;
  }
  if (facts.identity && target === undefined && !replace) return adopt(deps, facts, facts.identity.clientId, o);
  const org = o.org ?? facts.organisation;
  if (org !== null && !OrgSchema.safeParse(org).success) throw new CliError('--org is not a GitHub account name');

  if (target !== undefined) {
    // Finish with an App made earlier (device flow was not ticked in time).
    refuseFactoryApp(facts, target);
    const p = await probeDeviceFlow(deps, target);
    if (p === 'unknown-client') throw new CliError(`GitHub does not know client ID ${target}`);
    if (p === 'unreachable') throw new CliError('could not ask GitHub whether device flow is on; nothing was written');
    if (p === 'off') {
      deps.io.err(`device flow is off: tick "Enable Device Flow" on ${appSettingsUrl(null, org)} (the App's page)`);
      return EXIT.refused;
    }
    return saveAndSay(deps, facts, target);
  }

  if (!deps.io.isInteractive()) {
    throw new CliError('factory setup signin needs you at a terminal and a browser: run it in your own terminal');
  }
  const name = o.name ?? defaultAppName(facts.account);
  if (!AppNameSchema.safeParse(name).success) {
    throw new CliError(`--name must be 1-${APP_NAME_MAX} letters, digits, spaces, dots, dashes or underscores`);
  }
  const callbacks = callbackUrls(o.urls ?? []);
  const code = await manifestCode(
    deps,
    (redirectUrl) =>
      signInManifest({ name, account: facts.account, callbacks, redirectUrl, public: o.private !== true }),
    org,
    o.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  let pending = '';
  const app = await convert(deps, code, org, async (secret, clientId) => {
    // The secret comes back once: kept before anything else can fail, but beside (not over) the live
    // one until the client ID is written.
    pending = pendingSecretPath(deps, clientId);
    await writePrivateFile(pending, secret);
  });
  const settings = appSettingsUrl(app.slug, org);
  deps.io.out(`Created the sign-in App ${line(app.slug)} (client ID ${app.clientId}).`);
  deps.io.out(`Kept: its client secret in ${pending} (0600) until device flow is on. It is never printed.`);
  sayCallbacks(deps, callbacks, settings);
  refuseFactoryApp(facts, app.clientId);

  deps.io.out(`One step left on GitHub: tick "Enable Device Flow" on ${settings} (factory login needs it).`);
  void deps.openUrl?.(settings);
  if (!(await waitForDeviceFlow(deps, app.clientId, settings))) {
    deps.io.err(
      `device flow is still off, so the client ID was not written. Once it is ticked, run: ${finishLine(app.clientId, facts.identity !== null)}`,
    );
    return EXIT.refused;
  }
  return saveAndSay(deps, facts, app.clientId);
}
