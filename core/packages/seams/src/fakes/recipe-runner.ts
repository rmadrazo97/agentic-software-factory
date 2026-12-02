// A fake OpenRewrite engine for tests. It models what the real engine does that the guard relies
// on: recipes load only from the modules the request names, modules pull their transitive modules
// (as `rewrite-all` pulls MSAL ones), `include`/`exclude` limit the changes, and every loaded module
// is reported with its declared licence. It touches no file system and no network.
import { matchAny } from '@asf/api';
import type { RecipeChange, RecipeRunner, RecipeRunRequest, RecipeRunResult, ResolvedModule } from '../recipe.js';

export interface FakeModule {
  licence: string;
  /** Transitive OpenRewrite modules, as `group:artifact`; resolved at the same version table. */
  pulls?: string[];
  /** Recipe name → changes it would make. */
  recipes?: Record<string, Omit<RecipeChange, 'recipe'>[]>;
}

export interface FakeRecipeRunnerOptions {
  /** `group:artifact` → module. */
  modules: Record<string, FakeModule>;
  /** Version for transitive modules (the BOM's). */
  bomVersion?: string;
  /** Misbehave on purpose, to prove the guard: ignore include/exclude. */
  ignorePathLimits?: boolean;
  /** Misbehave on purpose: leave transitive modules out of the report. */
  hideTransitive?: boolean;
}

export class FakeRecipeRunner implements RecipeRunner {
  readonly name = 'fake-openrewrite';
  readonly calls: RecipeRunRequest[] = [];

  constructor(private readonly options: FakeRecipeRunnerOptions) {}

  async run(request: RecipeRunRequest): Promise<RecipeRunResult> {
    this.calls.push(structuredClone({ ...request, recipes: [...request.recipes] }));
    const resolved = new Map<string, ResolvedModule>();
    const visit = (module: string, version: string) => {
      if (resolved.has(module)) return;
      const m = this.options.modules[module];
      if (!m) throw new Error(`fake-openrewrite: cannot resolve ${module}:${version}`);
      resolved.set(module, { module, version, licence: m.licence });
      if (!this.options.hideTransitive) for (const t of m.pulls ?? []) visit(t, this.options.bomVersion ?? version);
    };
    for (const r of request.recipes) visit(r.module, r.version);

    const changes: RecipeChange[] = [];
    for (const r of request.recipes) {
      const recipeChanges = this.options.modules[r.module]?.recipes?.[r.recipe];
      if (!recipeChanges) throw new Error(`fake-openrewrite: recipe ${r.recipe} not found in ${r.module}`);
      for (const c of recipeChanges) {
        if (!this.options.ignorePathLimits) {
          if (matchAny(request.exclude, c.path)) continue;
          if (request.include !== null && !matchAny(request.include, c.path)) continue;
        }
        if (changes.some((x) => x.path === c.path)) continue; // first recipe wins a file, like a composite run
        changes.push({ ...c, recipe: r.recipe });
      }
    }
    changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return { changes, resolved: [...resolved.values()] };
  }
}
