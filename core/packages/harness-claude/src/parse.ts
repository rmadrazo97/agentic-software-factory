// `parseResult`: the single result object `claude -p --output-format json` prints. Never throws;
// returns no free text (the model's `result` text is read only to find a plan limit, or as the
// structured output when `structured_output` is absent: S0 question 2). The service validates
// and masks `structured` with the step's Zod shape; this parser only requires a JSON object.
import type { HarnessResult } from '@asf/seams';

const BAD_OUTPUT: HarnessResult = { ok: false, turns: 0, permissionDenials: 0, errorCode: 'bad-output' };
const PLAN_LIMIT_RE = /usage limit|limit reached|hit your limit|out of extra usage/i;

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function base(o: Json): HarnessResult {
  const turns = Number.isSafeInteger(o.num_turns) && (o.num_turns as number) >= 0 ? (o.num_turns as number) : 0;
  const cost = o.total_cost_usd;
  return {
    ok: false,
    turns,
    permissionDenials: Array.isArray(o.permission_denials) ? o.permission_denials.length : 0,
    ...(typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? { reportedCostUsd: cost } : {}),
  };
}

/** The structured output: `structured_output`, else the result text parsed as JSON. Objects only. */
function structuredOf(o: Json): Json | undefined {
  if (o.structured_output !== undefined) return isObject(o.structured_output) ? o.structured_output : undefined;
  if (typeof o.result !== 'string') return undefined;
  const fromText = parseJson(o.result.trim());
  return isObject(fromText) ? fromText : undefined;
}

export function parseClaudeResult(stdout: string): HarnessResult {
  if (typeof stdout !== 'string') return { ...BAD_OUTPUT };
  const j = parseJson(stdout.trim());
  if (!isObject(j) || j.type !== 'result' || typeof j.subtype !== 'string') return { ...BAD_OUTPUT };
  const r = base(j);
  switch (j.subtype) {
    case 'success':
      break;
    case 'error_max_turns':
      return { ...r, errorCode: 'max-turns' };
    case 'error_max_structured_output_retries':
      return { ...r, errorCode: 'bad-output' };
    default:
      return { ...r, errorCode: 'crash' };
  }
  if (j.is_error === true) {
    const limit = typeof j.result === 'string' && PLAN_LIMIT_RE.test(j.result);
    return { ...r, errorCode: limit ? 'plan-limit' : 'crash' };
  }
  const structured = structuredOf(j);
  return structured ? { ...r, ok: true, structured } : { ...r, errorCode: 'bad-output' };
}
