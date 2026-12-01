import { describe, expect, it } from 'vitest';
import { HooksConfigError, resolveHooksConfig } from './config.js';
import { ALERT_FIELDS } from './testing/harness.js';

const listen = { host: '127.0.0.1', port: 8790 };
const gh = { name: 'github', kind: 'github', secret: 'hooks.github' };
const alert = { name: 'sensor', kind: 'alert', secret: 'hooks.sensor', fields: ALERT_FIELDS };

function problems(raw: unknown): string[] {
  try {
    resolveHooksConfig(raw);
  } catch (e) {
    if (e instanceof HooksConfigError) return e.problems;
    throw e;
  }
  return [];
}

describe('off unless configured', () => {
  it.each([
    ['absent', undefined],
    ['null', null],
    ['no sources key', { listen }],
    ['an empty source list', { listen, sources: [] }],
  ])('%s: hooks are off (null), nothing to bind', (_n, raw) => {
    expect(resolveHooksConfig(raw)).toBeNull();
  });

  it('a stray key is still refused even when no source is listed', () => {
    expect(problems({ sources: [], public: true })).toEqual(['hooks: unknown key "public"']);
  });
});

describe('defaults', () => {
  it('fills per-kind defaults', () => {
    const r = resolveHooksConfig({ listen, sources: [gh, alert] });
    const g = r?.sources.get('github');
    const a = r?.sources.get('sensor');
    expect(g).toMatchObject({ kind: 'github', maxBodyBytes: 1024 * 1024, perHour: 600, retentionMs: 7 * 24 * 3600e3 });
    expect(a).toMatchObject({ kind: 'alert', maxBodyBytes: 8192, perHour: 12, windowSeconds: 300 });
    expect(a?.retentionMs).toBe((2 * 300 + 60) * 1000);
    expect(a?.fields.get('firing')).toEqual({ kind: 'bool', required: true });
    expect(a?.fields.get('commit')).toEqual({ kind: 'hex', required: false });
  });
});

describe('refusals', () => {
  it.each([
    ['source name with upper case', { ...gh, name: 'GitHub' }, /name/],
    ['source name __proto__', { ...gh, name: '__proto__' }, /name/],
    ['source name with a slash', { ...gh, name: 'a/b' }, /name/],
    ['unknown kind', { ...gh, kind: 'gitlab' }, /kind/],
    ['secret value instead of a name', { ...gh, secret: 'ghs_abc DEF/+=' }, /secret/],
    ['body cap over the ceiling', { ...gh, maxBodyBytes: 5 * 1024 * 1024 }, /maxBodyBytes/],
    ['body cap zero', { ...gh, maxBodyBytes: 0 }, /maxBodyBytes/],
    ['rate cap zero', { ...gh, perHour: 0 }, /perHour/],
    ['rate cap fractional', { ...gh, perHour: 1.5 }, /perHour/],
    ['github retention under the 3-day redelivery window', { ...gh, replayRetentionHours: 24 }, /replayRetention/],
    ['github with alert fields', { ...gh, fields: ALERT_FIELDS }, /fields/],
    ['github with a window', { ...gh, windowSeconds: 60 }, /windowSeconds/],
    ['alert without fields', { ...alert, fields: undefined }, /fields/],
    ['alert with empty fields', { ...alert, fields: {} }, /fields/],
    ['alert window too wide', { ...alert, windowSeconds: 3600 }, /windowSeconds/],
    ['alert with retention', { ...alert, replayRetentionHours: 100 }, /replayRetention/],
    ['alert field kind "text"', { ...alert, fields: { note: { kind: 'text' } } }, /kind/],
    ['alert field named __proto__', { ...alert, fields: JSON.parse('{"__proto__":{"kind":"id"}}') }, /name/],
    ['alert field named constructor', { ...alert, fields: { constructor: { kind: 'id' } } }, /reserved/],
    ['alert field with an extra key', { ...alert, fields: { a: { kind: 'id', max: 3 } } }, /unknown key/],
    ['unknown source key', { ...gh, trusted: true }, /unknown key "trusted"/],
  ])('%s', (_n, source, re) => {
    const p = problems({ listen, sources: [source] });
    expect(p.length).toBeGreaterThan(0);
    expect(p.join('\n')).toMatch(re);
  });

  it('too many alert fields', () => {
    const fields = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`f${i}`, { kind: 'id' }]));
    expect(problems({ listen, sources: [{ ...alert, fields }] }).join()).toMatch(/at most 32/);
  });

  it('a name listed twice', () => {
    expect(problems({ listen, sources: [gh, { ...gh, secret: 'hooks.other' }] }).join()).toMatch(/listed twice/);
  });

  it('one secret per source: a shared registry name is refused', () => {
    expect(problems({ listen, sources: [gh, { ...alert, secret: 'hooks.github' }] }).join()).toMatch(
      /one secret per source/,
    );
  });

  it.each([
    [{ host: 'hooks.example.com', port: 8790 }, /host/],
    [{ host: '127.0.0.1', port: 0 }, /port/],
    [{ host: '127.0.0.1', port: 70000 }, /port/],
    [{ host: '127.0.0.1' }, /port/],
    [undefined, /listen/],
  ])('listen %j', (l, re) => {
    expect(problems({ listen: l, sources: [gh] }).join()).toMatch(re);
  });

  it('collects every problem, not only the first', () => {
    const p = problems({
      listen,
      sources: [
        { ...gh, perHour: 0, maxBodyBytes: 1 },
        { ...alert, fields: {} },
      ],
    });
    expect(p.length).toBe(3);
  });
});
