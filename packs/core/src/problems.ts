// One problem found in the pack. Printed as `file:line rule message`, like the spec loader's errors.

export const PACK_RULES = [
  'missing-file',
  'pack-manifest',
  'frontmatter',
  'name-mismatch',
  'empty',
  'too-large',
  'card-lines',
  'card-sections',
  'vendor-name',
  'hidden-text',
  'control-char',
  'placeholder',
  'unknown-skill-ref',
  'schema-fields',
  'skill-example',
  'stdin',
  'kit-tool',
  'kit-forbidden-paths',
  'kit-write-scope',
  'unknown-file',
  'onboard-script',
  'golden-missing',
  'golden-unknown',
  'golden-input',
  'golden-output',
  'golden-consistency',
  'raise-skill',
  'raise-text',
  'template-workflow',
  'template-script',
  'template-pins',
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

/** Thrown by `loadCorePack` when the pack's shipped text fails a check: the pack fails closed. */
export class PackError extends Error {
  readonly problems: readonly PackProblem[];
  constructor(problems: readonly PackProblem[]) {
    super(`core pack refused:\n${problems.map(formatPackProblem).join('\n')}`);
    this.name = 'PackError';
    this.problems = problems;
  }
}
