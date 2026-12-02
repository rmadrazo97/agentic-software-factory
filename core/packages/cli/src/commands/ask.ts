// `factory ask "<question>"` (plan-v1.x §4 "ASK"; wave 1 wiring). Hidden from the help: the service
// serves `ask` only while `DeployConfig.ask` is set (inv-X-1: no door lists it otherwise), and then
// answers with checked quotes from certified context, or "not found". Read-only: the quotes are
// printed as the service masked them, each with where it was read.
import { type ApiClient, ApiError, type AskReply, terminalClean } from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';

export function renderAskReply(r: AskReply): string {
  if (r.notFound || r.claims.length === 0) return 'Not found: the certified context does not answer that.';
  return r.claims
    .map((c, i) => {
      const where = `${c.scope}/${c.path} @ ${c.commit.slice(0, 12)}`;
      const age = [c.behind > 0 ? `${c.behind} commits behind` : '', c.overdue ? 'review overdue' : '']
        .filter((s) => s !== '')
        .join(', ');
      return `${i + 1}. “${terminalClean(c.quote)}”\n   ${terminalClean(where)}${age ? ` (${age})` : ''}`;
    })
    .join('\n');
}

export async function askCommand(
  deps: CliDeps,
  client: ApiClient,
  question: string,
  o: { json?: boolean },
): Promise<ExitCode> {
  if (question.trim() === '') throw new CliError('ask needs a question: factory ask "<question>"');
  let r: AskReply;
  try {
    r = await client.ask({ question });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'not-found') throw new CliError('ask is not enabled on this factory');
    throw e;
  }
  deps.io.out(o.json ? JSON.stringify(r, null, 2) : renderAskReply(r));
  return EXIT.ok;
}
