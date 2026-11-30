import { checkGolden } from './golden.js';
import type { PackProblem } from './problems.js';
import { readPackSources } from './sources.js';

/** The pack lint: every shipped file, then the golden cases. An empty list means the pack passes. */
export function lintPack(root: string): PackProblem[] {
  return [...readPackSources(root).problems, ...checkGolden(root)];
}
