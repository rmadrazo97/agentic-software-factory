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

/**
 * AU fixes C-M3: what a finding is about (optional in the output; AU-17's lessons read it, and
 * derive it from the file's path class when it is absent: `findingCategoryOf`).
 */
export const REVIEW_FINDING_CATEGORIES = [
  'correctness',
  'tests',
  'security',
  'performance',
  'style',
  'docs',
  'dependencies',
  'check-weakening',
  'scope',
  'other',
] as const;
export type ReviewFindingCategory = (typeof REVIEW_FINDING_CATEGORIES)[number];

export const ReviewFindingSchema = z
  .object({
    severity: z.enum(REVIEW_SEVERITIES),
    // AU fixes C-M3
    category: z.enum(REVIEW_FINDING_CATEGORIES).optional(),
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
  // AU fixes S-M2: an always-false `cfg` compiles the code (a test) out.
  { name: 'rust-cfg-off', re: /#!?\[\s*cfg\s*\(\s*(?:any\s*\(\s*\)|not\s*\(\s*all\s*\(\s*\)\s*\))\s*\)/ },
  { name: 'eslint-disable', re: /eslint-disable/ },
  { name: 'ts-ignore', re: /@ts-(?:ignore|nocheck|expect-error)\b/ },
  { name: 'biome-ignore', re: /biome-ignore/ },
  { name: 'prettier-ignore', re: /prettier-ignore/ },
  // Before `test-skip`: `pytest.mark.skip(` also holds `.skip(`; the more specific name wins.
  { name: 'pytest-skip', re: /pytest\.mark\.(?:skip|skipif|xfail)\b|@unittest\.skip|\bpytest\.skip\s*\(/ },
  {
    name: 'test-skip',
    // AU fixes S-M2: `skipIf`/`runIf` (vitest), and `.todo(` after any chain (`test.concurrent.todo(`).
    re: /\b(?:it|test|describe|suite|context)\s*\.\s*(?:skip|todo|skipIf|runIf)\s*\(|\.(?:skip|skipIf|runIf|todo)\s*\(|\bx(?:it|describe|test)\s*\(/,
  },
  { name: 'test-only', re: /\b(?:it|test|describe|suite|context)\s*\.\s*only\s*\(/ },
  // AU fixes S-M2: a test marked as expected to fail passes while the code stays broken.
  { name: 'test-fails', re: /\.\s*fails\s*\(/ },
  // AU fixes S-M2: `noqa` and `type: ignore` with or without a leading `#` (`#noqa`, `# noqa: E501`).
  { name: 'noqa', re: /\bnoqa\b|\btype:\s*ignore\b|#\s*pylint:\s*disable|#\s*pragma:\s*no\s*cover/ },
  // AU fixes S-M2: `//go:build ignore` (and the old `// +build ignore`) leaves the file out of builds.
  { name: 'go-build-ignore', re: /\/\/\s*(?:go:build|\+build)\b.*\bignore\b/ },
  { name: 'go-nolint', re: /\/\/\s*nolint\b|\bt\.Skip(?:Now|f)?\s*\(/ },
  // AU fixes S-M2: security linters' markers, shellcheck's, Java's annotation, C# and C/C++ pragmas.
  { name: 'nosec', re: /#\s*nosec\b|\bNOSONAR\b/i },
  { name: 'shellcheck-disable', re: /shellcheck\s+disable\s*=/ },
  { name: 'java-suppress', re: /@SuppressWarnings\b|@SuppressLint\b|\[\s*SuppressMessage\b/ },
  {
    name: 'pragma-disable',
    re: /#\s*pragma\s+warning\s*(?:\(\s*)?disable|#\s*pragma\s+(?:GCC|clang)\s+diagnostic\s+ignored/,
  },
  { name: 'rubocop-disable', re: /rubocop:disable/ },
  { name: 'java-disabled', re: /@(?:Disabled|Ignore)\b/ },
  { name: 'istanbul-ignore', re: /istanbul[\s-]+ignore|c8[\s-]+ignore|v8[\s-]+ignore/ },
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
export const CHECK_WEAKENING_KINDS = [
  'check-config',
  'suppression',
  'deleted-test',
  'outside-app',
  // AU fixes S-M2: a test file edit that removes an assertion or a test, or shrinks the file.
  'weakened-test',
  // A changed file that git reads as binary and is no known asset: the diff does not show its content.
  'hidden-content',
] as const;
export type CheckWeakeningKind = (typeof CHECK_WEAKENING_KINDS)[number];

export interface CheckWeakeningHit {
  kind: CheckWeakeningKind;
  path: string;
  /** For `suppression`: the pattern's name (`SUPPRESSION_PATTERNS`); for `check-config`, a section. */
  detail?: string;
}

// ---- AU fixes S-M2: test edits that remove assertions ----

/**
 * A removed line that holds an assertion or declares a test: `expect(`, `assert…` (`assert`,
 * `assertEquals`, `assert_eq!`), `#[test]`, `it(`/`test(`, `@Test`, `def test_`, `func Test…`.
 */
export const ASSERTION_LINE_RE =
  /\bexpect\s*\(|\bassert|#\[\s*(?:tokio::)?test\b|\b(?:it|test)\s*\(|@Test\b|\bdef\s+test_|\bfunc\s+Test/;

/** Whether one removed line of a test file holds an assertion or a test declaration. */
export function removesAssertion(removedLine: string): boolean {
  return ASSERTION_LINE_RE.test(removedLine);
}

/**
 * The `pyproject.toml` tables that configure a check (`[tool.pytest…]`, `[tool.coverage…]`,
 * `[tool.ruff…]`, `[tool.mypy…]`): a change inside one is `check-config`; elsewhere in the file it
 * is not (the file is a dependency manifest, full review anyway).
 */
export const PYPROJECT_CHECK_TABLE_RE = /^\s*\[\[?\s*tool\.(?:pytest|coverage|ruff|mypy)\b/;
/** A TOML table header line (`[x]` or `[[x]]`). */
export const TOML_TABLE_RE = /^\s*\[\[?\s*[A-Za-z0-9_."'-]/;
// ---- end AU fixes S-M2 ----
