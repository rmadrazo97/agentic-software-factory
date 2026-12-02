import type { RecipeRef, RecipeRunRequest } from '@asf/seams';
import { recipeRunnerContract } from '@asf/seams/contract';
import { FakeRecipeRunner } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import { guardRecipeRunner, PROTECTED_PATHS, RecipeRunError, targetsFromRecipeRun } from './rewrite.js';
import { fakeModules, REMOVE_UNUSED_IMPORTS, REWRITE_VERSION } from './testing/fixtures.js';

const removeUnusedImports: RecipeRef = {
  module: 'org.openrewrite:rewrite-java',
  version: REWRITE_VERSION,
  recipe: REMOVE_UNUSED_IMPORTS,
};

const touches = [
  'svc/billing/src/main/java/acme/Invoice.java',
  'svc/orders/src/main/java/acme/OrderLine.java',
  'svc/orders/src/main/java/acme/Orders.java',
];

const request = (over: Partial<RecipeRunRequest> = {}): RecipeRunRequest => ({
  app: 'orders',
  checkoutDir: '/work/checkout',
  recipes: [removeUnusedImports],
  mode: 'dry-run',
  include: null,
  exclude: [],
  ...over,
});

async function refusal(p: Promise<unknown>): Promise<RecipeRunError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof RecipeRunError) return e;
    throw e;
  }
  throw new Error('expected a RecipeRunError');
}

// The fake passes the seam's contract suite, alone and behind the guard.
recipeRunnerContract('FakeRecipeRunner', async () => ({
  runner: new FakeRecipeRunner({ modules: fakeModules() }),
  checkoutDir: '/work/checkout',
  recipe: removeUnusedImports,
  touches: [...touches, '.github/code-health/Baseline.java', 'svc/billing/src/main/java/acme/Unchanged.java'],
}));
recipeRunnerContract('guardRecipeRunner(FakeRecipeRunner)', async () => ({
  runner: guardRecipeRunner(new FakeRecipeRunner({ modules: fakeModules() })),
  checkoutDir: '/work/checkout',
  recipe: removeUnusedImports,
  touches: [...touches, 'svc/billing/src/main/java/acme/Unchanged.java'],
}));

describe('guardRecipeRunner: decision L2', () => {
  it.each([
    [
      'org.openrewrite.recipe:rewrite-static-analysis',
      '2.20.0',
      'org.openrewrite.staticanalysis.CommonStaticAnalysis',
      'moderne-source-available',
    ],
    ['org.openrewrite.recipe:rewrite-all', '1.10.0', REMOVE_UNUSED_IMPORTS, 'pulls-moderne-modules'],
    ['org.openrewrite:rewrite-java', 'latest.release', REMOVE_UNUSED_IMPORTS, 'version-not-pinned'],
  ])('never calls the engine with %s', async (module, version, recipe, reason) => {
    const fake = new FakeRecipeRunner({ modules: fakeModules() });
    const e = await refusal(guardRecipeRunner(fake).run(request({ recipes: [{ module, version, recipe }] })));
    expect(e.code).toBe('recipe-licence');
    expect(e.refused[0]?.reason).toBe(reason);
    expect(fake.calls).toEqual([]);
  });

  it('refuses a result whose engine loaded a Moderne module transitively', async () => {
    const fake = new FakeRecipeRunner({ modules: fakeModules(), bomVersion: '3.68.0' });
    const e = await refusal(
      guardRecipeRunner(fake).run(
        request({
          recipes: [
            {
              module: 'org.openrewrite.recipe:rewrite-jackson',
              version: '1.20.0',
              recipe: 'org.openrewrite.java.jackson.CodehausToFasterXML',
            },
          ],
        }),
      ),
    );
    expect(e.code).toBe('recipe-result-licence');
    expect(e.refused.map((r) => r.module)).toEqual(['org.openrewrite.recipe:rewrite-migrate-java']);
  });

  it('refuses a result that does not report the modules it was asked to load', async () => {
    const fake = new FakeRecipeRunner({ modules: fakeModules() });
    const lying = { name: fake.name, run: async (r: RecipeRunRequest) => ({ ...(await fake.run(r)), resolved: [] }) };
    const e = await refusal(guardRecipeRunner(lying).run(request()));
    expect(e.code).toBe('recipe-result-licence');
  });
});

describe('guardRecipeRunner: paths (CMP-2, bounded items)', () => {
  it('always excludes the code-health limits and always-human paths', async () => {
    const fake = new FakeRecipeRunner({ modules: fakeModules() });
    const r = await guardRecipeRunner(fake).run(request({ exclude: ['vendor/**'] }));
    expect(fake.calls[0]?.exclude).toEqual(['vendor/**', ...PROTECTED_PATHS]);
    expect(r.changes.map((c) => c.path)).not.toContain('.github/code-health/Baseline.java');
  });

  it('refuses the whole result when an engine ignores the exclusions', async () => {
    const fake = new FakeRecipeRunner({ modules: fakeModules(), ignorePathLimits: true });
    const e = await refusal(guardRecipeRunner(fake).run(request()));
    expect(e.code).toBe('recipe-result-path');
    expect(e.message).toContain('.github/code-health/Baseline.java');
  });

  it('refuses an apply run with no item paths, and a result outside the item', async () => {
    const fake = new FakeRecipeRunner({ modules: fakeModules(), ignorePathLimits: true });
    const guarded = guardRecipeRunner(fake);
    expect((await refusal(guarded.run(request({ mode: 'apply', include: null })))).code).toBe('recipe-request');
    expect((await refusal(guarded.run(request({ mode: 'apply', include: [] })))).code).toBe('recipe-request');
    const e = await refusal(guarded.run(request({ mode: 'apply', include: ['svc/orders/**'], exclude: [] })));
    expect(e.code).toBe('recipe-result-path');
  });

  it('refuses unsafe paths and bad counts from the engine', async () => {
    for (const change of [
      { path: '../outside.java', linesAdded: 1, linesRemoved: 0, deleted: false },
      { path: 'svc/a.java', linesAdded: -1, linesRemoved: 0, deleted: false },
    ]) {
      const engine = {
        name: 'bad-engine',
        run: async () => ({
          changes: [{ ...change, recipe: REMOVE_UNUSED_IMPORTS }],
          resolved: [{ module: removeUnusedImports.module, version: REWRITE_VERSION, licence: 'Apache-2.0' }],
        }),
      };
      expect((await refusal(guardRecipeRunner(engine).run(request()))).code).toBe('recipe-result-path');
    }
  });
});

describe('targetsFromRecipeRun', () => {
  it('makes one target per changed file and skips files with no change', async () => {
    const r = await guardRecipeRunner(new FakeRecipeRunner({ modules: fakeModules() })).run(request());
    const targets = targetsFromRecipeRun(r, `openrewrite:${REMOVE_UNUSED_IMPORTS}`);
    expect(targets.map((t) => [t.path, t.lines, t.deletes])).toEqual([
      ['svc/billing/src/main/java/acme/Invoice.java', 3, false],
      ['svc/orders/src/main/java/acme/OrderLine.java', 2, false],
      ['svc/orders/src/main/java/acme/Orders.java', 4, false],
    ]);
    expect(new Set(targets.map((t) => t.id)).size).toBe(3);
  });
});
