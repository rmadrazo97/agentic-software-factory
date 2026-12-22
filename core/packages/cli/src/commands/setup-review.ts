// Console reviews RV-8 (SA/RV spec 4.4, 9.1, 9.2): `factory setup review` and its `factory doctor`
// rows. Local only: nothing here talks to the factory service or restarts it.
//
// Setup makes the review App, the third GitHub App, from a manifest in one click: `pull_requests:
// write` and nothing else, no events, no webhook, private (owner decision D4), and the console's
// review callback on loopback plus one per `--url`. Its one-use user token lets the console send a
// person's own Approve or Request changes; it can never push or merge. The client ID and slug go into
// `reviewApp` in the host file (and `service.yaml` where the service would still start on it); the
// client secret goes to `~/.config/asf/review-client-secret` (0600, exact bytes) with the client ID it
// belongs to beside it, for the console server only. The App's private key and webhook secret come
// back too: they are dropped unread and never written. Device flow must be off (GitHub's default): a
// device-flow token needs no client secret, so while it is on nothing is written.
//
// An App already set is kept and nothing is written (spec 9.2), even when one file lacks `reviewApp`:
// removing it from the host file is the spec's fastest stop (9.6), so it is never copied back on its
// own. Only `--restore` copies it from host.yaml into service.yaml (a `scripts/poc-setup.sh` rerun
// drops it there), and only once GitHub answers that device flow is off.
//
// Without `reviewApp` in a config file (and no review secret file), `factory doctor` adds no row.
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { HOST_CONFIG_FILE, reviewAppClashes } from '@asf/api';
import { parseDocument } from 'yaml';
import { z } from 'zod';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { LocalFileError, readPrivateFile, writePrivateFile } from '../local-files.js';
import { line } from '../render.js';
import { agentSessionRefusal } from './accept.js';
import { ClientIdSchema, convertManifest, manifestCode } from './app-manifest.js';
import type { DoctorOptions, DoctorRow } from './doctor-row.js';
import { startRefusal } from './remote-mcp.js';
import { APP_NAME_MAX, AppNameSchema } from './setup-signin.js';
import {
  appSettingsUrl,
  type ConfigFile,
  configDir,
  MAX_CALLBACKS,
  probeDeviceFlow,
  readSignInFacts,
  type SignInFacts,
} from './signin-app.js';

/** The review App's client secret, read by the console server only (`--review-secret-file`). */
export const REVIEW_SECRET_FILE = 'review-client-secret';
/** The client ID that secret belongs to (not a secret); the console reads it beside the secret. */
export const REVIEW_SECRET_APP_FILE = 'review-client-secret.client-id';
/** The console's fixed review callback path (`asf-gui/server/review-web.ts`). */
export const REVIEW_CALLBACK_PATH = '/_console/review/callback';
/** GitHub lets `127.0.0.1` use any port on a callback (spike item 1): the local console's. */
export const REVIEW_LOOPBACK_CALLBACK = `http://127.0.0.1${REVIEW_CALLBACK_PATH}`;
/** The only permissions the review App may hold (GitHub adds `metadata: read` to every App). */
const ALLOWED_PERMISSIONS = new Set(['pull_requests:write', 'metadata:read']);

const SETUP = 'factory setup review';
const LABELS = { app: 'review App', rerun: SETUP } as const;
const DEFAULT_TIMEOUT_MS = 10 * 60_000;
/** Stands in for the new App's client ID while the files are checked before anything is created. */
const PLACEHOLDER_CLIENT_ID = 'Iv23li.review-app-check';
/** Device flow is unticked by hand; the owner is asked this many times before setup stops. */
const UNTICK_TRIES = 3;
const OrgSchema = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/);
const SlugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);

export interface SetupReviewOptions {
  /** https origins people open the console on (`--url`, repeatable); loopback is always listed. */
  urls?: string[];
  /** The App's name on GitHub (default `factory-reviews-<account>`). */
  name?: string;
  /** Create the App under this organisation (default: `organisation` in host.yaml). */
  org?: string;
  /** A public App (D4: private until a second account has authorised it; then `--public --replace`). */
  public?: boolean;
  /** Make a new review App and switch to it. */
  replace?: boolean;
  /** Copy `reviewApp` from host.yaml into service.yaml (after a `scripts/poc-setup.sh` rerun). */
  restore?: boolean;
  /** How long to wait for GitHub's redirect (default 10 minutes). */
  timeoutMs?: number;
}

/** `reviewApp` as written in one config file (not yet checked). */
interface RawReviewApp {
  clientId: string | null;
  slug: string | null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

function readReviewApp(text: string): RawReviewApp | null {
  const doc = parseDocument(text);
  const ra = doc.get('reviewApp');
  if (ra === undefined || ra === null) return null;
  return { clientId: str(doc.getIn(['reviewApp', 'clientId'])), slug: str(doc.getIn(['reviewApp', 'slug'])) };
}

export interface ReviewFacts {
  /** `host.yaml` when it exists (an OFS install reads it), else `service.yaml`. */
  target: ConfigFile | null;
  /** `service.yaml` when both files exist. */
  other: ConfigFile | null;
  /** `reviewApp` in `target`, then in `other`. */
  inTarget: RawReviewApp | null;
  inOther: RawReviewApp | null;
}

export function reviewFacts(signIn: SignInFacts): ReviewFacts {
  const host = signIn.files.find((f) => f.name === HOST_CONFIG_FILE) ?? null;
  const service = signIn.files.find((f) => f.name === 'service.yaml') ?? null;
  const target = host ?? service;
  const other = host && service ? service : null;
  return {
    target,
    other,
    inTarget: target ? readReviewApp(target.text) : null,
    inOther: other ? readReviewApp(other.text) : null,
  };
}

/** A slug read from a config file, or null when it is not one (never echoed or put in a link). */
function shownSlug(slug: string | null): string | null {
  return slug !== null && SlugSchema.safeParse(slug).success ? slug : null;
}

/** A client ID read from a config file, safe to print (a malformed one is not echoed). */
function shownId(id: string | null): string {
  return id !== null && ClientIdSchema.safeParse(id).success ? id : '(malformed)';
}

export function reviewSecretPath(deps: CliDeps): string {
  return join(configDir(deps), REVIEW_SECRET_FILE);
}

export function reviewSecretAppPath(deps: CliDeps): string {
  return join(configDir(deps), REVIEW_SECRET_APP_FILE);
}

export function defaultReviewAppName(account: string | null): string {
  return (account ? `factory-reviews-${account}` : 'factory-reviews').slice(0, APP_NAME_MAX).replace(/-+$/, '');
}

/** The review callbacks: loopback (any port), then the console path on each listed https origin. */
export function reviewCallbackUrls(origins: readonly string[]): string[] {
  const out = [REVIEW_LOOPBACK_CALLBACK];
  for (const o of origins) {
    const u = `${o}${REVIEW_CALLBACK_PATH}`;
    if (!out.includes(u)) out.push(u);
  }
  if (out.length > MAX_CALLBACKS) {
    throw new CliError(`GitHub keeps at most ${MAX_CALLBACKS} callback URLs on an App; ${out.length} asked`);
  }
  return out;
}

/** The install link: the owner picks "Only select repositories" and each app repo. */
export function installUrl(slug: string): string {
  return `https://github.com/apps/${slug}/installations/new`;
}

/** The manifest GitHub's new-App page takes: `pull_requests: write` only, no events, no webhook. */
export function reviewManifest(i: {
  name: string;
  account: string | null;
  callbacks: readonly string[];
  redirectUrl: string;
  public: boolean;
}): Record<string, unknown> {
  return {
    name: i.name,
    url: i.account ? `https://github.com/${i.account}` : 'https://github.com',
    description:
      'Reviews for the agentic software factory: sends your own Approve or Request changes from its console. It cannot push or merge.',
    public: i.public,
    redirect_url: i.redirectUrl,
    callback_urls: [...i.callbacks],
    request_oauth_on_install: false,
    setup_on_update: false,
    default_permissions: { pull_requests: 'write' },
    default_events: [],
  };
}

/** The file's text with `reviewApp` set; comments and other keys stay as they were. */
function withReviewApp(text: string, clientId: string, slug: string | null): string {
  const doc = parseDocument(text);
  doc.setIn(['reviewApp', 'clientId'], clientId);
  if (slug !== null) doc.setIn(['reviewApp', 'slug'], slug);
  else doc.deleteIn(['reviewApp', 'slug']);
  return doc.toString();
}

/** The file's text with `reviewApp`, or why the service could not start on it (its own faults first). */
async function candidate(
  deps: CliDeps,
  file: ConfigFile,
  clientId: string,
  slug: string | null,
): Promise<{ text: string } | { why: string }> {
  const now = await startRefusal(deps, file, file.text);
  if (now !== null) return { why: `${file.path} is not valid as the service reads it (${now}): fix it first` };
  const text = withReviewApp(file.text, clientId, slug);
  const why = await startRefusal(deps, file, text);
  if (why !== null) return { why: `reviewApp would stop the service from starting (${why})` };
  return { text };
}

/** Writes `reviewApp` into the target file (must pass) and `service.yaml` where it passes. */
async function writeConfig(
  deps: CliDeps,
  facts: ReviewFacts,
  clientId: string,
  slug: string | null,
  created: string,
): Promise<void> {
  const target = facts.target as ConfigFile;
  const c = await candidate(deps, target, clientId, slug);
  if ('why' in c) throw new CliError(`${c.why}; ${created}`);
  const writes = [{ file: target, text: c.text }];
  let skipped: string | null = null;
  if (facts.other !== null) {
    const o = await candidate(deps, facts.other, clientId, slug);
    if ('why' in o) skipped = o.why;
    else writes.push({ file: facts.other, text: o.text });
  }
  const written: string[] = [];
  for (const w of writes) {
    try {
      await writePrivateFile(w.file.path, w.text);
    } catch {
      const done = written.length > 0 ? `${written.join(' and ')} was written, ` : '';
      throw new CliError(`could not write ${w.file.path}; ${done}${created}`);
    }
    written.push(w.file.name);
  }
  deps.io.out(`Saved: reviewApp (client ID ${clientId}${slug ? `, slug ${slug}` : ''}) in ${written.join(' and ')}.`);
  if (skipped !== null) {
    deps.io.err(
      `service.yaml is left as it was (${skipped}). An OFS-format install reads host.yaml; a legacy-format one reads service.yaml, and its review actions stay off until reviewApp is there.`,
    );
  }
  if (written.includes('service.yaml')) {
    deps.io.err(
      written.includes(HOST_CONFIG_FILE)
        ? `A scripts/poc-setup.sh rerun rewrites service.yaml and drops reviewApp: run ${SETUP} --restore after one to copy it back from host.yaml.`
        : `A scripts/poc-setup.sh rerun rewrites service.yaml and drops reviewApp: put it back by hand after one (clientId ${clientId}${slug ? `, slug ${slug}` : ''}).`,
    );
  }
}

/** The `reviewApp` lines to add by hand (a slug only when it is a valid one). */
function reviewAppLines(clientId: string, slug: string | null): string[] {
  return ['reviewApp:', `  clientId: ${clientId}`, ...(slug !== null ? [`  slug: ${slug}`] : [])];
}

/**
 * With both files and only one holding `reviewApp`: says so and writes nothing, unless `--restore`
 * asks to copy it from host.yaml into service.yaml (never the other way: host.yaml loses it only by
 * hand, the spec's stop). That copy waits for GitHub to answer that device flow is off.
 */
async function oneFileLacks(
  deps: CliDeps,
  facts: ReviewFacts,
  clientId: string,
  slug: string | null,
  org: string | null,
  restore: boolean,
): Promise<ExitCode> {
  if (facts.target === null || facts.other === null) return EXIT.ok;
  if (facts.inTarget !== null && facts.inOther !== null) return EXIT.ok;
  if (facts.inTarget === null && facts.inOther === null) return EXIT.ok;
  const has = facts.inTarget !== null ? facts.target : facts.other;
  const lacks = facts.inTarget !== null ? facts.other : facts.target;
  if (!restore || lacks !== facts.other) {
    deps.io.err(
      `Only ${has.name} has reviewApp; ${lacks.name} has none, and nothing was written. If you removed it to stop reviews, remove it from ${has.name} too and restart. Otherwise ${
        lacks === facts.other ? `run ${SETUP} --restore, or add` : 'add'
      } these lines to ${lacks.path} by hand:`,
    );
    for (const l of reviewAppLines(clientId, slug)) deps.io.err(`  ${l}`);
    return restore ? EXIT.refused : EXIT.ok;
  }
  const c = await candidate(deps, lacks, clientId, slug);
  if ('why' in c) {
    deps.io.err(`${lacks.name} is left as it was (${c.why}).`);
    return EXIT.refused;
  }
  const p = await probeDeviceFlow(deps, clientId);
  if (p !== 'off') {
    deps.io.err(
      p === 'on'
        ? `device flow is on for client ID ${clientId}: untick "Enable Device Flow" on ${appSettingsUrl(slug, org)} first; nothing was written`
        : p === 'unknown-client'
          ? `GitHub does not know client ID ${clientId}: nothing was written (${SETUP} --replace)`
          : 'could not ask GitHub whether device flow is off; nothing was written',
    );
    return EXIT.refused;
  }
  await writePrivateFile(lacks.path, c.text);
  deps.io.out(`Restored: reviewApp (client ID ${clientId}) in ${lacks.name}, copied from ${has.name}.`);
  return EXIT.ok;
}

/** Waits for the owner to untick "Enable Device Flow", re-asking GitHub after each Enter. */
async function waitForDeviceFlowOff(deps: CliDeps, clientId: string, settings: string): Promise<boolean> {
  for (let i = 0; i <= UNTICK_TRIES; i += 1) {
    const p = await probeDeviceFlow(deps, clientId);
    if (p === 'off') return true;
    if (p === 'unknown-client') throw new CliError(`GitHub does not know client ID ${clientId}; nothing was written`);
    if (i === UNTICK_TRIES) return false;
    deps.io.err(
      p === 'on'
        ? 'device flow is on: a device-flow token needs no client secret, so nothing is written while it is on'
        : 'could not ask GitHub whether device flow is off; nothing is written until it answers',
    );
    const a = await deps.io.prompt(
      `Untick "Enable Device Flow" on ${settings}, click "Save changes", then press Enter (or type q to stop): `,
    );
    if (a === null || a.trim().toLowerCase() === 'q') return false;
  }
  return false;
}

/** What is left by hand: install, restart, check. Never prints the secret. */
function sayNext(deps: CliDeps, slug: string | null, settings: string): void {
  deps.io.out('Next, by hand:');
  deps.io.out(
    `  1. Install it on each app repo (and on each one onboarded later), choosing "Only select repositories": ${slug ? installUrl(slug) : `${settings} → Install App`}`,
  );
  deps.io.out(`     A missing install shows as review-app-not-installed on the first review, with that link.`);
  deps.io.out('  2. Restart the service and the console the usual way (scripts/poc.sh restart).');
  deps.io.out(
    '  3. factory doctor shows the review.* rows: device flow off, the secret file 0600, a client of its own.',
  );
  deps.io.out(
    'Nothing changes for anyone but you until access.fromGitHub: true is merged in the control repo; approve is never on the CLI, MCP or chat.',
  );
}

/**
 * An App already set, no `--replace`: nothing on GitHub changes (spec 9.2) and no file is written,
 * except service.yaml with `--restore` (see `oneFileLacks`).
 */
async function keep(
  deps: CliDeps,
  facts: ReviewFacts,
  current: RawReviewApp,
  org: string | null,
  urls: string[],
  restore: boolean,
): Promise<ExitCode> {
  const id = shownId(current.clientId);
  const slug = shownSlug(current.slug);
  const settings = appSettingsUrl(slug, org);
  deps.io.out(`The review App already set (client ID ${id}) is kept; nothing on GitHub changed.`);
  let code: ExitCode = EXIT.ok;
  if (current.clientId !== null && ClientIdSchema.safeParse(current.clientId).success) {
    code = await oneFileLacks(deps, facts, current.clientId, slug, org, restore);
  } else if (restore) {
    deps.io.err('reviewApp.clientId is missing or malformed: nothing to restore, and nothing was written');
    code = EXIT.refused;
  }
  const saved = await readSavedClientId(deps);
  if (saved !== current.clientId || !(await isFile(reviewSecretPath(deps)))) {
    deps.io.err(
      `No client secret is saved for it in ${reviewSecretPath(deps)}: the console cannot send reviews. ${SETUP} --replace makes a new App and saves its secret.`,
    );
  }
  const callbacks = reviewCallbackUrls(urls);
  deps.io.out(`Check these callback URLs are on its page (${settings}); add any that is missing by hand:`);
  for (const c of callbacks) deps.io.out(`  ${c}`);
  deps.io.out('GitHub has no API to change them. Never add them to the sign-in App or the remote door App.');
  if (urls.length > 0) void deps.openUrl?.(settings);
  if (slug !== null) deps.io.out(`Install it on each app repo ("Only select repositories"): ${installUrl(slug)}`);
  deps.io.out(`To make a new App instead: ${SETUP} --replace.`);
  return code;
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isFile();
  } catch {
    return false;
  }
}

/** The client ID the saved review secret belongs to; null when not recorded or malformed. */
async function readSavedClientId(deps: CliDeps): Promise<string | null> {
  let text: string | null;
  try {
    text = await readPrivateFile(reviewSecretAppPath(deps));
  } catch (e) {
    if (e instanceof LocalFileError) throw new CliError(e.message);
    throw e;
  }
  const id = text?.trim() ?? '';
  return ClientIdSchema.safeParse(id).success ? id : null;
}

export async function setupReviewCommand(deps: CliDeps, o: SetupReviewOptions): Promise<ExitCode> {
  const agent = agentSessionRefusal(deps, 'setup review');
  if (agent) throw new CliError(agent);
  const signIn = await readSignInFacts(deps);
  const facts = reviewFacts(signIn);
  if (facts.target === null) {
    throw new CliError('no host.yaml or service.yaml for this factory: run scripts/poc-setup.sh first');
  }
  const org = o.org ?? signIn.organisation;
  if (org !== null && !OrgSchema.safeParse(org).success) throw new CliError('--org is not a GitHub account name');
  const callbacks = reviewCallbackUrls(o.urls ?? []);
  const current = facts.inTarget ?? facts.inOther;
  if (o.restore === true && (o.replace === true || o.public === true || o.name !== undefined)) {
    deps.io.err('--restore copies the review App already set; it does not go with --replace, --public or --name');
    return EXIT.refused;
  }
  if (current !== null && o.replace !== true) {
    if (o.public === true || o.name !== undefined) {
      deps.io.err(
        `a review App is already set (client ID ${shownId(current.clientId)}): --public and --name make a new App, add --replace`,
      );
      return EXIT.refused;
    }
    return keep(deps, facts, current, org, o.urls ?? [], o.restore === true);
  }
  if (o.restore === true) {
    deps.io.err('no reviewApp in host.yaml or service.yaml: nothing to restore, and nothing was created');
    return EXIT.refused;
  }
  // D4 (spec 8.2): private until a second account has tried to authorise it; only then --public --replace.
  if (o.public === true && current === null) {
    deps.io.err(
      'the review App starts private (D4): once a second account cannot authorise it, run --public --replace',
    );
    return EXIT.refused;
  }

  if (!deps.io.isInteractive()) {
    throw new CliError(`${SETUP} needs you at a terminal and a browser: run it in your own terminal`);
  }
  const name = o.name ?? defaultReviewAppName(signIn.account);
  if (!AppNameSchema.safeParse(name).success) {
    throw new CliError(`--name must be 1-${APP_NAME_MAX} letters, digits, spaces, dots, dashes or underscores`);
  }
  // Before anything exists on GitHub: reviewApp must let the service start on the files as they are.
  const pre = await candidate(deps, facts.target, PLACEHOLDER_CLIENT_ID, null);
  if ('why' in pre) throw new CliError(`${pre.why}; nothing was created`);
  const ownerId = configOwnerId(signIn);
  if (org === null && ownerId === null) {
    throw new CliError(
      'no organisation and no owner.id in the config, so the new App’s account could not be checked: nothing was created',
    );
  }
  const code = await manifestCode(
    deps,
    (redirectUrl) =>
      reviewManifest({ name, account: signIn.account, callbacks, redirectUrl, public: o.public === true }),
    org,
    o.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    LABELS,
  );
  // The secret comes back once; it stays in memory until device flow is known to be off.
  let secret = '';
  const app = await convertManifest(deps, code, org, async (s, _id, made) => {
    // GitHub's answer must name the account and the permissions: an answer without them is refused.
    const bad = made.permissions.filter((p) => !ALLOWED_PERMISSIONS.has(p));
    const foreign =
      org !== null && made.ownerLogin === null
        ? 'does not say which account it is on'
        : org !== null && made.ownerLogin !== null && made.ownerLogin.toLowerCase() !== org.toLowerCase()
          ? `is on another GitHub account (${made.ownerLogin}), not ${org}`
          : org === null && made.ownerId === null
            ? 'does not say which account it is on'
            : org === null && made.ownerId !== ownerId
              ? `is on another GitHub account (${made.ownerLogin ?? 'unknown'}), not the owner's`
              : bad.length > 0
                ? `has permissions beyond pull_requests: write (${bad.join(', ')})`
                : !made.permissions.includes('pull_requests:write')
                  ? 'does not say it has pull_requests: write'
                  : null;
    if (foreign !== null) {
      throw new CliError(
        `the App GitHub made ${foreign}: nothing was saved. Delete it on that account's GitHub Apps page and run ${SETUP} again`,
      );
    }
    secret = s;
  });
  const settings = appSettingsUrl(app.slug, org);
  deps.io.out(
    `Created the review App ${line(app.slug)} (client ID ${app.clientId}): pull requests write only, ${o.public === true ? 'public' : 'only on this account'}.`,
  );
  const lost = `the App exists but its secret was not kept: delete it on ${settings} and run ${SETUP} again`;
  if (!(await waitForDeviceFlowOff(deps, app.clientId, settings))) {
    deps.io.err(`device flow is not known to be off, so nothing was written; ${lost}`);
    return EXIT.refused;
  }
  deps.io.out('Device flow is off, as it must be.');
  // The browser wait can take minutes: write into the files as they are now.
  const fresh = reviewFacts(await readSignInFacts(deps));
  if (fresh.target === null) throw new CliError(`the config files are gone; ${lost}`);
  const old = fresh.inTarget?.clientId ?? fresh.inOther?.clientId ?? null;
  await writeConfig(deps, fresh, app.clientId, app.slug, lost);
  try {
    await writePrivateFile(reviewSecretPath(deps), secret);
    await writePrivateFile(reviewSecretAppPath(deps), `${app.clientId}\n`);
  } catch {
    throw new CliError(
      `could not write ${reviewSecretPath(deps)}; reviewApp is written. Generate a new client secret on ${settings}, or run ${SETUP} --replace`,
    );
  }
  deps.io.out(
    `Saved: its client secret to ${reviewSecretPath(deps)} (0600), for the console only. It is never printed.`,
  );
  deps.io.out(`Look on ${settings}: "Expire user authorization tokens" on, device flow off, these callback URLs:`);
  for (const c of callbacks) deps.io.out(`  ${c}`);
  if (old !== null && old !== app.clientId) {
    deps.io.out(
      `The old review App (client ID ${shownId(old)}) is no longer used after the restart: delete it on ${appSettingsUrl(null, org)}.`,
    );
  }
  sayNext(deps, app.slug, settings);
  return EXIT.ok;
}

/** The config's `owner.id`: with no `--org`, the new App must be on that account. */
function configOwnerId(signIn: SignInFacts): number | null {
  for (const f of signIn.files) {
    const id = parseDocument(f.text).getIn(['owner', 'id']);
    if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) return id;
  }
  return null;
}

// ---- factory doctor ----

async function secretFileRow(deps: CliDeps): Promise<DoctorRow & { present: boolean }> {
  const path = reviewSecretPath(deps);
  const check = 'review.secret-file';
  let st: Awaited<ReturnType<typeof lstat>>;
  try {
    st = await lstat(path);
  } catch {
    return {
      check,
      status: 'warn',
      detail: `${path} is missing: the console cannot send reviews (${SETUP} --replace)`,
      present: false,
    };
  }
  const problem = (detail: string) => ({ check, status: 'problem' as const, detail, present: true });
  if (!st.isFile()) return problem(`${path} is not a regular file (a link or folder)`);
  const mode = st.mode & 0o777;
  if ((mode & 0o077) !== 0) return problem(`${path} is ${mode.toString(8)}, must be 600: chmod 600 ${path}`);
  if (typeof process.getuid === 'function' && st.uid !== process.getuid())
    return problem(`${path} is not owned by you`);
  return { check, status: 'ok', detail: `${path}, 0600 and yours (not read)`, present: true };
}

async function secretAppRow(deps: CliDeps, clientId: string | null, secretOk: boolean): Promise<DoctorRow> {
  const check = 'review.secret-app';
  if (!secretOk) return { check, status: 'unknown', detail: 'no usable secret file to check' };
  let saved: string | null;
  try {
    saved = await readSavedClientId(deps);
  } catch (e) {
    if (e instanceof CliError) return { check, status: 'problem', detail: e.message };
    throw e;
  }
  if (saved === null) {
    return {
      check,
      status: 'problem',
      detail: `which App the secret belongs to is not recorded in ${reviewSecretAppPath(deps)}: ${SETUP} --replace`,
    };
  }
  if (saved !== clientId) {
    return {
      check,
      status: 'problem',
      detail: `the secret is for client ID ${saved}, the config names ${shownId(clientId)}: every review would fail (${SETUP} --replace)`,
    };
  }
  return { check, status: 'ok', detail: `the secret is for client ID ${saved}` };
}

/** The clients the review App must not be, read from the file `reviewApp` came from. */
function clashes(file: ConfigFile, clientId: string): string[] {
  const doc = parseDocument(file.text);
  const id = (path: string[]) => {
    const v = str(doc.getIn(path));
    return v === null ? undefined : { clientId: v };
  };
  const mcpPublic = id(['mcp', 'public', 'clientId']);
  return reviewAppClashes(
    { clientId },
    {
      githubApp: id(['githubApp', 'clientId']) ?? { clientId: '' },
      identityApp: id(['identityApp', 'clientId']),
      oauth: id(['oauth', 'clientId']),
      mcp: mcpPublic ? { public: mcpPublic } : undefined,
    },
  );
}

/**
 * The six `review.*` rows (spec 4.4): the client, not another App's, device flow off, the secret file
 * (mode only, never read), whose secret it is, and the callbacks to compare by hand. None when no file
 * has `reviewApp` and no review secret file is here.
 */
export async function reviewDoctorRows(
  deps: CliDeps,
  signIn: SignInFacts,
  o: DoctorOptions = {},
): Promise<DoctorRow[]> {
  const facts = reviewFacts(signIn);
  const source =
    facts.target && facts.inTarget
      ? { file: facts.target, app: facts.inTarget }
      : facts.other && facts.inOther
        ? { file: facts.other, app: facts.inOther }
        : null;
  const secret = await secretFileRow(deps);
  const { present, ...secretRow } = secret;
  if (source === null) {
    if (!present) return [];
    return [
      {
        check: 'review.client',
        status: 'warn',
        detail: `no reviewApp in host.yaml or service.yaml, but a review client secret is here: ${SETUP}, or remove ${reviewSecretPath(deps)}`,
      },
      secretRow,
    ];
  }
  const rows: DoctorRow[] = [];
  const clientId = source.app.clientId;
  const slug = shownSlug(source.app.slug);
  const valid = clientId !== null && ClientIdSchema.safeParse(clientId).success;
  if (!valid) {
    rows.push({
      check: 'review.client',
      status: 'problem',
      detail: `${source.file.name}: reviewApp.clientId is missing or malformed`,
    });
  } else {
    const t = facts.inTarget;
    const s = facts.inOther;
    const disagree =
      facts.other !== null && (t === null || s === null || t.clientId !== s.clientId)
        ? t === null || s === null
          ? `only ${t === null ? 'service.yaml' : 'host.yaml'} has reviewApp: an OFS-format install reads host.yaml, a legacy-format one service.yaml. If you removed it to stop reviews, remove it from ${t === null ? 'service.yaml' : 'host.yaml'} too; otherwise ${t === null ? 'add it to host.yaml by hand' : `${SETUP} --restore copies it into service.yaml`}`
          : 'host.yaml and service.yaml name a different reviewApp (host.yaml is checked here)'
        : null;
    rows.push(
      disagree === null
        ? {
            check: 'review.client',
            status: 'ok',
            detail: `client ID ${clientId}${slug ? ` (${slug})` : ''}, in ${source.file.name}`,
          }
        : { check: 'review.client', status: 'warn', detail: `client ID ${clientId}; ${disagree}` },
    );
  }
  const c = valid ? clashes(source.file, clientId) : [];
  rows.push(
    !valid
      ? { check: 'review.not-other-apps', status: 'unknown', detail: 'no client ID to compare' }
      : c.length > 0
        ? {
            check: 'review.not-other-apps',
            status: 'problem',
            detail: `reviewApp.clientId ${c.join(', ')}: a review token must be a token class of its own (${SETUP} --replace)`,
          }
        : {
            check: 'review.not-other-apps',
            status: 'ok',
            detail: 'not the factory App, the sign-in App, the MCP door’s client or the remote door App',
          },
  );
  if (!valid) {
    rows.push({ check: 'review.device-flow', status: 'unknown', detail: 'no client ID to ask about' });
  } else if (o.offline) {
    rows.push({ check: 'review.device-flow', status: 'unknown', detail: 'not asked (--offline)' });
  } else {
    const d = await probeDeviceFlow(deps, clientId);
    const settings = appSettingsUrl(slug, signIn.organisation);
    rows.push(
      d === 'off'
        ? { check: 'review.device-flow', status: 'ok', detail: 'off, as it must be (GitHub knows the client ID)' }
        : d === 'on'
          ? {
              check: 'review.device-flow',
              status: 'problem',
              detail: `on: untick "Enable Device Flow" on ${settings} now. A device-flow token needs no client secret`,
            }
          : d === 'unknown-client'
            ? {
                check: 'review.device-flow',
                status: 'problem',
                detail: `GitHub does not know client ID ${clientId} (deleted?): ${SETUP} --replace`,
              }
            : { check: 'review.device-flow', status: 'unknown', detail: 'could not reach github.com' },
    );
  }
  rows.push(secretRow);
  rows.push(await secretAppRow(deps, valid ? clientId : null, secretRow.status === 'ok'));
  rows.push({
    check: 'review.callbacks',
    status: 'look',
    detail: `on the App’s page (${appSettingsUrl(slug, signIn.organisation)}): ${REVIEW_LOOPBACK_CALLBACK} and "<https origin>${REVIEW_CALLBACK_PATH}" for each served console URL, nothing else; pull requests write only; "Expire user authorization tokens" on; installed on "Only select repositories"`,
  });
  return rows;
}
