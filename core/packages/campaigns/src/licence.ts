// Decision L2 (owner, 2026-11-30; code health §5): Apache-2.0 OpenRewrite modules only. Recipes
// under the Moderne Source Available License forbid paid services that run them, which is our
// consulting model. The check is an allowlist: anything not named here is refused, so a new or
// renamed module fails closed until a person adds it. Source: S-560, the module/licence table at
// `rewrite-bom` 8.120.0 / `rewrite-recipe-bom` 3.68.0 (retrieved 2026-11-30).
import type { RecipeRef, ResolvedModule } from '@asf/seams';

const CORE_GROUP = 'org.openrewrite';
const RECIPE_GROUP = 'org.openrewrite.recipe';

/** Apache-2.0 modules that can carry recipes. BOMs and build plugins name no recipe and are not listed. */
export const APACHE_OPENREWRITE_MODULES: ReadonlySet<string> = new Set([
  ...[
    'core',
    'docker',
    'gradle',
    'groovy',
    'hcl',
    'java',
    'json',
    'kotlin',
    'maven',
    'polyglot',
    'properties',
    'protobuf',
    'templating',
    'toml',
    'xml',
    'yaml',
  ].map((m) => `${CORE_GROUP}:rewrite-${m}`),
  ...['jackson', 'java-dependencies', 'liberty', 'micronaut', 'netty', 'openapi', 'quarkus', 'third-party'].map(
    (m) => `${RECIPE_GROUP}:rewrite-${m}`,
  ),
]);

/** Moderne Source Available modules (S-560), named so the refusal can say why. */
export const MODERNE_SOURCE_AVAILABLE_MODULES: ReadonlySet<string> = new Set([
  ...['android', 'coldfusion', 'csharp', 'go', 'javascript', 'mainframe', 'python', 'ruby', 'scala'].map(
    (m) => `${CORE_GROUP}:rewrite-${m}`,
  ),
  ...[
    'apache',
    'cucumber-jvm',
    'github-actions',
    'gitlab',
    'hibernate',
    'jenkins',
    'joda',
    'logging-frameworks',
    'micrometer',
    'migrate-gradle',
    'migrate-java',
    'okhttp',
    'pmd',
    'prethink',
    'rewrite',
    'spring',
    'spring-to-quarkus',
    'static-analysis',
    'testing-frameworks',
  ].map((m) => `${RECIPE_GROUP}:rewrite-${m}`),
  'io.moderne.recipe:rewrite-devcenter',
]);

/** Apache-2.0 itself, but its build depends on MSAL modules, so using it pulls MSAL code (S-560 "trap"). */
export const PULLS_MODERNE_MODULES: ReadonlySet<string> = new Set([`${RECIPE_GROUP}:rewrite-all`]);

export type LicenceRefusal =
  | 'moderne-source-available'
  | 'moderne-proprietary'
  | 'pulls-moderne-modules'
  | 'not-allowlisted'
  | 'licence-not-apache'
  | 'version-not-pinned';

export interface RefusedModule {
  module: string;
  version: string;
  reason: LicenceRefusal;
}

/** Exact release versions only: no ranges, `+`, `latest.*` or snapshots (a pinned tool, code health §1). */
const PINNED_VERSION = /^[0-9]+(\.[0-9]+){0,3}([.-][A-Za-z0-9]+)*$/;

export function isPinnedVersion(version: string): boolean {
  return PINNED_VERSION.test(version) && !/snapshot/i.test(version) && version.length <= 64;
}

/** Why a module may not be used, or null when it may. */
export function moduleRefusal(module: string, version: string): LicenceRefusal | null {
  if (!isPinnedVersion(version)) return 'version-not-pinned';
  if (PULLS_MODERNE_MODULES.has(module)) return 'pulls-moderne-modules';
  if (MODERNE_SOURCE_AVAILABLE_MODULES.has(module)) return 'moderne-source-available';
  if (module.startsWith('io.moderne')) return 'moderne-proprietary';
  if (!APACHE_OPENREWRITE_MODULES.has(module)) return 'not-allowlisted';
  return null;
}

/** Checks the modules a campaign names, before any engine runs. */
export function checkRecipeLicences(recipes: readonly RecipeRef[]): RefusedModule[] {
  const out: RefusedModule[] = [];
  const seen = new Set<string>();
  for (const r of recipes) {
    const key = `${r.module}@${r.version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const reason = moduleRefusal(r.module, r.version);
    if (reason) out.push({ module: r.module, version: r.version, reason });
  }
  return out;
}

/**
 * Checks what the engine actually loaded. Every OpenRewrite module (any `org.openrewrite*` or
 * `io.moderne*` group) must be allowlisted and must declare Apache-2.0; other libraries on the
 * engine's classpath (parsers' own dependencies) are the client's build and not judged here.
 */
export function checkResolvedModules(resolved: readonly ResolvedModule[]): RefusedModule[] {
  const out: RefusedModule[] = [];
  for (const m of resolved) {
    const group = m.module.split(':')[0] ?? '';
    const isRewrite = group === CORE_GROUP || group.startsWith(`${CORE_GROUP}.`) || group.startsWith('io.moderne');
    if (!isRewrite) continue;
    const reason = moduleRefusal(m.module, m.version);
    if (reason) out.push({ module: m.module, version: m.version, reason });
    else if (!/^Apache-2\.0$/i.test(m.licence.trim()))
      out.push({ module: m.module, version: m.version, reason: 'licence-not-apache' });
  }
  return out;
}
