// `factory context <app>`: lists an app's context files by kind, searches, prints one file, and says
// plainly when the service is too old to serve them.
import type { ContextFileOutput, ContextFilesOutput } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTestEnv, type TestEnv } from './testing/env.js';

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

const SHA = 'abcdef1'.padEnd(40, '0');
const STEP = '00000000-0000-4000-8000-000000000001';
const LIST: ContextFilesOutput = {
  app: 'shop',
  commits: { app: SHA, shared: null },
  files: [
    { kind: 'long', scope: 'app', path: 'AGENTS.md', modifiedAt: '2026-12-16T10:00:00.000Z', bytes: 1200 },
    {
      kind: 'long',
      scope: 'app',
      path: 'context/security.md',
      modifiedAt: null,
      bytes: 10,
      staleAfter: '2026-12-01T00:00:00.000Z',
      overdue: true,
    },
    { kind: 'long', scope: 'app', path: 'context/private/x.md', modifiedAt: null, bytes: 3, leftOut: 'denied' },
    {
      kind: 'medium',
      scope: 'app',
      path: 'context/recent/2026-12-10-GH-9.md',
      key: 'GH-9',
      modifiedAt: '2026-12-10T08:00:00.000Z',
      bytes: 20,
      expiresAt: '2027-01-09T00:00:00.000Z',
    },
    {
      kind: 'short',
      scope: 'app',
      path: 'GH-7/build-2.md',
      step: STEP,
      key: 'GH-7',
      modifiedAt: '2026-12-12T10:00:00.000Z',
      bytes: 90,
      expiresAt: '2027-01-11T10:00:00.000Z',
      match: 'text',
      snippet: 'Ran \u001b[31mthe tests',
    },
  ],
  truncated: true,
};

describe('factory context', () => {
  it('lists the files by kind, with only what is served, and says when the list is cut', async () => {
    t.server.onOptional('contextFiles', () => LIST);
    expect(await t.run('context', 'shop')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('shop: 5 files (app repo at abcdef1; Shared could not be read)');
    expect(out).toContain('Long · this app\n  AGENTS.md   modified 2026-12-16 10:00 UTC   1.2 KB');
    expect(out).toContain('context/security.md   modified —   10 B   (review was due 2026-12-01 00:00 UTC)');
    expect(out).toContain('(not readable: denied)');
    expect(out).toContain('Medium · recent answers');
    expect(out).toContain('handed to agents until 2027-01-09 00:00 UTC');
    expect(out).toContain(`kept until 2027-01-11 10:00 UTC; step ${STEP}`);
    expect(out).not.toContain('\u001b');
    expect(out).toContain('Some files are not listed.');
    expect(out).not.toContain('Shared (factory-wide)');
  });

  it('--json prints the answer as it is', async () => {
    t.server.onOptional('contextFiles', () => LIST);
    expect(await t.run('context', 'shop', '--json')).toBe(0);
    expect(JSON.parse(t.stdout())).toEqual(LIST);
  });

  it('--show prints one file with its served meta and body', async () => {
    const file: ContextFileOutput = {
      kind: 'long',
      scope: 'shared',
      path: 'context/terms.md',
      commit: SHA,
      body: '# Terms\nA word.',
      behind: 3,
      modifiedAt: '2026-12-16T10:00:00.000Z',
    };
    t.server.onOptional('contextFile', () => file);
    expect(await t.run('context', 'shop', '--show', 'context/terms.md', '--shared')).toBe(0);
    expect(t.stdout()).toBe(
      [
        'context/terms.md',
        'long · Shared · @abcdef1 · 3 commits behind · modified 2026-12-16 10:00 UTC',
        '',
        '# Terms\nA word.',
      ].join('\n'),
    );
  });

  it('refuses --shared with a step, and --search with --show', async () => {
    expect(await t.run('context', 'shop', '--show', STEP, '--shared')).not.toBe(0);
    expect(t.stderr()).toContain('--shared names a file of the control repo');
    expect(await t.run('context', 'shop', '--show', 'AGENTS.md', '--search', 'x')).not.toBe(0);
    expect(t.stderr()).toContain('--search or --show, not both');
  });

  it('an older service: says it does not serve context files yet', async () => {
    expect(await t.run('context', 'shop')).not.toBe(0);
    expect(t.stderr()).toContain('does not serve context files yet');
    expect(await t.run('context', 'shop', '--show', 'AGENTS.md')).not.toBe(0);
    expect(t.stderr()).toContain('does not serve context files yet');
  });
});
