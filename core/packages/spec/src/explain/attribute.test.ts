// The combined policy's origins: the last source that changed a value, or that states it.
import type { PolicySpec } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_POLICY, combine } from '../combine/table.js';
import type { PolicySource } from './attribute.js';
import { attributePolicy } from './attribute.js';

/** A source whose origin names the file and the path it was asked about. */
function src(file: string, spec: PolicySpec): PolicySource {
  return { spec, origin: (docPath) => ({ file: `${file}#${docPath.join('.')}`, line: 1 }) };
}

const a = src('a', {
  apps: { web: { triggers: ['request', 'backlog'] } },
  areas: [{ paths: ['db/**'], maxTier: 'approve-merge' }],
  ceilings: { maxTurns: 40, maxOpenPRs: 5 },
});
const b = src('b', {
  apps: { web: { triggers: ['request'] } },
  areas: [{ paths: ['docs/**'] }, { paths: ['db/**'], maxTier: 'full-review' }],
  ceilings: { maxTurns: 60, egress: 'package-mirrors' },
});

describe('attributePolicy', () => {
  const p = attributePolicy(BUILT_IN_POLICY, [a, b], [{ ceilings: { maxOpenPRs: 3 } }]);

  it('combines exactly as SpecApi.combine does', () => {
    expect(p.spec).toEqual(
      combine({ builtIn: BUILT_IN_POLICY, local: [a.spec, b.spec], packs: [{ ceilings: { maxOpenPRs: 3 } }] }),
    );
  });

  it('min: the source with the lower number; a later equal or higher one does not take it', () => {
    expect(p.origin(['ceilings', 'maxTurns'])).toEqual({ file: 'a#spec.ceilings.maxTurns', line: 1 });
  });

  it('a pack that lowers a number is its origin', () => {
    expect(p.origin(['ceilings', 'maxOpenPRs'])).toBe('pack');
  });

  it('intersect: the source that narrowed the list', () => {
    expect(p.origin(['apps', 'web', 'triggers'])).toEqual({ file: 'b#spec.apps.web.triggers', line: 1 });
  });

  it('a value restated as the built-in is the file that states it; one no file states is built-in', () => {
    expect(p.origin(['ceilings', 'egress'])).toEqual({ file: 'b#spec.ceilings.egress', line: 1 });
    expect(p.origin(['ceilings', 'isolation'])).toBe('built-in');
    expect(p.origin(['dataBoundaries', 'history'])).toBe('built-in');
  });

  it('areas are addressed by identity: the merged maxTier comes from the file that made it stricter', () => {
    const db = { area: JSON.stringify([['*'], ['db/**']]) };
    expect(p.origin(['areas', db, 'maxTier'])).toEqual({ file: 'b#spec.areas.1.maxTier', line: 1 });
    // Both files state the same paths: the last that states it.
    expect(p.origin(['areas', db, 'paths'])).toEqual({ file: 'b#spec.areas.1.paths', line: 1 });
  });

  it('a value the combined policy does not hold has no origin', () => {
    expect(p.origin(['ceilings', 'tools'])).toBeNull();
    expect(p.origin(['mergeTiers', 'autoMerge'])).toBeNull();
  });
});
