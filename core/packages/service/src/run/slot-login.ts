// Decision 93: whether a failed step failed on the slot VM's seat login. A slot VM's login may be
// a copy of slot 1's; if the seat's refresh tokens rotate, one copy can stop working, and that
// slot's steps fail until the owner signs in there again (`poc.sh login <k>`). `factory status`
// then shows that slot's login as `broken`. Only the harness's own result text and the head of its
// stderr are matched, against fixed phrases; nothing of either is kept or logged.
import type { ExecRes } from '@asf/seams';

/** What the `claude` CLI says when its login is missing, expired or revoked. */
const LOGIN_RE =
  /please run \/login|run \/login|invalid api key|oauth token has expired|token has expired|not logged in|authentication_error|invalid bearer token|token (?:has been )?revoked/i;
/** How much of stdout and stderr is looked at. */
const HEAD = 64 * 1024;

function resultText(stdout: string): string {
  try {
    const j = JSON.parse(stdout.trim()) as unknown;
    if (j && typeof j === 'object' && typeof (j as { result?: unknown }).result === 'string') {
      return (j as { result: string }).result;
    }
  } catch {
    // Not the harness's JSON: the text itself is looked at.
  }
  return stdout;
}

/** True when a failed harness exec's result or stderr says the seat login is missing or broken. */
export function seatLoginFailed(res: Pick<ExecRes, 'stdout' | 'stderr'>): boolean {
  const out = typeof res.stdout === 'string' ? res.stdout.slice(0, HEAD) : '';
  const err = typeof res.stderr === 'string' ? res.stderr.slice(0, HEAD) : '';
  return LOGIN_RE.test(resultText(out)) || LOGIN_RE.test(err);
}
