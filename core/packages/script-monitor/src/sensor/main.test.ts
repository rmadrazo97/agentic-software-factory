import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ALERT_SECRET,
  BASE,
  Clock,
  FACTORY_SOURCE,
  FACTORY_URL,
  FakeWeb,
  FORGE_API,
  REPO,
  TOKEN,
} from '../testing/index.js';
import { MONITOR_DIR, scriptBaselinePath } from './layout.js';
import { main, repoReader } from './main.js';

let dir: string;
let web: FakeWeb;
let logs: string[];

const inventory = {
  version: 1,
  factory: { url: FACTORY_URL, source: FACTORY_SOURCE },
  scripts: [
    {
      id: 'analytics',
      url: 'https://cdn.vendor.test/analytics.js',
      owner: '@dana',
      reason: 'Analytics',
      breaks: 'Dashboards',
      critical: false,
    },
  ],
};

function env(over: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    GITHUB_WORKSPACE: dir,
    GITHUB_API_URL: FORGE_API,
    GITHUB_REPOSITORY: REPO,
    GITHUB_TOKEN: TOKEN,
    GITHUB_RUN_ID: '4242',
    BASE_BRANCH: BASE,
    ASF_ALERT_SECRET: ALERT_SECRET,
    GITHUB_STEP_SUMMARY: join(dir, 'summary.md'),
    ...over,
  };
}

const deps = () => ({
  fetch: web.fetch,
  now: new Clock(new Date('2026-12-01T10:00:00Z')).now,
  log: (l: string) => logs.push(l),
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'asf-sm-'));
  mkdirSync(join(dir, MONITOR_DIR), { recursive: true });
  writeFileSync(join(dir, MONITOR_DIR, 'inventory.json'), JSON.stringify(inventory));
  web = new FakeWeb({}, () => new Date('2026-12-01T10:00:00Z'));
  web.cdn.set('https://cdn.vendor.test/analytics.js', { status: 200, body: 'v1' });
  logs = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('main', () => {
  it('runs, writes the job summary, exits 0', async () => {
    expect(await main(env(), deps())).toBe(0);
    const summary = readFileSync(join(dir, 'summary.md'), 'utf8');
    expect(summary).toContain('| script | analytics | first-copy |');
    expect(web.forge.pulls).toHaveLength(1);
  });

  it.each([
    ['a missing inventory', () => rmSync(join(dir, MONITOR_DIR, 'inventory.json')), {}],
    ['a bad inventory', () => writeFileSync(join(dir, MONITOR_DIR, 'inventory.json'), '{"version":1,"x":"$(id)"}'), {}],
    ['a run ID that is not a number', () => undefined, { GITHUB_RUN_ID: '12; rm -rf /' }],
    ['a factory with no secret', () => undefined, { ASF_ALERT_SECRET: undefined }],
    ['a factory with a short secret', () => undefined, { ASF_ALERT_SECRET: 'short' }],
    ['a bad repository name', () => undefined, { GITHUB_REPOSITORY: '../../etc' }],
  ])('fails closed on %s, touching nothing', async (_, prepare, over) => {
    prepare();
    expect(await main(env(over), deps())).toBe(1);
    expect(web.requests).toEqual([]);
    expect(logs.join('\n')).not.toContain('$(id)');
    expect(logs.join('\n')).not.toContain('rm -rf');
  });

  it('a forge error turns the job red', async () => {
    expect(await main(env({ GITHUB_TOKEN: 'wrong' }), deps())).toBe(1);
  });
});

describe('repoReader', () => {
  it('reads regular files under the checkout, refuses links and escapes', async () => {
    const read = repoReader(dir);
    expect(await read(scriptBaselinePath('absent'))).toBeNull();
    writeFileSync(join(dir, 'outside.json'), '{}');
    mkdirSync(join(dir, MONITOR_DIR, 'baseline', 'scripts'), { recursive: true });
    symlinkSync(join(dir, 'outside.json'), join(dir, scriptBaselinePath('linked')));
    await expect(read(scriptBaselinePath('linked'))).rejects.toThrow(/regular file/);
    await expect(read('../etc/passwd')).rejects.toThrow(/outside/);
  });
});
