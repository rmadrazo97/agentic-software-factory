// Run-, app- (v0.8) and factory-level controls (plan §10, invariant 16), `retry`, `close`, `needs-you`, `config`.
import {
  type ActionOutput,
  type ApiClient,
  KEY_BLOCK_DAYS,
  type LocalModeView,
  type PersonCloseReason,
  sessionBranch,
} from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { suggestionsBlock } from '../learn.js';
import { line, renderConfig, renderNeedsYou } from '../render.js';
import { renderReplay } from '../render-launch.js';
import { vmToolchainsOf } from './status.js';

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
  if (r.paused) deps.io.out('The factory is paused: no run starts until `factory resume`.');
  return EXIT.ok;
}

export async function pauseCommand(deps: CliDeps, client: ApiClient): Promise<ExitCode> {
  await client.pause({});
  deps.io.out('Paused: no run starts until `factory resume`. A live step runs on; `factory kill --all` ends it.');
  return EXIT.ok;
}

export async function resumeCommand(deps: CliDeps, client: ApiClient, o: { app?: string } = {}): Promise<ExitCode> {
  if (o.app) {
    const r = await client.resume({ app: o.app });
    deps.io.out(`App ${line(o.app)} resumed: its runs may be claimed again.`);
    if (r.paused) deps.io.out('The factory is still paused: no run starts until `factory resume`.');
    return EXIT.ok;
  }
  await client.resume({});
  deps.io.out('Resumed: queued runs may start; every app kill is lifted.');
  return EXIT.ok;
}

export async function retryCommand(deps: CliDeps, client: ApiClient, key: string): Promise<ExitCode> {
  const r = await client.retry({ key });
  deps.io.out(`${r.key}: new run ${r.runId} is ${r.state}, from the same accepted brief and limits.`);
  const from = retryStartLine(r);
  if (from) deps.io.out(from);
  return EXIT.ok;
}

/**
 * Issue #74: where a retried run starts, and why when it is the default branch, so a bare
 * `session/<key>` branch is never skipped silently. Null for a service that does not say.
 */
export function retryStartLine(r: ActionOutput<'retry'>): string | null {
  if (r.startFrom === 'session-head') {
    return `Starting from: your session pull request${r.sessionPr ? ` #${r.sessionPr}` : ''} head.`;
  }
  if (r.startFrom !== 'base') return null;
  const branch = sessionBranch(r.key);
  switch (r.baseWhy) {
    case 'session-branch-no-pr':
      return `Starting from: the default branch. ${branch} exists but has no open pull request of yours, so its commits are not used; to start from it, open a pull request from it, then retry.`;
    case 'no-session-branch':
      return `Starting from: the default branch (no ${branch} branch).`;
    case 'not-owner':
      return 'Starting from: the default branch (only the owner’s session pull request is handed over).';
    case 'onboarding':
      return 'Starting from: the default branch (an onboarding run always does).';
    default:
      return 'Starting from: the default branch.';
  }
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
