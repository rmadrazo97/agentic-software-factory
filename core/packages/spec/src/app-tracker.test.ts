// AU-2 (plan-autonomy §3; proposed decision 87): `apps.<app>.tracker: issues`. Absent: no key in the
// effective config (X-1). Present: carried as is. Present but unusable: refused by name, an app whose
// name gives no usable key prefix (or the reserved `ASF`), or two apps whose prefixes collide.
import { describe, expect, it } from 'vitest';
import { validateFactory } from './loader.js';
import type { V01Docs } from './testing/v01.js';
import { v01Files } from './testing/v01.js';

const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };

function rename(d: V01Docs, name: string): void {
  d.factory.spec.apps = { [name]: { repo: '.' } };
  d.policy.spec.apps = { [name]: { triggers: ['request'] } };
}

describe('AU-2: apps.<app>.tracker', () => {
  it('absent: the effective app has no tracker (X-1)', () => {
    const r = validateFactory(v01Files(), target);
    expect(r.problems).toEqual([]);
    expect(Object.hasOwn(r.config?.apps['my-app'] ?? {}, 'tracker')).toBe(false);
  });

  it('issues: carried into the effective config', () => {
    const r = validateFactory(
      v01Files((d) => {
        Object.assign(d.factory.spec.apps?.['my-app'] ?? {}, { tracker: 'issues' });
      }),
      target,
    );
    expect(r.problems).toEqual([]);
    expect(r.config?.apps['my-app']?.tracker).toBe('issues');
  });

  it('another value is refused by the schema', () => {
    const r = validateFactory(
      v01Files((d) => {
        Object.assign(d.factory.spec.apps?.['my-app'] ?? {}, { tracker: 'jira' });
      }),
      target,
    );
    expect(r.problems.length).toBeGreaterThan(0);
    expect(r.config).toBeNull();
  });

  it("an app whose prefix is the reserved ASF (Ring 0's keys) is refused by name", () => {
    const r = validateFactory(
      v01Files((d) => {
        rename(d, 'asf');
        Object.assign(d.factory.spec.apps?.asf ?? {}, { tracker: 'issues' });
      }),
      target,
    );
    expect(r.problems.map((p) => p.rule)).toContain('tracker-key-prefix');
    expect(r.config).toBeNull();
  });

  it('two apps on one prefix are refused by name; one of them alone is accepted', () => {
    const two = (both: boolean) =>
      validateFactory(
        v01Files((d) => {
          d.factory.spec.apps = {
            'my-app': { repo: '.', tracker: 'issues' },
            myapp: { repo: '.', ...(both ? { tracker: 'issues' as const } : {}) },
          };
          d.policy.spec.apps = { 'my-app': { triggers: ['request'] }, myapp: { triggers: ['request'] } };
        }),
        target,
      );
    const refused = two(true);
    expect(refused.problems.map((p) => p.rule)).toContain('tracker-key-prefix');
    expect(refused.problems.find((p) => p.rule === 'tracker-key-prefix')?.message).toContain('MYAPP');
    expect(two(false).problems.map((p) => p.rule)).not.toContain('tracker-key-prefix');
  });
});
