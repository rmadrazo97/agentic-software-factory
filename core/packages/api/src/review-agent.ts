// Autonomy AU-4 (docs/poc/plan-autonomy.md §3): the independent review agent's output, and AU-6's
// check-weakening rules (the path class `check-config` and the suppression patterns). Pure data
// and shapes: the service runs the step (`service/src/review/agent.ts`) and the scan
// (`service/src/gates/check-weakening.ts`).
//
// The review agent runs after verify, read-only, in its own session (a sandbox step of the
// verify kind with the `core:review` kit: its tools are verify's, Read, Grep and Glob). It returns a
// structured verdict; the service posts it as a COMMENT review via the App and never lets it
// approve on the forge. Its text is data: nothing in it reaches the service as an instruction.
import { z } from 'zod';

/** A finding's weight, most severe first. */
export const REVIEW_SEVERITIES = ['high', 'medium', 'low'] as const;
export type ReviewSeverity = (typeof REVIEW_SEVERITIES)[number];

/** The review agent's verdict. `approve` never merges by itself (AU-5 reads it with every other fact). */
export const REVIEW_AGENT_VERDICTS = ['approve', 'request-changes'] as const;
export type ReviewAgentVerdict = (typeof REVIEW_AGENT_VERDICTS)[number];

/** AU-4: the severities that start a fix step when `reviewAgent.fixOn` is absent. */
export const REVIEW_FIX_ON_DEFAULT: readonly ReviewSeverity[] = ['high', 'medium'];

export const REVIEW_AGENT_LIMITS = {
  summary: 1500,
  findingsMax: 20,
  title: 200,
  detail: 1000,
  file: 300,
  /** Turns of the review step: verify's (`STEP_LIMITS.verifyTurns`). */
} as const;

const text = (max: number) => z.string().min(1).max(max);

export const ReviewFindingSchema = z
  .object({
    severity: z.enum(REVIEW_SEVERITIES),
    /** Repo-relative path the finding is about. */
    file: text(REVIEW_AGENT_LIMITS.file),
    /** 1-based line on the head, or null when the finding is about the file as a whole. */
    line: z.number().int().positive().nullable(),
    title: text(REVIEW_AGENT_LIMITS.title),
    detail: z.string().max(REVIEW_AGENT_LIMITS.detail),
  })
  .strict();
export type ReviewFinding = z.infer<typeof ReviewFindingSchema>;

/** The `review` step's output (its `--json-schema`). */
export const ReviewAgentOutputSchema = z
  .object({
    verdict: z.enum(REVIEW_AGENT_VERDICTS),
    summary: text(REVIEW_AGENT_LIMITS.summary),
    findings: z.array(ReviewFindingSchema).max(REVIEW_AGENT_LIMITS.findingsMax),
  })
  .strict();
export type ReviewAgentOutput = z.infer<typeof ReviewAgentOutputSchema>;

/** The JSON Schema given to the harness for the review step (as `stepOutputJsonSchema`). */
export function reviewAgentOutputJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(ReviewAgentOutputSchema) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}

/**
 * Whether a verdict asks for a fix step: `request-changes` with at least one finding whose
 * severity is in `fixOn`. A `request-changes` with only lighter findings is posted, starts nothing.
 */
export function reviewWantsFix(
  out: Pick<ReviewAgentOutput, 'verdict' | 'findings'>,
  fixOn: readonly ReviewSeverity[],
): boolean {
  return out.verdict === 'request-changes' && out.findings.some((f) => fixOn.includes(f.severity));
}

// ---- AU-6: check-weakening (the path class `check-config` is in `paths.ts`) ----

/**
 * AU-6: the suppressions an added line may hold that turn a check off where it fired. Each is
 * matched against one added line (`+` lines of the unified diff, the `+` removed). A hit is a flag
 * (full review), never a refusal: a person decides whether the suppression is right.
 */
export const SUPPRESSION_PATTERNS: readonly { name: string; re: RegExp }[] = [
  { name: 'rust-allow', re: /#!?\[\s*(?:allow|expect)\s*\(/ },
  { name: 'rust-ignore', re: /#\[\s*ignore\b/ },
  { name: 'cfg-attr-allow', re: /#!?\[\s*cfg_attr\s*\([^)]*(?:allow|expect)\s*\(/ },
  { name: 'eslint-disable', re: /eslint-disable/ },
  { name: 'ts-ignore', re: /@ts-(?:ignore|nocheck|expect-error)\b/ },
  { name: 'biome-ignore', re: /biome-ignore/ },
  { name: 'prettier-ignore', re: /prettier-ignore/ },
  // Before `test-skip`: `pytest.mark.skip(` also holds `.skip(`; the more specific name wins.
  { name: 'pytest-skip', re: /pytest\.mark\.(?:skip|skipif|xfail)\b|@unittest\.skip|\bpytest\.skip\s*\(/ },
  {
    name: 'test-skip',
    re: /\b(?:it|test|describe|suite|context)\s*\.\s*(?:skip|todo)\s*\(|\.skip\s*\(|\bx(?:it|describe|test)\s*\(/,
  },
  { name: 'test-only', re: /\b(?:it|test|describe|suite|context)\s*\.\s*only\s*\(/ },
  { name: 'noqa', re: /#\s*noqa\b|#\s*type:\s*ignore\b|#\s*pylint:\s*disable|#\s*pragma:\s*no\s*cover/ },
  { name: 'go-nolint', re: /\/\/\s*nolint\b|\bt\.Skip(?:Now|f)?\s*\(/ },
  { name: 'rubocop-disable', re: /rubocop:disable/ },
  { name: 'java-disabled', re: /@(?:Disabled|Ignore)\b/ },
  { name: 'istanbul-ignore', re: /istanbul\s+ignore|c8\s+ignore|v8\s+ignore/ },
  { name: 'swiftlint-disable', re: /swiftlint:disable/ },
  { name: 'phpcs-ignore', re: /phpcs:(?:ignore|disable)|@codingStandardsIgnore/ },
] as const;

/** The first suppression an added line holds, or null. */
export function suppressionIn(addedLine: string): string | null {
  for (const p of SUPPRESSION_PATTERNS) if (p.re.test(addedLine)) return p.name;
  return null;
}

/**
 * A path that holds tests (a deleted one is a flag): a test folder segment (`test`, `tests`,
 * `__tests__`, `spec`, `e2e`), or a test file name (`*.test.*`, `*.spec.*`, `*_test.*`, `test_*.py`,
 * `*Test.java`, `*_spec.rb`).
 */
export function isTestPath(path: string): boolean {
  const segs = path.split('/');
  const name = segs[segs.length - 1] ?? '';
  if (segs.slice(0, -1).some((s) => /^(?:tests?|__tests__|spec|specs|e2e|testing)$/i.test(s))) return true;
  return (
    /\.(?:test|spec)\.[A-Za-z0-9]+$/.test(name) ||
    /_(?:test|spec)\.[A-Za-z0-9]+$/.test(name) ||
    /^test_.+\.py$/.test(name) ||
    /(?:Test|Tests|IT)\.(?:java|kt|cs|scala)$/.test(name)
  );
}

/** What a check-weakening hit is. */
export const CHECK_WEAKENING_KINDS = ['check-config', 'suppression', 'deleted-test', 'outside-app'] as const;
export type CheckWeakeningKind = (typeof CHECK_WEAKENING_KINDS)[number];

export interface CheckWeakeningHit {
  kind: CheckWeakeningKind;
  path: string;
  /** For `suppression`: the pattern's name (`SUPPRESSION_PATTERNS`). */
  detail?: string;
}
