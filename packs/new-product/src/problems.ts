// One problem found in the pack. Printed as `file:line rule message`, like the core pack's lint.

export const PACK_RULES = [
  'missing-file',
  'unknown-file',
  'pack-manifest',
  'frontmatter',
  'name-mismatch',
  'empty',
  'too-large',
  'vendor-name',
  'stack-name',
  'vendor-installer',
  'tool-server',
  'hidden-text',
  'control-char',
  'placeholder',
  'unknown-skill-ref',
  'skill-files',
  'pitch-lines',
  'reference',
  'checklist',
  'handover',
  'golden-missing',
  'golden-input',
  'golden-output',
] as const;
export type PackRule = (typeof PACK_RULES)[number];

export interface PackProblem {
  /** Path relative to the pack root, with `/` separators. */
  readonly file: string;
  /** 1-based; 0 when the problem is about the whole file. */
  readonly line: number;
  readonly rule: PackRule;
  readonly message: string;
}

export function formatPackProblem(p: PackProblem): string {
  return `${p.file}:${p.line} ${p.rule} ${p.message}`;
}

/** Thrown when a pinned pack's shipped text fails a check: the pack fails closed and names itself. */
export class PackError extends Error {
  readonly problems: readonly PackProblem[];
  constructor(problems: readonly PackProblem[]) {
    super(`new-product pack refused:\n${problems.map(formatPackProblem).join('\n')}`);
    this.name = 'PackError';
    this.problems = problems;
  }
}

/** Thrown when the lock names this pack but its entry is not a valid pin: fail closed. */
export class PinError extends Error {
  constructor(message: string) {
    super(`new-product pack refused: ${message}`);
    this.name = 'PinError';
  }
}
