// AU-12: `apps.<n>.maxParallelRuns`. Present and valid: it reaches the configuration. Absent: the
// configuration has no such field (X1). Invalid: refused with a named problem, nothing applies.
import { describe, expect, it } from 'vitest';
import { validateFactory } from './loader.js';
import { v01Files } from './testing/v01.js';

const target = { commit: 'b'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };
const withLimit = (maxParallelRuns?: unknown) =>
  validateFactory(
    v01Files((d) => {
      const app = (d.factory.spec.apps as unknown as Record<string, Record<string, unknown>>)['my-app'] ?? {
        repo: '.',
      };
      d.factory.spec.apps = {
        'my-app': { ...app, ...(maxParallelRuns !== undefined ? { maxParallelRuns } : {}) },
      } as never;
    }),
    target,
  );

describe('apps.<n>.maxParallelRuns (AU-12)', () => {
  it('absent: no field in the configuration', () => {
    const report = withLimit();
    expect(report.problems).toEqual([]);
    expect(report.config?.apps['my-app']).not.toHaveProperty('maxParallelRuns');
  });

  it('a whole number of 1 or more reaches the configuration', () => {
    const report = withLimit(1);
    expect(report.problems).toEqual([]);
    expect(report.config?.apps['my-app']?.maxParallelRuns).toBe(1);
  });

  it.each([[0], [-1], [1.5], ['two']])('%s is refused with a named problem, and nothing applies', (v) => {
    const report = withLimit(v);
    expect(report.problems.length).toBeGreaterThan(0);
    expect(report.problems.map((p) => `${p.file} ${p.rule}`).join('\n')).toMatch(/factory\.yaml/u);
    expect(report.config).toBeNull();
  });
});
