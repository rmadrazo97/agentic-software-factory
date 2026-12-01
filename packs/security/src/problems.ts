// One problem found in the pack, printed as `file:line rule message`, like the core pack's lint.

export const PACK_RULES = [
  'missing-file',
  'pack-manifest',
  'frontmatter',
  'name-mismatch',
  'empty',
  'too-large',
  'card-lines',
  'card-sections',
  'agent-tools',
  'vendor-name',
  'hidden-text',
  'control-char',
  'placeholder',
  'unknown-file',
  'switch-in-pack',
  'skill-drift',
  'template-workflow',
  'template-inventory',
  'template-bundle',
  'golden-missing',
  'golden-input',
  'golden-output',
  'golden-consistency',
] as const;
export type PackRule = (typeof PACK_RULES)[number];

export interface PackProblem {
  /** Path relative to the pack root, with `/` separators. */
  readonly file: string;
  /** 1-based; 0 when the problem is the whole file. */
  readonly line: number;
  readonly rule: PackRule;
  readonly message: string;
}

export function formatPackProblem(p: PackProblem): string {
  return `${p.file}:${p.line} ${p.rule} ${p.message}`;
}

/** The pack is on (pinned) but its files are refused: it fails closed and names itself (inv-X-4). */
export class PackError extends Error {
  override readonly name = 'PackError';
  constructor(readonly problems: readonly PackProblem[]) {
    super(
      `security pack refused: ${problems.length} problem(s)\n${problems.slice(0, 20).map(formatPackProblem).join('\n')}`,
    );
  }
}

/** The lock pins the pack, but the entry is not a pinned source (inv-X-4). */
export class PinError extends Error {
  override readonly name = 'PinError';
  constructor(message: string) {
    super(`security pack refused: ${message}`);
  }
}
