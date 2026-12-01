// Token check for `get_step_input` (plan §10, decision 57). The bearer token alone decides what
// is served: a `run` token gives its step's input while that step is `running`; a `session`
// token gives one item's accepted brief. Anything else is refused with a code from
// `MCP_REFUSALS` and no other detail.
import {
  hashRunToken,
  type McpFault,
  type McpRefusal,
  SessionInputSchema,
  type StepInput,
  StepInputSchema,
  type StepInputSource,
  tokenKind,
  verifySessionToken,
} from '@asf/api';

/** A served input, a refusal (the caller's fault), or a fault (the source failed or answered badly). */
export type AuthorizeResult =
  | { ok: true; input: StepInput }
  | { ok: false; refusal: McpRefusal }
  | { ok: false; fault: McpFault };

export interface AuthorizeDeps {
  apiToken: string;
  source: StepInputSource;
  now: () => Date;
}

/** Longest token string looked at; both real kinds are far shorter. */
const MAX_TOKEN_LENGTH = 256;

export async function authorize(token: string | null, deps: AuthorizeDeps): Promise<AuthorizeResult> {
  if (token === null || token === '') return { ok: false, refusal: 'no-token' };
  if (token.length > MAX_TOKEN_LENGTH) return { ok: false, refusal: 'malformed' };
  const kind = tokenKind(token);
  if (kind === 'run') return forRun(token, deps);
  if (kind === 'session') return forSession(token, deps);
  return { ok: false, refusal: 'malformed' };
}

async function forRun(token: string, deps: AuthorizeDeps): Promise<AuthorizeResult> {
  let found: unknown;
  try {
    found = await deps.source.forRunToken(hashRunToken(token));
  } catch {
    return { ok: false, fault: 'unavailable' };
  }
  // Unknown hash, a step of another run, or a step no longer `running`: the source says null.
  if (found === null) return { ok: false, refusal: 'not-running' };
  const parsed = StepInputSchema.safeParse(found);
  // A run token never serves a session input, whatever the source returns.
  if (!parsed.success || parsed.data.kind === 'session') return { ok: false, fault: 'unavailable' };
  return { ok: true, input: parsed.data };
}

async function forSession(token: string, deps: AuthorizeDeps): Promise<AuthorizeResult> {
  const check = verifySessionToken(token, { apiToken: deps.apiToken, now: deps.now() });
  if (!check.ok) return { ok: false, refusal: check.reason };
  let found: unknown;
  try {
    // A takeover token (v0.2 close-out, review M1) names the run it took over; the source serves
    // it only while that run is the item's latest and the item is still failed or cancelled.
    found = await deps.source.forSession(
      check.key,
      check.takeoverRunId === null ? undefined : { takeoverRunId: check.takeoverRunId },
    );
  } catch {
    return { ok: false, fault: 'unavailable' };
  }
  if (found === null) return { ok: false, refusal: 'no-brief' };
  const parsed = SessionInputSchema.safeParse(found);
  // The token names one item; an answer about any other item is never served.
  if (!parsed.success || parsed.data.key !== check.key) return { ok: false, fault: 'unavailable' };
  return { ok: true, input: parsed.data };
}
