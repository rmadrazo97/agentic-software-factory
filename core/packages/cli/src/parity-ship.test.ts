// Parity (CLI, MCP and the console run the same factory): the two pieces of the ship path the
// console had and the CLI did not. `factory request --design <file>` sends the person's own HTML
// mock as `request.input.design` (the console's "Attach a design", the MCP `request` tool's
// `design`), and `factory status <key>` prints the deploy line of a merged item (the console's
// deploy line, from `status {key}.deploy`).
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEPLOY_CHECK_STATES, DESIGN_LIMITS } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderDeploy, renderItemHeader } from './render.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';
import { itemStatus } from './testing/fixtures.js';

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

const SHA = 'a'.repeat(40);
const PAGE = '<main><h1>Sign up</h1><p>One field and a button.</p></main>\n';

describe('factory request --design', () => {
  it('sends the file as the request design, read from the folder the command runs in', async () => {
    await writeFile(join(t.deps.cwd, 'mock.html'), PAGE);
    t.server.on('request', () => ({ key: 'ASF-1', state: 'created' }));
    expect(await t.run('request', '--app', 'my-app', '--design', 'mock.html', 'A sign-up page')).toBe(0);
    expect(t.server.callsOf('request')[0]?.body).toEqual({
      app: 'my-app',
      text: 'A sign-up page',
      design: { kind: 'html', body: PAGE },
    });
    expect(t.stdout()).toContain('ASF-1 created for my-app with your design');
  });

  it('without --design sends no design field, as before', async () => {
    t.server.on('request', () => ({ key: 'ASF-1', state: 'created' }));
    expect(await t.run('request', '--app', 'my-app', 'hello')).toBe(0);
    expect(t.server.callsOf('request')[0]?.body).toEqual({ app: 'my-app', text: 'hello' });
    expect(t.stdout()).not.toContain('with your design');
  });

  it.each([
    ['a missing file', async () => 'nope.html', 'is not a file'],
    [
      'a folder',
      async () => {
        await mkdir(join(t.deps.cwd, 'dir'));
        return 'dir';
      },
      'is not a file',
    ],
    [
      'an empty file',
      async () => {
        await writeFile(join(t.deps.cwd, 'empty.html'), '  \n');
        return 'empty.html';
      },
      'is empty',
    ],
    [
      'a file over the cap',
      async () => {
        await writeFile(join(t.deps.cwd, 'big.html'), `<p>${'x'.repeat(DESIGN_LIMITS.htmlBytes)}</p>`);
        return 'big.html';
      },
      'is over 32 KB',
    ],
    [
      'a file that is not UTF-8',
      async () => {
        await writeFile(join(t.deps.cwd, 'bin.html'), Buffer.from([0x3c, 0x70, 0x3e, 0xff, 0xfe]));
        return 'bin.html';
      },
      'is not UTF-8 text',
    ],
  ])('refuses %s before anything is sent', async (_what, make, says) => {
    const file = await make();
    t.server.on('request', () => ({ key: 'ASF-1', state: 'created' }));
    expect(await t.run('request', '--app', 'my-app', '--design', file, 'hello')).toBe(2);
    expect(t.server.callsOf('request')).toHaveLength(0);
    expect(t.stderr()).toContain(`--design: ${file} ${says}`);
  });
});

describe('factory status <key>: the deploy line', () => {
  const merged = (deploy?: { state: (typeof DEPLOY_CHECK_STATES)[number]; sha: string }) => ({
    ...itemStatus({ state: 'merged' }),
    ...(deploy ? { deploy } : {}),
  });

  it('prints the deploy state of a merged item with the short merge commit', async () => {
    t.server.on('status', () => merged({ state: 'passed', sha: SHA }));
    expect(await t.run('status', 'ASF-1')).toBe(0);
    expect(t.stdout()).toContain("deploy: passed on aaaaaaa (the repo's `deploy` check");
  });

  it('prints no line when the factory sends no deploy state', async () => {
    t.server.on('status', () => merged());
    expect(await t.run('status', 'ASF-1')).toBe(0);
    expect(t.stdout()).not.toContain('deploy:');
  });

  it('has a line for each of the six states, and unknown is never a pass', () => {
    const lines = DEPLOY_CHECK_STATES.map((state) => renderDeploy({ state, sha: SHA }));
    expect(lines.every((l) => l?.startsWith('deploy: '))).toBe(true);
    expect(new Set(lines).size).toBe(DEPLOY_CHECK_STATES.length);
    expect(renderDeploy({ state: 'unknown', sha: SHA })).not.toContain('passed on');
    expect(renderDeploy({ state: 'none', sha: SHA })).toContain('nothing deploys on merge');
    expect(renderItemHeader(merged({ state: 'failed', sha: SHA }), new Date())).toContain(
      'deploy: failed or cancelled on aaaaaaa',
    );
  });
});
