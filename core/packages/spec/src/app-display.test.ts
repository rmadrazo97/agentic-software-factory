// An app's colour and related apps in the legacy layout (`apps.<app>.display.color`,
// `apps.<app>.related`): absent stays absent (X-1), present is carried as written, and validate
// refuses a related app the factory does not list, the app itself, or one listed twice. `explain`
// shows both rows.
import { readFileSync } from 'node:fs';
import { APP_DISPLAY_NAME_RE } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { explainTree } from './explain/index.js';
import { validateFactory } from './loader.js';
import { APP_RELATED_RULE } from './subset-table.js';
import type { V01Docs } from './testing/v01.js';
import { v01Files } from './testing/v01.js';

const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };

/** Two apps, `my-app` and `web`, each gated by the local policy. */
function twoApps(d: V01Docs, app: Record<string, unknown> = {}): void {
  d.factory.spec.apps = { 'my-app': { repo: '.', ...app }, web: { repo: 'https://github.com/octocat/web' } };
  d.policy.spec.apps = { 'my-app': { triggers: ['request'] }, web: { triggers: ['request'] } };
}

describe('apps.<app>.display and related (legacy)', () => {
  it('absent: the effective app has neither key (X-1)', () => {
    const r = validateFactory(v01Files(), target);
    expect(r.problems).toEqual([]);
    const app = r.config?.apps['my-app'] ?? {};
    expect(Object.hasOwn(app, 'display')).toBe(false);
    expect(Object.hasOwn(app, 'related')).toBe(false);
    const rows = explainTree(v01Files(), { controlRepo: target.controlRepo }).rows;
    expect(rows.find((x) => x.path === 'apps.my-app.display.name')).toBeUndefined();
  });

  it('present: carried as written, and explain shows both rows', () => {
    const files = v01Files((d) => twoApps(d, { display: { color: 'violet' }, related: ['web'] }));
    const r = validateFactory(files, target);
    expect(r.problems).toEqual([]);
    expect(r.config?.apps['my-app']?.display).toEqual({ color: 'violet' });
    expect(r.config?.apps['my-app']?.related).toEqual(['web']);
    const rows = explainTree(files, { controlRepo: target.controlRepo }).rows;
    expect(rows.find((x) => x.path === 'apps.my-app.display.color')?.value).toBe('violet');
    expect(rows.find((x) => x.path === 'apps.my-app.related')?.value).toEqual(['web']);
  });

  it.each([
    ['an app the factory does not list', ['ghost'], 'lists ghost as related, which the factory does not list'],
    ['the app itself', ['my-app'], 'app my-app lists itself as related'],
  ])('refuses %s, by name', (_, related, message) => {
    const r = validateFactory(
      v01Files((d) => twoApps(d, { related })),
      target,
    );
    expect(r.config).toBeNull();
    const p = r.problems.find((x) => x.rule === APP_RELATED_RULE);
    expect(p?.message).toContain(message);
    expect(p?.file).toBe('.factory/factory.yaml');
  });

  it('refuses a related app listed twice, and a colour not in the list (the schema)', () => {
    for (const app of [{ related: ['web', 'web'] }, { display: { color: 'pink' } }]) {
      const r = validateFactory(
        v01Files((d) => twoApps(d, app)),
        target,
      );
      expect(r.problems.length).toBeGreaterThan(0);
      expect(r.config).toBeNull();
    }
  });
});

describe('apps.<app>.display.name (legacy)', () => {
  it('present: carried as written, with or without a colour, and explain shows the row', () => {
    for (const display of [{ name: 'Get Rusty' }, { name: 'Get Rusty', color: 'rose' }]) {
      const files = v01Files((d) => twoApps(d, { display }));
      const r = validateFactory(files, target);
      expect(r.problems).toEqual([]);
      expect(r.config?.apps['my-app']?.display).toEqual(display);
      const rows = explainTree(files, { controlRepo: target.controlRepo }).rows;
      expect(rows.find((x) => x.path === 'apps.my-app.display.name')?.value).toBe('Get Rusty');
    }
  });

  it('accepts 60 characters, inner spaces and letters beyond ASCII', () => {
    for (const name of ['x'.repeat(60), 'Café   del Mar', 'é'.repeat(60), 'A']) {
      const r = validateFactory(
        v01Files((d) => twoApps(d, { display: { name } })),
        target,
      );
      expect(r.problems, name).toEqual([]);
    }
  });

  it.each([
    ['empty', ''],
    ['61 characters', 'x'.repeat(61)],
    ['a leading space', ' Get Rusty'],
    ['a trailing space', 'Get Rusty '],
    ['a newline', 'Get\nRusty'],
    ['a tab', 'Get\tRusty'],
    ['a C1 control', 'Get\u0085Rusty'],
    ['not text', 42],
  ])('refuses %s (the schema)', (_, name) => {
    const r = validateFactory(
      v01Files((d) => twoApps(d, { display: { name } })),
      target,
    );
    expect(r.problems.length).toBeGreaterThan(0);
    expect(r.config).toBeNull();
  });
});

describe('apps.<app>.display.name: one rule in both JSON schemas and the api', () => {
  const nameOf = (rel: string) =>
    JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8')).$defs.appDisplay.properties.name;
  const legacy = nameOf('../schemas/asf.dev/v1alpha1/factory.schema.json');
  const ofs = nameOf('../../factory/schemas/x-asf/repository.x-asf.schema.json');

  it('the legacy and OFS blocks are equal, and the pattern is the api regex', () => {
    expect(ofs).toEqual(legacy);
    expect(legacy.pattern).toBe(APP_DISPLAY_NAME_RE.source);
    expect(legacy).toMatchObject({ type: 'string', minLength: 1, maxLength: 60 });
  });
});
