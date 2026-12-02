// The guard around any `RecipeRunner` adapter, and the bridge from a recipe dry run to split
// targets. The guard is the structural half of decision L2 and CMP-2: an adapter never receives a
// non-allowlisted module, and a result that loaded one, or that touches a protected path or a path
// outside the item, is refused whole.
import { ALWAYS_HUMAN_PATHS, hasHiddenPathCodePoint, matchAny, pathSegments } from '@asf/api';
import type { RecipeRunner, RecipeRunRequest, RecipeRunResult } from '@asf/seams';
import { checkRecipeLicences, checkResolvedModules, type RefusedModule } from './licence.js';
import { CODE_HEALTH_CONFIG_PATHS, type Target } from './split.js';

export type RecipeErrorCode = 'recipe-licence' | 'recipe-request' | 'recipe-result-licence' | 'recipe-result-path';

export class RecipeRunError extends Error {
  constructor(
    readonly code: RecipeErrorCode,
    message: string,
    readonly refused: RefusedModule[] = [],
  ) {
    super(message);
    this.name = 'RecipeRunError';
  }
}

/** Always excluded from a recipe run, whatever the caller passes. */
export const PROTECTED_PATHS: readonly string[] = [...CODE_HEALTH_CONFIG_PATHS, ...ALWAYS_HUMAN_PATHS];

function describe(refused: readonly RefusedModule[]): string {
  return refused.map((r) => `${r.module}:${r.version} (${r.reason})`).join(', ');
}

/** Wraps an adapter so every call is checked before and after. */
export function guardRecipeRunner(runner: RecipeRunner): RecipeRunner {
  return {
    name: runner.name,
    async run(request: RecipeRunRequest): Promise<RecipeRunResult> {
      const refused = checkRecipeLicences(request.recipes);
      if (refused.length > 0)
        throw new RecipeRunError('recipe-licence', `decision L2 refuses ${describe(refused)}`, refused);
      if (request.recipes.length === 0) throw new RecipeRunError('recipe-request', 'no recipe to run');
      if (request.mode === 'apply' && (request.include === null || request.include.length === 0))
        throw new RecipeRunError('recipe-request', 'an apply run must name the paths of one work item');
      const exclude = [...new Set([...request.exclude, ...PROTECTED_PATHS])];
      const result = await runner.run({ ...request, exclude });

      const loaded = checkResolvedModules(result.resolved);
      if (loaded.length > 0)
        throw new RecipeRunError('recipe-result-licence', `the engine loaded ${describe(loaded)}`, loaded);
      const requested = new Set(request.recipes.map((r) => `${r.module}@${r.version}`));
      for (const key of requested) {
        if (!result.resolved.some((m) => `${m.module}@${m.version}` === key))
          throw new RecipeRunError('recipe-result-licence', `the engine did not report loading ${key}`);
      }
      for (const c of result.changes) {
        if (pathSegments(c.path) === null || hasHiddenPathCodePoint(c.path))
          throw new RecipeRunError('recipe-result-path', `unsafe path in result: ${JSON.stringify(c.path)}`);
        if (matchAny(exclude, c.path))
          throw new RecipeRunError('recipe-result-path', `the engine changed an excluded path: ${c.path}`);
        if (request.include !== null && !matchAny(request.include, c.path))
          throw new RecipeRunError('recipe-result-path', `the engine changed a path outside the item: ${c.path}`);
        for (const n of [c.linesAdded, c.linesRemoved])
          if (!(Number.isInteger(n) && n >= 0))
            throw new RecipeRunError('recipe-result-path', `invalid line count for ${c.path}`);
      }
      return result;
    },
  };
}

/**
 * Turns a dry run into split targets for the campaign's one finding type. A file can carry several
 * recipes' changes; each (recipe, path) is one target. Unchanged files (0 lines) are not targets.
 */
export function targetsFromRecipeRun(result: RecipeRunResult, finding: string): Target[] {
  const out: Target[] = [];
  for (const c of result.changes) {
    const lines = c.linesAdded + c.linesRemoved;
    if (lines <= 0) continue;
    out.push({ id: `${c.recipe}:${c.path}`, finding, path: c.path, lines, deletes: c.deleted });
  }
  return out;
}
