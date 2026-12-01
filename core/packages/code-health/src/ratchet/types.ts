// Shapes of the code-health ratchet (code health §1, plan-v0.5 3.4, inv-44).
//
// Everything under `ratchet/` imports only Node built-ins and relative files, so the template's
// `compare.mjs` ("Node, no dependency") can be a bundle of it. A test holds that rule.

/** Count per rule: a lint rule, a suppression category, a clone format. */
export type RuleCounts = ReadonlyMap<string, number>;

/** Why one tool run produced no counts. Every one is red: the ratchet fails closed. */
export const TOOL_FAILURES = [
  'tool-missing',
  'tool-config-missing',
  'tool-version',
  'tool-crash',
  'tool-timeout',
  'tool-unparsable',
  'tool-error',
] as const;
export type ToolFailure = (typeof TOOL_FAILURES)[number];

export type ToolOutcome =
  | { ok: true; counts: RuleCounts }
  /** `detail` is a fixed phrase or a number the adapter wrote, never tool output: it is printed. */
  | { ok: false; failure: ToolFailure; detail: string };

/** Every reason the job is red. */
export const RATCHET_FAILURES = [
  'no-base',
  'no-config',
  'bad-config',
  'no-tools',
  'overlay-unsafe',
  ...TOOL_FAILURES,
  'rule-up',
  'rule-new',
  'head-files-hide',
] as const;
export type RatchetFailureCode = (typeof RATCHET_FAILURES)[number];

export interface RatchetFailure {
  code: RatchetFailureCode;
  tool?: string;
  rule?: string;
  side?: 'base' | 'head' | 'head-as-is';
  detail?: string;
}

/** One tool's three measurements. */
export interface ToolComparison {
  tool: string;
  /** Shown, never failing (clones for the first month, code health "Defaults per size"). */
  reportOnly: boolean;
  /** The merge base, as it is. */
  base: ToolOutcome;
  /** The head, with its protected files (ignore files, manifests) taken from the merge base. */
  head: ToolOutcome;
  /**
   * The head with its own protected files, measured only when the head changed one, honouring
   * ignore files. A rule lower here than in `headIgnoring` (else `head`) means the head's own
   * ignore files hide findings: red, because merging them would lower every later base.
   */
  headAsIs: ToolOutcome | null;
  /**
   * v0.5 review F3: `base` and `head` count every tracked file, ignore files or not (the design's
   * rule, as for suppressions), so a head cannot hide a file by putting it under a path the merge
   * base ignores. This is the head measured honouring the merge base's ignore files, the side
   * `headAsIs` is compared with; measured only with `headAsIs`.
   */
  headIgnoring?: ToolOutcome | null;
}

export type RowVerdict = 'equal' | 'down' | 'up' | 'new';

export interface RatchetRow {
  tool: string;
  rule: string;
  base: number;
  head: number;
  verdict: RowVerdict;
  reportOnly: boolean;
}

export interface RatchetResult {
  verdict: 'green' | 'red';
  mergeBase: string | null;
  head: string | null;
  /** Rules with a count above 0 on either side, sorted by tool then rule. */
  rows: RatchetRow[];
  /** What makes the job red; empty when green. */
  failures: RatchetFailure[];
  /** Report-only tools' findings and failures: shown, never red. */
  notes: RatchetFailure[];
}
