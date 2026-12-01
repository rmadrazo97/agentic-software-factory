import { describe, expect, it } from 'vitest';
import { InventoryError, inventoryHosts, parseInventory } from './inventory.js';
import { scriptBaselinePath, scriptCopyPath } from './layout.js';

const enc = (v: unknown) => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v));

const script = {
  id: 'analytics',
  url: 'https://cdn.vendor.test/analytics.js',
  owner: '@acme/growth',
  reason: 'Page analytics for the marketing team',
  breaks: 'Marketing dashboards stop filling',
  critical: false,
};
const valid = {
  version: 1,
  factory: { url: 'https://factory.test/v1/hooks/script-monitor', source: 'script-monitor' },
  scripts: [script],
  pages: [{ id: 'checkout', url: 'https://shop.example.test/checkout', owner: '@dana' }],
};

const withScript = (patch: Record<string, unknown>) => ({ ...valid, scripts: [{ ...script, ...patch }] });

describe('inventory', () => {
  it('parses a valid inventory with defaults', () => {
    const inv = parseInventory(enc(valid));
    expect(inv.scripts[0]).toMatchObject({ id: 'analytics', hash: 'on', hosts: [] });
    expect(inv.perScriptHourlyCap).toBe(3);
    expect(inv.logOnlyUntil).toBeNull();
    expect([...inventoryHosts(inv)].sort()).toEqual(['cdn.vendor.test', 'shop.example.test']);
  });

  it('works without a factory: the sensor runs on its own', () => {
    expect(parseInventory(enc({ ...valid, factory: undefined })).factory).toBeNull();
  });

  // Hostile file names: an ID becomes a file name, a branch segment and an alert field.
  it.each([
    '../x',
    '..',
    'a/b',
    'a\\b',
    '.github',
    'A-upper',
    'with space',
    'semi;colon',
    '$(id)',
    'a'.repeat(41),
    '',
    'con',
    'lpt1',
    'café',
    'tab\tname',
    '-leading',
    'x.js',
  ])('refuses the ID %j', (id) => {
    expect(() => parseInventory(enc(withScript({ id })))).toThrow(InventoryError);
  });

  it.each([
    'http://cdn.vendor.test/a.js',
    'https://user:pw@cdn.vendor.test/a.js',
    'https://cdn.vendor.test/a.js#frag',
    'https://127.0.0.1/a.js',
    'https://[::1]/a.js',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://cdn.vendor.test/a .js',
    'not a url',
  ])('refuses the script URL %j', (url) => {
    expect(() => parseInventory(enc(withScript({ url })))).toThrow(InventoryError);
  });

  it('refuses unknown keys, duplicates, bad owners and empty inventories', () => {
    expect(() => parseInventory(enc(withScript({ verdict: 'benign' })))).toThrow(/unknown key/);
    expect(() => parseInventory(enc({ ...valid, lessons: [] }))).toThrow(/unknown key/);
    expect(() => parseInventory(enc({ ...valid, scripts: [script, script] }))).toThrow(/twice/);
    expect(() => parseInventory(enc(withScript({ owner: 'dana' })))).toThrow(/owner/);
    expect(() => parseInventory(enc({ version: 1 }))).toThrow(/no script/);
    expect(() => parseInventory(enc('not json'))).toThrow(/JSON/);
    expect(() => parseInventory(new Uint8Array([0xff, 0xfe]))).toThrow(/UTF-8/);
    expect(() => parseInventory(enc({ ...valid, version: 2 }))).toThrow(/version/);
  });

  it('refuses control and bidi characters in free text', () => {
    expect(() => parseInventory(enc(withScript({ reason: 'ok‮evil' })))).toThrow(InventoryError);
    expect(() => parseInventory(enc(withScript({ breaks: 'line\nbreak' })))).toThrow(InventoryError);
  });

  it('pins the factory URL to /v1/hooks/<source>', () => {
    const bad = [
      { url: 'https://factory.test/v1/hooks/other', source: 'script-monitor' },
      { url: 'https://factory.test/v1/hooks/script-monitor?x=1', source: 'script-monitor' },
      { url: 'http://factory.test/v1/hooks/script-monitor', source: 'script-monitor' },
      { url: 'https://factory.test/v1/hooks/Bad', source: 'Bad' },
    ];
    for (const factory of bad) expect(() => parseInventory(enc({ ...valid, factory }))).toThrow(InventoryError);
  });

  it('bounds the numbers and the log-only instant', () => {
    expect(() => parseInventory(enc({ ...valid, perScriptHourlyCap: 0 }))).toThrow(InventoryError);
    expect(() => parseInventory(enc({ ...valid, maxBytes: 1e12 }))).toThrow(InventoryError);
    expect(() => parseInventory(enc({ ...valid, logOnlyUntil: 'tomorrow' }))).toThrow(InventoryError);
    expect(parseInventory(enc({ ...valid, logOnlyUntil: '2026-12-03T09:00:00Z' })).logOnlyUntil?.toISOString()).toBe(
      '2026-12-03T09:00:00.000Z',
    );
  });

  it('builds every written path from the ID alone', () => {
    expect(scriptBaselinePath('analytics')).toBe('.github/script-monitor/baseline/scripts/analytics.json');
    expect(scriptCopyPath('analytics')).toBe('.github/script-monitor/copies/analytics.txt');
  });
});
