import { describe, expect, it } from 'vitest';
import {
  APACHE_OPENREWRITE_MODULES,
  checkRecipeLicences,
  checkResolvedModules,
  isPinnedVersion,
  MODERNE_SOURCE_AVAILABLE_MODULES,
  moduleRefusal,
} from './licence.js';

describe('decision L2: Apache-2.0 OpenRewrite modules only', () => {
  it('lists the 24 Apache-2.0 recipe-carrying modules of S-560 and no MSAL one', () => {
    // 29 Apache-2.0 rows minus the two BOMs, the two build plugins and rewrite-all.
    expect(APACHE_OPENREWRITE_MODULES.size).toBe(24);
    expect(MODERNE_SOURCE_AVAILABLE_MODULES.size).toBe(29);
    for (const m of APACHE_OPENREWRITE_MODULES) expect(MODERNE_SOURCE_AVAILABLE_MODULES.has(m)).toBe(false);
  });

  it.each([
    ['org.openrewrite:rewrite-java', '8.120.0', null],
    ['org.openrewrite.recipe:rewrite-jackson', '1.20.0', null],
    ['org.openrewrite.recipe:rewrite-static-analysis', '2.20.0', 'moderne-source-available'],
    ['org.openrewrite.recipe:rewrite-migrate-java', '3.20.0', 'moderne-source-available'],
    ['org.openrewrite:rewrite-javascript', '8.120.0', 'moderne-source-available'],
    ['io.moderne.recipe:rewrite-devcenter', '1.0.0', 'moderne-source-available'],
    ['io.moderne.recipe:rewrite-spring-boot-4', '1.0.0', 'moderne-proprietary'],
    ['org.openrewrite.recipe:rewrite-all', '1.10.0', 'pulls-moderne-modules'],
    ['org.openrewrite.recipe:rewrite-brand-new', '0.1.0', 'not-allowlisted'],
    ['com.example:rewrite-java', '8.120.0', 'not-allowlisted'],
    ['org.openrewrite:rewrite-java', 'latest.release', 'version-not-pinned'],
    ['org.openrewrite:rewrite-java', '8.+', 'version-not-pinned'],
    ['org.openrewrite:rewrite-java', '[8.0,9.0)', 'version-not-pinned'],
    ['org.openrewrite:rewrite-java', '8.121.0-SNAPSHOT', 'version-not-pinned'],
  ])('%s:%s -> %s', (module, version, reason) => {
    expect(moduleRefusal(module, version)).toBe(reason);
  });

  it('accepts release versions with qualifiers', () => {
    expect(isPinnedVersion('8.120.0')).toBe(true);
    expect(isPinnedVersion('2.0.0-rc.1')).toBe(true);
    expect(isPinnedVersion('')).toBe(false);
  });

  it('checks every named module once', () => {
    const refused = checkRecipeLicences([
      { module: 'org.openrewrite:rewrite-java', version: '8.120.0', recipe: 'a.B' },
      { module: 'org.openrewrite.recipe:rewrite-spring', version: '6.0.0', recipe: 'a.C' },
      { module: 'org.openrewrite.recipe:rewrite-spring', version: '6.0.0', recipe: 'a.D' },
    ]);
    expect(refused).toEqual([
      { module: 'org.openrewrite.recipe:rewrite-spring', version: '6.0.0', reason: 'moderne-source-available' },
    ]);
  });

  it('judges loaded OpenRewrite modules by allowlist and declared licence, and ignores other libraries', () => {
    expect(
      checkResolvedModules([
        { module: 'org.openrewrite:rewrite-java', version: '8.120.0', licence: 'Apache-2.0' },
        { module: 'org.openrewrite:rewrite-core', version: '8.120.0', licence: 'MSAL' },
        { module: 'org.openrewrite:rewrite-python', version: '8.120.0', licence: 'Apache-2.0' },
        { module: 'com.fasterxml.jackson.core:jackson-core', version: '2.18.0', licence: 'Apache-2.0' },
        { module: 'org.jetbrains:annotations', version: '26.0.0', licence: 'whatever' },
      ]).map((r) => [r.module, r.reason]),
    ).toEqual([
      ['org.openrewrite:rewrite-core', 'licence-not-apache'],
      ['org.openrewrite:rewrite-python', 'moderne-source-available'],
    ]);
  });
});
