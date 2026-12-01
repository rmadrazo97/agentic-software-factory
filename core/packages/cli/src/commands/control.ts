// Run-level and factory-level controls (plan §10, invariant 16), `retry`, `close`, `needs-you`, `config`.
import { type ApiClient, KEY_BLOCK_DAYS, type PersonCloseReason } from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { renderConfig, renderNeedsYou } from '../render.js';

export async function killCommand(
  deps: CliDeps,
  client: ApiClient,
  key: string | undefined,
  o: { all?: boolean },
): Promise<ExitCode> {
  if (key && o.all) throw new CliError('kill takes a key or --all, not both');
  if (!key && !o.all) throw new CliError('kill needs a key, or --all to pause and end the live step');
  const r = await client.kill(key ? { key } : { all: true });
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

export async function resumeCommand(deps: CliDeps, client: ApiClient): Promise<ExitCode> {
  await client.resume({});
  deps.io.out('Resumed: queued runs may start.');
  return EXIT.ok;
}

export async function retryCommand(deps: CliDeps, client: ApiClient, key: string): Promise<ExitCode> {
  const r = await client.retry({ key });
  deps.io.out(`${r.key}: new run ${r.runId} is ${r.state}, from the same accepted brief and limits.`);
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
 * v0.8 3.6 (V8-0's thin command; V8-13 builds the table): `replay --runner <name>`. Prints the
 * worst-case cost first, then the table once scored. Keys and counts only.
 */
export async function replayCommand(deps: CliDeps, client: ApiClient, o: { runner: string }): Promise<ExitCode> {
  const r = await client.replay({ runner: o.runner });
  const left = r.excluded.reduce((n, e) => n + e.count, 0);
  deps.io.out(`worst case $${r.worstCaseUsd.toFixed(2)}`);
  deps.io.out(
    `replay ${r.runner} vs ${r.incumbent} (${r.phase}): ${r.items} items, ${r.graded}/${r.runs} runs graded, ${left} left out`,
  );
  const t = r.table;
  if (t) {
    deps.io.out(`${t.itemsCompared} items compared; ${t.regressions.length} regressions; ${t.recommendation}`);
  }
  return EXIT.ok;
}

export async function needsYouCommand(
  deps: CliDeps,
  client: ApiClient,
  o: { app?: string; json?: boolean },
): Promise<ExitCode> {
  const r = await client.needsYou(o.app ? { app: o.app } : {});
  deps.io.out(o.json ? JSON.stringify(r, null, 2) : renderNeedsYou(r));
  return EXIT.ok;
}

export async function configCommand(
  deps: CliDeps,
  client: ApiClient,
  o: { refresh?: boolean; json?: boolean },
): Promise<ExitCode> {
  const r = await client.config(o.refresh ? { refresh: true } : {});
  deps.io.out(o.json ? JSON.stringify(r, null, 2) : renderConfig(r, deps.now()));
  return EXIT.ok;
}
