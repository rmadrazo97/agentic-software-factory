// `factory ask "<question>"` (plan-v1.x §4 "ASK"): what your context files say, as checked quotes,
// each with its source, or "I don't know". Read-only: the quotes are printed as the service masked
// them, for the person who asked.
import { type ApiClient, ApiError, type AskReply, terminalClean } from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';

export function renderAskReply(r: AskReply): string {
  if (r.notFound || r.claims.length === 0) return "I don't know: the context files you can read do not answer that.";
  return r.claims
    .map((c, i) => {
      const notes = [
        c.behind > 0 ? `${c.behind} ${c.behind === 1 ? 'change' : 'changes'} in the repo since this was written` : '',
        c.overdue ? 'past its review date' : '',
      ].filter((s) => s !== '');
      const source = terminalClean(`${c.scope}/${c.path} @ ${c.commit.slice(0, 12)}`);
      return `${i + 1}. “${terminalClean(c.quote)}”\n   Source: ${source}${notes.length > 0 ? ` (${notes.join('; ')})` : ''}`;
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
    const off = e instanceof ApiError && (e.code === 'not-found' || e.rule === 'not-enabled');
    if (off) throw new CliError('ask is not enabled on this factory: its core pack holds no answering agent');
    throw e;
  }
  deps.io.out(o.json ? JSON.stringify(r, null, 2) : renderAskReply(r));
  return EXIT.ok;
}
