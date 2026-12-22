// `factory accept <key>` and `factory request [--wait]` (plan §1, §10; security 5, decision 24).
// Accept prints the whole brief, asks the person to type the key (only at a terminal, never from
// piped input or an agent's shell: review M2), then sends a GitHub user token
// (cached for at most 8 hours) with the brief's version and the hash of exactly what was shown.
// v0.3 §3.8: this is the only door where accept completes (MCP and Slack hand over to
// `factory accept <key>`); it covers a first accept, a waiting run's changed criteria, an
// onboarding estimate and each Program child. Without a terminal it refuses before any call.

import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  type ActionOutput,
  type ApiClient,
  ApiError,
  BriefBodySchema,
  briefSha256,
  DESIGN_LIMITS,
  type Design,
  type UndoInput,
  type UndoOutput,
} from '@asf/api';

import { answerDraftCommand, draftQuestions } from '../answer-command.js';
import { resolveApp } from '../app.js';
import { bodyUserToken, dropBodyUserToken } from '../connect.js';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line, renderBrief, renderItemHeader } from '../render.js';
import { renderUndo, undoCommandOf } from '../render-undo.js';

type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;

export async function itemStatus(client: ApiClient, key: string, sinceLogId?: number): Promise<ItemStatus> {
  const s = await client.status(sinceLogId === undefined ? { key } : { key, sinceLogId });
  if (s.kind !== 'item') throw new CliError('the service answered status without the item');
  return s;
}

/**
 * Set in the shell of an agent (Claude Code's Bash tool sets `CLAUDECODE`): the typed key must
 * come from a person, so accept refuses to ask for it there (review M2).
 */
export const AGENT_ENV_MARKERS = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'] as const;

/**
 * GH-115 part 3: why a decision (`accept`, `adjust`, `cancel`) refuses in this shell, or null: any
 * `AGENT_ENV_MARKERS` variable set means an agent's shell, which must not use the owner's token to
 * decide. Checked before any call to the service.
 */
export function agentSessionRefusal(deps: CliDeps, verb = 'accept'): string | null {
  const marker = AGENT_ENV_MARKERS.find((m) => (deps.env[m] ?? '') !== '');
  if (marker) return `${verb} refuses to run inside an agent session (${marker} is set): run it in your own terminal`;
  return null;
}

/** Why the typed key cannot be asked for here, or null when a person is at a terminal. */
export function typedKeyRefusal(deps: CliDeps, verb = 'accept'): string | null {
  const agent = agentSessionRefusal(deps, verb);
  if (agent) return agent;
  if (!deps.io.isInteractive()) {
    return `${verb} needs a person at a terminal: stdin and stdout must be a TTY (piped input is never read)`;
  }
  return null;
}

/** A refusal that may be about the user token itself: drop the cache so the next accept signs in again. */
export function isUserTokenRefusal(e: ApiError): boolean {
  if (e.code !== 'refused') return false;
  return e.rule === undefined || /token|user|login|owner|session|forge/.test(e.rule);
}

/**
 * The draft brief of `s`, printed whole, and the hash of exactly what was printed. Refuses (nothing
 * sent) when there is no draft, its route cannot be accepted, it has expired, or the printed text
 * is not what its stored hash names. GH-115 part 3: `factory adjust --answer` shows it the same way.
 */
export function showDraftBrief(
  deps: CliDeps,
  key: string,
  s: ItemStatus,
): { brief: NonNullable<ItemStatus['brief']>; sha256: string } {
  const b = s.brief;
  if (!b) throw new CliError(`${key} has no brief yet (state ${s.item.state})`, EXIT.refused);
  if (b.status !== 'draft') throw new CliError(`${key}'s brief is ${b.status}: nothing to accept`, EXIT.refused);

  deps.io.out(renderBrief(key, b));
  deps.io.out('');
  if (!b.acceptable) {
    throw new CliError(`this service cannot accept route ${b.route}: nothing accepted`, EXIT.refused);
  }
  if (Date.parse(b.expiresAt) <= deps.now().getTime()) {
    throw new CliError(`${key}'s brief expired at ${b.expiresAt}`, EXIT.refused);
  }
  // The hash names exactly the text printed above; a mismatch means what was shown is not what
  // the service would accept, so nothing is sent. The body is the view without its view-only
  // fields, read back through the brief body's schema, so every served field (`network`,
  // `crossApp`, any later one) is hashed and none is dropped by picking fields here.
  const {
    version: _version,
    status: _status,
    sha256: _shown,
    acceptable: _acceptable,
    expiresAt: _expiresAt,
    ...served
  } = b;
  const body = BriefBodySchema.safeParse(served);
  if (!body.success) {
    throw new CliError('the brief shown is not a valid brief body: nothing accepted', EXIT.refused);
  }
  const sha256 = briefSha256(body.data);
  if (sha256 !== b.sha256) {
    throw new CliError('the brief shown does not match its stored hash: nothing accepted', EXIT.refused);
  }
  return { brief: b, sha256 };
}

export async function acceptFlow(
  deps: CliDeps,
  client: ApiClient,
  key: string,
  prefetched?: ItemStatus,
): Promise<ExitCode> {
  const s = prefetched ?? (await itemStatus(client, key));
  const { brief: b, sha256 } = showDraftBrief(deps, key, s);

  const refusal = typedKeyRefusal(deps);
  if (refusal) throw new CliError(`${refusal}. Nothing accepted.`, EXIT.refused);
  const asked = draftQuestions(s);
  // Only where the build is the first step: on the other routes a plain accept answers nothing.
  if (asked > 0 && (b.route === 'direct' || b.route === 'brief')) {
    deps.io.out(
      'Accepting takes the suggested answers (in [brackets]); a question without one is left to the builder.',
    );
    deps.io.out(`To change them: ${answerDraftCommand(key, asked)}`);
    deps.io.out('');
  }
  const typed = (await deps.io.prompt(`Type ${key} to accept this brief (anything else cancels): `))?.trim();
  if (typed !== key) {
    deps.io.err('Not accepted.');
    return EXIT.refused;
  }

  const userToken = await bodyUserToken(deps);
  try {
    const r = await client.accept({ key, confirmKey: typed, version: b.version, sha256, userToken });
    deps.io.out(`Accepted ${r.key}: run ${r.runId} is ${r.state}. Follow it: factory status ${r.key} --watch`);
    return EXIT.ok;
  } catch (e) {
    if (e instanceof ApiError && isUserTokenRefusal(e)) {
      const said = await dropBodyUserToken(deps, e, userToken, 'accept');
      if (said) deps.io.err(said);
    }
    throw e;
  }
}

/**
 * v0.3 §3.8: piped stdin is not a typed key. `factory accept` runs this before it connects, so
 * without a person at a terminal nothing is read or sent.
 */
export function assertTypedKeyPossible(deps: CliDeps): void {
  const refusal = typedKeyRefusal(deps);
  if (refusal) throw new CliError(`${refusal}. Nothing accepted.`, EXIT.refused);
}

export async function askUndo(client: ApiClient, input: UndoInput): Promise<UndoOutput> {
  if (!client.undo) throw new CliError('this client cannot undo');
  return client.undo(input);
}

/** V1 plan, item 7: an undo's brief is accepted only below the lists that were worked out for it. */
export async function acceptShownUndo(
  deps: CliDeps,
  client: ApiClient,
  input: UndoInput,
  shown: { key: string; version: number; sha256: string },
  s: ItemStatus,
): Promise<ExitCode> {
  if (s.item.key !== shown.key || s.brief?.version !== shown.version || s.brief.sha256 !== shown.sha256) {
    throw new CliError(
      `${s.item.key} changed since it was worked out: nothing accepted; ask again: ${undoCommandOf(input)}`,
      EXIT.refused,
    );
  }
  return acceptFlow(deps, client, s.item.key, s);
}

export async function acceptCommand(deps: CliDeps, client: ApiClient, key: string): Promise<ExitCode> {
  assertTypedKeyPossible(deps);
  const s = await itemStatus(client, key);
  const undo = s.brief?.status === 'draft' ? s.brief.undo : undefined;
  if (!undo) return acceptFlow(deps, client, key, s);
  // The brief holds no lists, and every other door sends the person here: ask for them again. While the
  // app is as it was, the answer is this same request; after that this one could not run any more.
  const input = undo.kind === 'take-back' ? { key: undo.key } : { app: s.item.app, to: undo.commit };
  const r = await askUndo(client, input);
  deps.io.out(renderUndo(r));
  if (r.state !== 'triaged') {
    throw new CliError(`${key} was worked out for the app as it was before: nothing accepted`, EXIT.refused);
  }
  deps.io.out('');
  return acceptShownUndo(deps, client, input, r, s);
}

export interface RequestOptions {
  app?: string;
  wait?: boolean;
  /** Minutes `--wait` waits for triage. */
  timeout?: number;
  /**
   * Parity (the console's "Attach a design", the MCP `request` tool's `design`): a local HTML file,
   * the person's own static mock, sent as `request.input.design`. The service checks it and refuses
   * the whole request when it breaks a rule; nothing is created then.
   */
  design?: string;
}

export const DEFAULT_WAIT_MINUTES = 20;

/**
 * Reads `--design <file>` as `request.input.design` (NP-D1): a regular file of UTF-8 text, not
 * empty, starting with markup (`<`), at most `DESIGN_LIMITS.htmlBytes`. Only the shape and the size are checked here, before
 * anything is sent; the service applies the design rules (`designProblem`) and names the one broken.
 */
export async function readDesignFile(deps: Pick<CliDeps, 'cwd'>, file: string): Promise<Design> {
  const path = resolve(deps.cwd, file);
  const st = await stat(path).catch(() => null);
  if (!st?.isFile()) throw new CliError(`--design: ${file} is not a file`);
  if (st.size > DESIGN_LIMITS.htmlBytes) {
    throw new CliError(`--design: ${file} is over ${DESIGN_LIMITS.htmlBytes / 1024} KB (one static HTML page)`);
  }
  let body: string;
  try {
    body = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path));
  } catch {
    throw new CliError(`--design: ${file} is not UTF-8 text`);
  }
  if (!body.trim()) throw new CliError(`--design: ${file} is empty`);
  // Parity review: an HTML page starts with markup; any other text file (notes, a config) is not sent.
  if (!body.trimStart().startsWith('<')) throw new CliError(`--design: ${file} is not an HTML page`);
  return { kind: 'html', body };
}

export async function requestCommand(
  deps: CliDeps,
  client: ApiClient,
  words: readonly string[],
  o: RequestOptions,
): Promise<ExitCode> {
  const text = words.join(' ').trim();
  if (!text) throw new CliError('nothing to request: factory request "<text>"');
  // Read before the app is resolved or anything is sent: a bad file creates nothing.
  const design = o.design === undefined ? undefined : await readDesignFile(deps, o.design);
  const app = await resolveApp(deps, client, o.app);
  const r = await client.request(design ? { app, text, design } : { app, text });
  deps.io.out(`${r.key} created for ${app}${design ? ' with your design' : ''}; triage is running.`);
  // v0.8 (3.2): the item lives in the tracker; its link, never a title.
  if (r.url) deps.io.out(`Tracker: ${line(r.url)}`);
  if (!o.wait) {
    deps.io.out(`Follow it: factory status ${r.key} --watch`);
    return EXIT.ok;
  }

  const deadline = deps.now().getTime() + (o.timeout ?? DEFAULT_WAIT_MINUTES) * 60_000;
  let s = await itemStatus(client, r.key);
  while (s.item.state === 'created') {
    if (deps.now().getTime() >= deadline) {
      throw new CliError(`triage of ${r.key} has not ended; check later: factory status ${r.key}`, EXIT.refused);
    }
    await deps.sleep(deps.pollMs);
    s = await itemStatus(client, r.key);
  }
  if (s.item.state === 'triaged' && s.brief?.status === 'draft') {
    deps.io.out('');
    return acceptFlow(deps, client, r.key, s);
  }
  deps.io.out(renderItemHeader(s, deps.now()));
  return s.item.state === 'failed' || s.item.state === 'cancelled' ? EXIT.refused : EXIT.ok;
}
