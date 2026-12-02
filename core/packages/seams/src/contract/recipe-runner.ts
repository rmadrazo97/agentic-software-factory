// Contract suite of the `RecipeRunner` seam (v1.x CMP; moved from `@asf/campaigns`).
// Any adapter, fake or real, must pass it against a fixture checkout it is given.
import { describe, expect, it } from 'vitest';
import type { RecipeRef, RecipeRunner } from '../recipe.js';

export interface RecipeRunnerFixture {
  runner: RecipeRunner;
  checkoutDir: string;
  /** An allowlisted recipe that changes every path in `touches` (at least two) on a dry run. */
  recipe: RecipeRef;
  touches: string[];
}

export function recipeRunnerContract(name: string, make: () => Promise<RecipeRunnerFixture>): void {
  describe(`recipeRunnerContract: ${name}`, () => {
    const base = (f: RecipeRunnerFixture) => ({
      app: 'my-app',
      checkoutDir: f.checkoutDir,
      recipes: [f.recipe],
      mode: 'dry-run' as const,
      include: null,
      exclude: [],
    });

    it('names itself', async () => {
      const f = await make();
      expect(f.runner.name).toMatch(/^[a-z0-9-]+$/);
    });

    it('reports every change and the module it loaded, deterministically', async () => {
      const f = await make();
      expect(f.touches.length).toBeGreaterThanOrEqual(2);
      const a = await f.runner.run(base(f));
      const b = await f.runner.run(base(f));
      expect(a).toEqual(b);
      expect(a.changes.map((c) => c.path).sort()).toEqual([...f.touches].sort());
      for (const c of a.changes) {
        expect(c.recipe).toBe(f.recipe.recipe);
        expect(Number.isInteger(c.linesAdded) && c.linesAdded >= 0).toBe(true);
        expect(Number.isInteger(c.linesRemoved) && c.linesRemoved >= 0).toBe(true);
      }
      expect(a.resolved).toContainEqual(
        expect.objectContaining({ module: f.recipe.module, version: f.recipe.version }),
      );
    });

    it('changes only included paths', async () => {
      const f = await make();
      const only = f.touches[0] as string;
      const r = await f.runner.run({ ...base(f), mode: 'apply', include: [only] });
      expect(r.changes.map((c) => c.path)).toEqual([only]);
    });

    it('never changes an excluded path', async () => {
      const f = await make();
      const skip = f.touches[0] as string;
      const r = await f.runner.run({ ...base(f), exclude: [skip] });
      expect(r.changes.map((c) => c.path)).not.toContain(skip);
    });

    it('rejects a recipe its modules do not contain', async () => {
      const f = await make();
      await expect(
        f.runner.run({ ...base(f), recipes: [{ ...f.recipe, recipe: 'org.example.NoSuchRecipe' }] }),
      ).rejects.toThrow();
    });
  });
}
