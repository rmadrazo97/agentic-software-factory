// v1.x CMP: the reference fake passes the `RecipeRunner` contract suite (V1x contracts design §3).
import { recipeRunnerContract } from '../contract/recipe-runner.js';
import { FakeRecipeRunner } from './recipe-runner.js';

const VERSION = '8.40.2';
const RECIPE = 'org.openrewrite.java.RemoveUnusedImports';

recipeRunnerContract('FakeRecipeRunner', async () => ({
  runner: new FakeRecipeRunner({
    bomVersion: VERSION,
    modules: {
      'org.openrewrite:rewrite-java': {
        licence: 'Apache-2.0',
        pulls: ['org.openrewrite:rewrite-core'],
        recipes: {
          [RECIPE]: [
            { path: 'src/main/java/a/A.java', linesAdded: 0, linesRemoved: 2, deleted: false },
            { path: 'src/main/java/b/B.java', linesAdded: 0, linesRemoved: 1, deleted: false },
          ],
        },
      },
      'org.openrewrite:rewrite-core': { licence: 'Apache-2.0' },
    },
  }),
  checkoutDir: '/work/checkout',
  recipe: { module: 'org.openrewrite:rewrite-java', version: VERSION, recipe: RECIPE },
  touches: ['src/main/java/a/A.java', 'src/main/java/b/B.java'],
}));
