// GH-115 part 3 (specs/GH-115/3-adjust-cancel-answer.md): `factory cancel <key> [--reason <r>]`.
// The owner's one act to stop an item: the service stops its run, or closes it while undecided or
// failed (reason default `not-worth-it`). Refuses inside an agent session before any call, as `accept`.
import type { ApiClient, PersonCloseReason } from '@asf/api';
import type { CliDeps } from '../deps.js';
import { EXIT, type ExitCode } from '../errors.js';
import { assertNoAgentSession } from './adjust.js';

export async function cancelCommand(
  deps: CliDeps,
  client: ApiClient,
  key: string,
  o: { reason?: PersonCloseReason },
): Promise<ExitCode> {
  assertNoAgentSession(deps, 'cancel');
  const r = await client.cancel(o.reason ? { key, reason: o.reason } : { key });
  deps.io.out(r.runId ? `${r.key}: ${r.state} (run ${r.runId} stopped).` : `${r.key}: ${r.state} (closed).`);
  return EXIT.ok;
}
