// An app's colour and related apps on an OFS tree (`repositories[].x-asf.apps.<app>.display.color`,
// `.related`): absent stays absent (X-1), present is carried into the effective config, and
// `factory validate` (`loadFactory`) refuses a related app that is not listed, the app itself, or
// one listed twice, with a clear reason.
import { describe, expect, it } from 'vitest';
import { loadFactory } from './load.js';
import { appOf, baseSpec, COMMIT, CONTROL, configOf, edited, run, specFiles, type TreeSpec } from './testing/tree.js';

const files = (s: TreeSpec) => new Map(Object.entries(specFiles(s)).map(([p, t]) => [p, new TextEncoder().encode(t)]));
const validate = (s: TreeSpec) => loadFactory({ files: files(s), commit: COMMIT, controlRepo: CONTROL });
/** The base tree with `web`'s fields set. */
const withWeb = (fields: Record<string, unknown>) => edited((s) => Object.assign(appOf(s, 'web'), fields));

describe('apps.<app>.display and related (OFS)', () => {
  it('absent: the effective app has neither key (X-1)', () => {
    const app = configOf(run(baseSpec())).apps.web ?? {};
    expect(Object.hasOwn(app, 'display')).toBe(false);
    expect(Object.hasOwn(app, 'related')).toBe(false);
  });

  it('present: carried into the effective config as written (one side)', () => {
    const c = configOf(
      run(
        edited((s) => {
          appOf(s, 'web').display = { color: 'teal' };
          appOf(s, 'web').related = ['console'];
        }),
      ),
    );
    expect(c.apps.web?.display).toEqual({ color: 'teal' });
    expect(c.apps.web?.related).toEqual(['console']);
    expect(Object.hasOwn(c.apps.console ?? {}, 'related')).toBe(false);
  });

  it('validate accepts a related app the factory lists', () => {
    const r = validate(withWeb({ related: ['console'] }));
    expect(r.ok, JSON.stringify(r.ok ? '' : r.problems)).toBe(true);
  });

  it.each([
    ['an app the factory does not list', ['ghost'], 'lists ghost as related, which the factory does not list'],
    ['the app itself', ['web'], 'app web lists itself as related'],
  ])('validate refuses %s, by name', (_, related, message) => {
    const r = validate(withWeb({ related }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.map((p) => p.rule)).toEqual(['guardrail.app-related']);
    expect(r.problems[0]?.message).toContain(message);
    expect(r.problems[0]?.file).toBe('.factory/factory.yaml');
  });

  it('validate refuses a related app listed twice, and a colour not in the list (the schema)', () => {
    const message = (s: TreeSpec) => {
      const r = validate(s);
      return r.ok ? '' : r.problems.map((p) => p.message).join('\n');
    };
    expect(message(withWeb({ related: ['console', 'console'] }))).toContain('/apps/web/related: uniqueItems');
    expect(message(withWeb({ display: { color: 'pink' } }))).toContain('/apps/web/display/color: enum');
  });
});

describe('apps.<app>.display.name (OFS)', () => {
  it('absent: no name in the effective display (X-1)', () => {
    const c = configOf(run(withWeb({ display: { color: 'teal' } })));
    expect(c.apps.web?.display).toEqual({ color: 'teal' });
  });

  it('present: carried into the effective config as written, with or without a colour', () => {
    for (const display of [{ name: 'Get Rusty' }, { name: 'Get Rusty', color: 'rose' }, { name: '🦀'.repeat(60) }]) {
      const c = configOf(run(withWeb({ display: { ...display } })));
      expect(c.apps.web?.display).toEqual(display);
      const r = validate(withWeb({ display }));
      expect(r.ok, JSON.stringify(r.ok ? '' : r.problems)).toBe(true);
    }
  });

  it.each([
    ['empty', '', 'minLength'],
    ['61 characters', 'x'.repeat(61), 'maxLength'],
    ['a leading space', ' Get Rusty', 'pattern'],
    ['a trailing space', 'Get Rusty ', 'pattern'],
    ['a newline', 'Get\nRusty', 'pattern'],
    ['a tab', 'Get\tRusty', 'pattern'],
    ['a C1 control', 'Get\u0085Rusty', 'pattern'],
    ['61 emoji', '🦀'.repeat(61), 'maxLength'],
  ])('validate refuses %s (the schema)', (_, name, keyword) => {
    const r = validate(withWeb({ display: { name } }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.map((p) => p.message).join('\n')).toContain(`/apps/web/display/name: ${keyword}`);
  });
});
