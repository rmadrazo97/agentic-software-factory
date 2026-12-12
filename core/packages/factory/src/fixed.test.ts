// plan-ofs WP2a (§4.1, A3): the layout and path-rule fixtures. Each `fixtures/paths/accepted/*.json`
// tree listing must pass; each `fixtures/paths/rejected/*.json` must give exactly its expected
// diagnostics. A fixture is `{description, lock: [lock-listed paths] | null (lock-less), paths, expect}`.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkLayout } from './fixed.js';

interface Fixture {
  description: string;
  lock: string[] | null;
  paths: string[];
  expect: { code: string; file: string }[];
}

const DIR = new URL('../fixtures/paths/', import.meta.url);
function load(kind: 'accepted' | 'rejected'): [string, Fixture][] {
  const dir = new URL(`${kind}/`, DIR);
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => [f, JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as Fixture]);
}
const run = (f: Fixture) =>
  checkLayout({ paths: f.paths, lockListed: f.lock === null ? null : new Set(f.lock) })
    .map((d) => ({ code: d.code, file: d.file }))
    .sort((a, b) => `${a.code} ${a.file}`.localeCompare(`${b.code} ${b.file}`));

describe('plan-ofs §4.1: accepted layouts', () => {
  for (const [name, f] of load('accepted')) {
    it(`${name}: ${f.description}`, () => {
      expect(f.expect).toEqual([]);
      expect(run(f)).toEqual([]);
    });
  }
});

describe('plan-ofs §4.1: rejected layouts and paths', () => {
  const rejected = load('rejected');
  for (const [name, f] of rejected) {
    it(`${name}: ${f.description}`, () => {
      expect(f.expect.length).toBeGreaterThan(0);
      const want = [...f.expect].sort((a, b) => `${a.code} ${a.file}`.localeCompare(`${b.code} ${b.file}`));
      expect(run(f)).toEqual(want);
    });
  }

  it('messages show hidden, bidi and control characters as escapes, never raw', () => {
    const hidden = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]|(?! )\p{Zs}/u;
    for (const [name, f] of rejected)
      for (const d of checkLayout({ paths: f.paths, lockListed: f.lock === null ? null : new Set(f.lock) }))
        expect(hidden.test(d.message), `${name}: ${d.message}`).toBe(false);
    const [d] = checkLayout({ paths: ['factory.yaml', 'x-asf/a\u202eb.txt'], lockListed: null });
    expect(d?.message).toContain('x-asf/a\\u{202e}b.txt');
    const dup = checkLayout({ paths: ['factory.yaml', 'README.md', 'readme.md'], lockListed: null });
    expect(dup.map((x) => x.code)).toContain('case-duplicate');
  });

  it('every path-rule code has a refusing fixture', () => {
    const covered = new Set(rejected.flatMap(([, f]) => f.expect.map((e) => e.code)));
    for (const code of [
      'unexpected-path',
      'nested-factory-root',
      'case-duplicate',
      'unknown-stage-file',
      'unsupported-in-profile',
    ])
      expect(covered.has(code), code).toBe(true);
  });
});

describe('plan-ofs §4.1: rule details', () => {
  it('a lock-listed file beside a vendored skill is accepted; the same file unlisted is refused', () => {
    const paths = ['factory.yaml', 'skills/np-guide/SKILL.md', 'skills/np-guide/templates/brief.md'];
    expect(checkLayout({ paths, lockListed: new Set(paths.slice(1)) })).toEqual([]);
    expect(checkLayout({ paths, lockListed: new Set([paths[1] ?? '']) }).map((d) => d.code)).toEqual([
      'unexpected-path',
    ]);
  });

  it('a lock-less tree skips only the lock-listed rules', () => {
    expect(checkLayout({ paths: ['factory.yaml', 'x-asf/anything.txt', 'stages/s.md'], lockListed: null })).toEqual([]);
    expect(checkLayout({ paths: ['factory.yaml', 'runners/r.yml'], lockListed: null }).map((d) => d.code)).toEqual([
      'unexpected-path',
    ]);
  });

  it('diagnostics are errors in the resolve layer, with a fix', () => {
    const [d] = checkLayout({ paths: ['factory.yaml', 'notes.txt'], lockListed: null });
    expect(d).toMatchObject({ code: 'unexpected-path', severity: 'error', layer: 'resolve', file: 'notes.txt' });
    expect(d?.fix).not.toBe('');
  });
});
