// `factory digest [--week YYYY-Www]` (plan-v0.4 §3.2): the weekly digest, recomputed by the
// service from the run log on every call; nothing is stored. The CLI never sends `claimPost`:
// claiming the weekly post is the Slack door's alone (the service refuses it from any other door).
import { type ApiClient, isoWeekRange } from '@asf/api';
import { InvalidArgumentError } from 'commander';
import type { CliDeps } from '../deps.js';
import { EXIT, type ExitCode } from '../errors.js';
import { suggestionsBlock } from '../learn.js';
import { renderDigest } from '../render-digest.js';

/** `--week`: an ISO week that exists (`2026-W50`; W53 only in a 53-week year). */
export function parseWeek(v: string): string {
  const w = v.trim().toUpperCase();
  if (isoWeekRange(w) === null) throw new InvalidArgumentError('an ISO week that exists, e.g. 2026-W50');
  return w;
}

export async function digestCommand(
  deps: CliDeps,
  client: ApiClient,
  o: { week?: string; json?: boolean },
): Promise<ExitCode> {
  const d = await client.digest(o.week ? { week: o.week } : {});
  // AU-17: rule suggestions after the digest, only while the service serves them (JSON unchanged).
  deps.io.out(o.json ? JSON.stringify(d, null, 2) : renderDigest(d) + (await suggestionsBlock(client)));
  return EXIT.ok;
}
