// Fixture loaders and a fake OpenRewrite module table for tests.
import { readFileSync } from 'node:fs';
import type { FakeModule } from '@asf/seams/fakes';
import type { IgnoreEntry } from '../split.js';

const dir = new URL('./fixtures/dead-code/', import.meta.url);

export function deadCodeFixture(): {
  codeowners: string;
  campaign: unknown;
  targets: unknown[];
  ignores: IgnoreEntry[];
} {
  const findings = JSON.parse(readFileSync(new URL('findings.json', dir), 'utf8')) as {
    targets: unknown[];
    ignores: IgnoreEntry[];
  };
  return {
    codeowners: readFileSync(new URL('codeowners.txt', dir), 'utf8'),
    campaign: JSON.parse(readFileSync(new URL('campaign.json', dir), 'utf8')),
    targets: findings.targets,
    ignores: findings.ignores,
  };
}

export const REWRITE_VERSION = '8.120.0';
export const RECIPE_BOM_VERSION = '3.68.0';

export const REMOVE_UNUSED_IMPORTS = 'org.openrewrite.java.RemoveUnusedImports';
export const CHANGE_TYPE_JUNIT = 'org.openrewrite.java.ChangeType';

/** A Java fixture repo as the fake engine sees it. Licences follow S-560. */
export function fakeModules(): Record<string, FakeModule> {
  return {
    'org.openrewrite:rewrite-java': {
      licence: 'Apache-2.0',
      pulls: ['org.openrewrite:rewrite-core'],
      recipes: {
        [REMOVE_UNUSED_IMPORTS]: [
          { path: 'svc/orders/src/main/java/acme/Orders.java', linesAdded: 0, linesRemoved: 4, deleted: false },
          { path: 'svc/orders/src/main/java/acme/OrderLine.java', linesAdded: 0, linesRemoved: 2, deleted: false },
          { path: 'svc/billing/src/main/java/acme/Invoice.java', linesAdded: 0, linesRemoved: 3, deleted: false },
          { path: '.github/code-health/Baseline.java', linesAdded: 0, linesRemoved: 1, deleted: false },
          { path: 'svc/billing/src/main/java/acme/Unchanged.java', linesAdded: 0, linesRemoved: 0, deleted: false },
        ],
      },
    },
    'org.openrewrite:rewrite-core': { licence: 'Apache-2.0' },
    'org.openrewrite.recipe:rewrite-static-analysis': {
      licence: 'Moderne Source Available License',
      recipes: { 'org.openrewrite.staticanalysis.CommonStaticAnalysis': [] },
    },
    'org.openrewrite.recipe:rewrite-all': {
      licence: 'Apache-2.0',
      pulls: ['org.openrewrite:rewrite-python', 'org.openrewrite:rewrite-java'],
      recipes: {
        'org.openrewrite.java.RemoveUnusedImports': [
          { path: 'svc/orders/src/main/java/acme/Orders.java', linesAdded: 0, linesRemoved: 4, deleted: false },
        ],
      },
    },
    'org.openrewrite:rewrite-python': { licence: 'Moderne Source Available License' },
    // Invented dependency: proves the guard checks transitive modules, not only the named ones.
    'org.openrewrite.recipe:rewrite-jackson': {
      licence: 'Apache-2.0',
      pulls: ['org.openrewrite.recipe:rewrite-migrate-java'],
      recipes: { 'org.openrewrite.java.jackson.CodehausToFasterXML': [] },
    },
    'org.openrewrite.recipe:rewrite-migrate-java': { licence: 'Moderne Source Available License' },
  };
}
