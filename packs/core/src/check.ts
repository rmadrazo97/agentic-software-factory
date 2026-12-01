import { checkGolden } from './golden.js';
import type { PackProblem } from './problems.js';
import { readPackSources } from './sources.js';
import { checkTemplates } from './templates.js';

/**
 * The pack lint: every shipped file, the golden cases, then (v0.5) the CI templates, which
 * `loadPack` never reads. An empty list means the pack passes.
 */
export function lintPack(root: string): PackProblem[] {
  return [...readPackSources(root).problems, ...checkGolden(root), ...checkTemplates(root)];
}
