// v1.x CMP (plan-v1.x §4 "CMP"; V1x contracts design §2 "CMP `RecipeRunner`", §3): the port to a
// deterministic rewrite engine (OpenRewrite). Seam, contract suite and fake only: no adapter, no
// `ADAPTERS` entry, nothing in the service binds it (inv-X-1, X-2). A future adapter is always
// wrapped in `@asf/campaigns`' `guardRecipeRunner` (the Apache-2.0 licence allowlist, protected
// paths). Moved verbatim from `@asf/campaigns`' proposed contract.

/** One OpenRewrite recipe, pinned. `module` is Maven `group:artifact`; `version` is exact. */
export interface RecipeRef {
  module: string;
  version: string;
  /** The fully qualified recipe name, e.g. `org.openrewrite.java.RemoveUnusedImports`. */
  recipe: string;
}

/** What a recipe run may touch and how. */
export interface RecipeRunRequest {
  app: string;
  /** The checkout the engine reads (and, in `apply` mode, writes). A sandbox path, never the host's. */
  checkoutDir: string;
  recipes: readonly RecipeRef[];
  /**
   * `dry-run` reports what would change (planning); `apply` writes the change into the checkout for
   * one work item. The engine opens no pull request and commits nothing: the run does that.
   */
  mode: 'dry-run' | 'apply';
  /** Repo-relative globs the engine may change. Null: the whole repo (dry-run only). */
  include: readonly string[] | null;
  /** Repo-relative globs the engine must not change. The guard always adds the protected paths. */
  exclude: readonly string[];
}

/** One changed file, as the engine reports it. Counts are the unified-diff line counts. */
export interface RecipeChange {
  path: string;
  /** The recipe that made (the first part of) the change. */
  recipe: string;
  linesAdded: number;
  linesRemoved: number;
  /** The file was deleted. */
  deleted: boolean;
}

/** A module the engine actually loaded, with the licence its POM or `LICENSE.md` declares. */
export interface ResolvedModule {
  module: string;
  version: string;
  licence: string;
}

export interface RecipeRunResult {
  changes: RecipeChange[];
  /**
   * Every OpenRewrite module on the engine's recipe classpath, transitive ones included. The guard
   * checks each against the Apache-2.0 allowlist (decision L2): `rewrite-all` is Apache-2.0 itself
   * but pulls Moderne-licensed modules, which only the resolved list shows.
   */
  resolved: ResolvedModule[];
}

/**
 * A deterministic rewrite engine. An adapter runs inside the run's sandbox and never needs network
 * beyond the client's own artifact mirror. Errors are thrown; a result is complete or absent.
 */
export interface RecipeRunner {
  /** `[a-z0-9-]+`, e.g. `openrewrite-maven`. */
  readonly name: string;
  run(request: RecipeRunRequest): Promise<RecipeRunResult>;
}
