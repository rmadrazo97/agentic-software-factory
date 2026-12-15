// Run-, app- (v0.8) and factory-level controls (plan §10, invariant 16), `retry`, `close`, `needs-you`, `config`.
import {
  type ApiClient,
  ApiError,
  KEY_BLOCK_DAYS,
  type LocalModeView,
  type OperationsView,
  type PersonCloseReason,
} from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { suggestionsBlock } from '../learn.js';
import { line, renderConfig, renderNeedsYou } from '../render.js';
import { renderReplay } from '../render-launch.js';
import { renderOperations } from '../render-operations.js';
import { OPERATIONS_UNREADABLE_LINE, type OperationsRead, readOperations, vmToolchainsOf } from './status.js';

// plan-ofs WP7b (WP7a Q9): on an OFS install a stop is carried into code (a stop PR the service
// opens), and once the code holds it `factory resume` opens a resume PR; runs start only when that is
// merged and applied. The lines below say so there. A legacy install (`operations` not served)
// prints exactly what it printed before.
const OFS_STOP_LINE =
  'The service also opens a stop PR that holds this stop in code (x-asf.operations); once that is merged, `factory resume` opens a resume PR, and runs start when the resume PR is merged. `factory operations` shows both.';
const OFS_PAUSED_LINE = 'Paused: no run starts until it is resumed. A live step runs on; `factory kill --all` ends it.';

/** The service's app-name pattern for a `pausedApps` entry: a name outside it gets no stop PR. */
const PR_APP_RE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;

/** What carries this stop into code on OFS: a stop PR, the code already, or (an odd app name) nothing. */
function stopLine(v: OperationsView, app?: string): string | null {
  if (scopeOf(v, app)?.codePaused) {
    return 'The applied code already holds this stop (x-asf.operations), so no stop PR is needed; `factory resume` opens a resume PR, and runs start when it is merged.';
  }
  if (app !== undefined && !PR_APP_RE.test(app)) return null;
  return OFS_STOP_LINE;
}

/** The view when served; null on legacy or when it could not be read. */
const viewOf = (r: OperationsRead): OperationsView | null => (r.kind === 'served' ? r.view : null);

/** Review of #213: the resume PR line, only when one is recorded; else what to do if none appears. */
function resumePrLine(pr: OperationsView['scopes'][number]['resumePr'] | undefined, who: string): string {
  if (pr === null || pr === undefined) {
    return 'No resume PR is recorded yet; if none appears in `factory operations`, run `factory resume` again.';
  }
  const which = pr === 'pending' ? 'is being opened' : `is open: #${pr.number} ${line(pr.url)}`;
  return `A resume PR clearing it ${which}; ${who} start once it is merged and applied. \`factory operations\` shows it.`;
}

function scopeOf(v: OperationsView, app?: string): OperationsView['scopes'][number] | undefined {
  return v.scopes.find((s) =>
    app === undefined ? s.scope.kind === 'factory' : s.scope.kind === 'app' && s.scope.app === app,
  );
}

/**
 * `kill <key>`, `kill --app <name>` (v0.8 3.1, inv-83) or `kill --all`: exactly one target. An app
 * kill blocks that app's claims, cancels its active runs and destroys their sandboxes; another
 * app's step runs on.
 */
export async function killCommand(
  deps: CliDeps,
  client: ApiClient,
  key: string | undefined,
  o: { all?: boolean; app?: string },
): Promise<ExitCode> {
  const targets = [key !== undefined, o.app !== undefined, o.all === true].filter(Boolean).length;
  if (targets > 1) throw new CliError('kill takes one of a key, --app <name> or --all');
  if (targets === 0) {
    throw new CliError('kill needs a key, --app <name> to stop one app, or --all to pause and end the live step');
  }
  const r = await client.kill(key ? { key } : o.app ? { app: o.app } : { all: true });
  if (o.app)
    deps.io.out(
      `App ${line(o.app)} killed: no run of it is claimed and its active runs are cancelled; other apps run on.`,
    );
  if (r.cancelled.length === 0) deps.io.out('No run was cancelled.');
  for (const c of r.cancelled) deps.io.out(`Cancelled ${c.key} (run ${c.runId}).`);
  if (r.killedLiveStep) deps.io.out('The live step was ended.');
  // plan-ofs WP7b: an app or factory stop on an OFS install is carried into code as well.
  const read: OperationsRead = key === undefined ? await readOperations(client) : { kind: 'legacy' };
  const ofs = viewOf(read);
  if (r.paused)
    deps.io.out(
      ofs
        ? 'The factory is paused: no run starts until it is resumed.'
        : 'The factory is paused: no run starts until `factory resume`.',
    );
  const carried = ofs ? stopLine(ofs, o.app) : null;
  if (carried) deps.io.out(carried);
  if (read.kind === 'unreadable') deps.io.out(OPERATIONS_UNREADABLE_LINE);
  return EXIT.ok;
}

export async function pauseCommand(deps: CliDeps, client: ApiClient): Promise<ExitCode> {
  await client.pause({});
  const read = await readOperations(client);
  const ofs = viewOf(read);
  if (!ofs) {
    deps.io.out('Paused: no run starts until `factory resume`. A live step runs on; `factory kill --all` ends it.');
    if (read.kind === 'unreadable') deps.io.out(OPERATIONS_UNREADABLE_LINE);
    return EXIT.ok;
  }
  deps.io.out(OFS_PAUSED_LINE);
  const carried = stopLine(ofs);
  if (carried) deps.io.out(carried);
  return EXIT.ok;
}

export async function resumeCommand(deps: CliDeps, client: ApiClient, o: { app?: string } = {}): Promise<ExitCode> {
  if (o.app) {
    const r = await client.resume({ app: o.app });
    const read = await readOperations(client);
    const ofs = viewOf(read);
    const app = ofs ? scopeOf(ofs, o.app) : undefined;
    if (app?.codePaused) {
      deps.io.out(
        `App ${line(o.app)}: its emergency stop is lifted, but the applied code still pauses it (x-asf.operations.pausedApps).`,
      );
      deps.io.out(resumePrLine(app.resumePr, 'its runs'));
    } else {
      deps.io.out(`App ${line(o.app)} resumed: its runs may be claimed again.`);
    }
    if (r.paused) {
      // WP7a Q9: on OFS the code may hold the factory's stop: then only a resume PR lifts it.
      const f = ofs ? scopeOf(ofs) : undefined;
      deps.io.out(
        f?.codePaused
          ? 'The factory is still paused in code (x-asf.operations.paused): `factory resume` opens a resume PR, and runs start once it is merged and applied.'
          : 'The factory is still paused: no run starts until `factory resume`.',
      );
    }
    if (read.kind === 'unreadable') deps.io.out(OPERATIONS_UNREADABLE_LINE);
    return EXIT.ok;
  }
  const r = await client.resume({});
  // A legacy service always answers `paused: false`; true means the applied code holds the stop.
  const read = await readOperations(client);
  const ofs = viewOf(read);
  const held = ofs ? ofs.scopes.filter((s) => s.codePaused) : [];
  if (!r.paused && held.length === 0) {
    deps.io.out('Resumed: queued runs may start; every app kill is lifted.');
    if (read.kind === 'unreadable') deps.io.out(OPERATIONS_UNREADABLE_LINE);
    return EXIT.ok;
  }
  const names = held.map((s) => (s.scope.kind === 'factory' ? 'the factory' : `app ${line(s.scope.app)}`));
  deps.io.out(
    `Emergency stops lifted, but the applied code still holds a stop (x-asf.operations)${names.length > 0 ? `: ${names.join(', ')}` : ''}.`,
  );
  // The resume of everything is recorded on the factory scope.
  deps.io.out(resumePrLine(ofs ? scopeOf(ofs)?.resumePr : null, 'runs'));
  if (read.kind === 'unreadable') deps.io.out(OPERATIONS_UNREADABLE_LINE);
  return EXIT.ok;
}

/** plan-ofs WP7b: `operations [--json]`, the optional `operations` action (OFS installs only). */
export async function operationsCommand(deps: CliDeps, client: ApiClient, o: { json?: boolean }): Promise<ExitCode> {
  if (!client.operations) throw new CliError('this client cannot read operations');
  let v: OperationsView;
  try {
    v = await client.operations({});
  } catch (e) {
    if (e instanceof ApiError && e.code === 'not-found') {
      throw new CliError(
        'operations is served only on an install whose applied tree is OFS (.factory/factory.yaml); this one runs a legacy tree',
      );
    }
    throw e;
  }
  deps.io.out(o.json ? JSON.stringify(v, null, 2) : renderOperations(v));
  return EXIT.ok;
}

export async function retryCommand(deps: CliDeps, client: ApiClient, key: string): Promise<ExitCode> {
  const r = await client.retry({ key });
  // GH-118: a failed triage runs again from the stored request text; nothing to type again.
  if (r.state === 'created') deps.io.out(`${r.key}: triage runs again from the stored request text.`);
  // GH-104 spec 3: a run parked by an incomplete verify verifies its pull request head again.
  else if (r.state === 'waiting')
    deps.io.out(
      `${r.key}: run ${r.runId} is verifying again on its existing pull request head; nothing is rebuilt and no pull request is opened.`,
    );
  else deps.io.out(`${r.key}: new run ${r.runId} is ${r.state}, from the same accepted brief and limits.`);
  return EXIT.ok;
}

/**
 * v0.5 3.3: closes an undecided agent-raised item. The answer names the reason and how long the
 * item's dedupe key stays blocked; never the raised title, text or key (inv-41).
 */
export async function closeCommand(
  deps: CliDeps,
  client: ApiClient,
  key: string,
  o: { reason: PersonCloseReason },
): Promise<ExitCode> {
  const r = await client.close({ key, reason: o.reason });
  deps.io.out(
    `${r.key}: ${r.state} (${r.reason}). The agent cannot raise the same finding again for ${KEY_BLOCK_DAYS[r.reason]} days.`,
  );
  return EXIT.ok;
}

/**
 * v0.8 3.6 (inv-80): `replay --runner <name> [--set <id>]`, Ship level. Prints the worst-case cost
 * first, then the set and, once scored, the table. Keys and counts only; it publishes nothing.
 */
export async function replayCommand(
  deps: CliDeps,
  client: ApiClient,
  o: { runner: string; set?: string; json?: boolean },
): Promise<ExitCode> {
  const r = await client.replay(o.set ? { runner: o.runner, set: o.set } : { runner: o.runner });
  deps.io.out(o.json ? JSON.stringify(r, null, 2) : renderReplay(r));
  return EXIT.ok;
}

export async function needsYouCommand(
  deps: CliDeps,
  client: ApiClient,
  o: { app?: string; json?: boolean },
): Promise<ExitCode> {
  const r = await client.needsYou(o.app ? { app: o.app } : {});
  // AU-17: rule suggestions under the rows, only while the service serves them (JSON unchanged).
  deps.io.out(o.json ? JSON.stringify(r, null, 2) : renderNeedsYou(r) + (await suggestionsBlock(client, o.app)));
  return EXIT.ok;
}

export async function configCommand(
  deps: CliDeps,
  client: ApiClient,
  o: { refresh?: boolean; json?: boolean },
): Promise<ExitCode> {
  const r = await client.config(o.refresh ? { refresh: true } : {});
  if (o.json) {
    deps.io.out(JSON.stringify(r, null, 2));
    return EXIT.ok;
  }
  // AU-9 (issue #7): local mode's sandbox line, from `status`'s local-mode view; AU-7: each app's
  // declared toolchains, from the optional `vmToolchains` action. Neither is a config view field.
  const [localMode, toolchains] = await Promise.all([localModeOf(client), vmToolchainsOf(client)]);
  deps.io.out(
    renderConfig(r, deps.now(), {
      localMode,
      toolchainApps: toolchains?.apps ?? [],
      ...(deps.instance !== undefined ? { instance: deps.instance } : {}),
    }),
  );
  return EXIT.ok;
}

/** AU-9 (issue #7): `status`'s local-mode view (decision 80), or null in cloud mode or unread. */
async function localModeOf(client: ApiClient): Promise<LocalModeView | null> {
  try {
    const s = await client.status({});
    return s.kind === 'factory' ? (s.health.localMode ?? null) : null;
  } catch {
    return null;
  }
}
