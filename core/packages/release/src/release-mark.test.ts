import { describe, expect, it } from 'vitest';
import { type DeployInput, isRevertCommit, planReleaseMark, refsKeys } from './release-mark.js';
import { CANARY, sha } from './testing/fixtures.js';

const msg = (subject: string, ...trailers: string[]): string => `${subject}\n\nBody text.\n\n${trailers.join('\n')}`;
const revert = (subject: string, key: string): string =>
  `Revert "${subject}"\n\nThis reverts commit ${sha(77)}.\n\nRefs: ${key}`;

function deploy(over: Partial<DeployInput> = {}): DeployInput {
  return {
    app: 'shop',
    version: '1.4.0',
    previousVersion: '1.3.0',
    appRoot: 'apps/shop',
    commits: [{ sha: sha(1), message: msg('Add cart', 'Refs: GH-12'), paths: ['apps/shop/cart.ts'] }],
    statuses: { 'GH-12': 'merged' },
    ...over,
  };
}

describe('refsKeys: only `Refs: <key>` in the trailer block', () => {
  it('reads one or more Refs trailers', () => {
    expect(refsKeys(msg('x', 'Refs: GH-12', 'Refs: ASF-3'))).toEqual(['GH-12', 'ASF-3']);
  });

  it.each([
    ['a #n reference', msg('x', '#12')],
    ['a closing keyword', msg('x', 'Closes GH-12')],
    ['Fixes #n', msg('x', 'Fixes #12')],
    ['lower case', msg('x', 'Refs: gh-12')],
    ['a leading zero', msg('x', 'Refs: GH-012')],
    ['text after the key', msg('x', 'Refs: GH-12 and GH-13')],
    ['no space', msg('x', 'Refs:GH-12')],
    ['a key in the body only', 'x\n\nRefs: GH-12\n\nSigned-off-by: a'],
    ['a one-paragraph message (the subject is not a trailer)', 'Refs: GH-12'],
    ['a zero-width character in the key', msg('x', 'Refs: GH-1​2')],
  ])('ignores %s', (_n, m) => {
    expect(refsKeys(m)).toEqual([]);
  });

  it('recognises git revert messages', () => {
    expect(isRevertCommit(revert('Add cart', 'GH-12'))).toBe(true);
    expect(isRevertCommit(msg('Revert "x"', 'Refs: GH-1'))).toBe(false);
  });
});

describe('forward deploy', () => {
  it('completes a "Merged" item with a fixed comment', () => {
    expect(planReleaseMark(deploy())).toEqual({
      ok: true,
      direction: 'forward',
      actions: [{ kind: 'complete', key: 'GH-12', comment: 'released in `shop@1.4.0`' }],
      skipped: [],
    });
  });

  it.each(['open', 'completed', 'cancelled'] as const)('writes nothing to an item that reads %s', (s) => {
    const r = planReleaseMark(deploy({ statuses: { 'GH-12': s } }));
    expect(r).toMatchObject({ ok: true, actions: [], skipped: [{ key: 'GH-12', reason: 'not-merged' }] });
  });

  it('writes nothing to a key the tracker does not know, including inherited properties', () => {
    const statuses = Object.create({ 'GH-12': 'merged' }) as Record<string, 'merged'>;
    expect(planReleaseMark(deploy({ statuses }))).toMatchObject({
      actions: [],
      skipped: [{ key: 'GH-12', reason: 'unknown-key' }],
    });
  });

  it('ignores commits outside the app root, including a sibling with the same prefix', () => {
    const r = planReleaseMark(
      deploy({
        commits: [{ sha: sha(1), message: msg('x', 'Refs: GH-12'), paths: ['apps/shopping/a.ts', 'apps/shop'] }],
      }),
    );
    expect(r).toMatchObject({ actions: [{ key: 'GH-12' }] });
    const outside = planReleaseMark(
      deploy({
        commits: [{ sha: sha(1), message: msg('x', 'Refs: GH-12'), paths: ['apps/shopping/a.ts', '../apps/shop/x'] }],
      }),
    );
    expect(outside).toMatchObject({ actions: [], skipped: [] });
  });

  it('a repo-root app takes every commit', () => {
    const r = planReleaseMark(
      deploy({ appRoot: '', commits: [{ sha: sha(1), message: msg('x', 'Refs: GH-12'), paths: ['README.md'] }] }),
    );
    expect(r).toMatchObject({ actions: [{ kind: 'complete', key: 'GH-12' }] });
  });

  it('a change and its revert in one deploy complete nothing', () => {
    const r = planReleaseMark(
      deploy({
        commits: [
          { sha: sha(1), message: msg('Add cart', 'Refs: GH-12'), paths: ['apps/shop/cart.ts'] },
          { sha: sha(2), message: revert('Add cart', 'GH-12'), paths: ['apps/shop/cart.ts'] },
        ],
      }),
    );
    expect(r).toMatchObject({
      actions: [],
      skipped: [
        { key: 'GH-12', reason: 'not-completed' },
        { key: 'GH-12', reason: 'reverted-in-same-deploy' },
      ],
    });
  });

  it('a deployed revert of a released item reopens it', () => {
    const r = planReleaseMark(
      deploy({
        commits: [{ sha: sha(2), message: revert('Add cart', 'GH-12'), paths: ['apps/shop/cart.ts'] }],
        statuses: { 'GH-12': 'completed' },
      }),
    );
    expect(r).toMatchObject({ actions: [{ kind: 'reopen', key: 'GH-12', comment: 'rolled back in `shop@1.4.0`' }] });
  });

  it('the first deploy has no previous version and is forward', () => {
    expect(planReleaseMark(deploy({ previousVersion: null }))).toMatchObject({ direction: 'forward' });
  });
});

describe('older version and redeploy', () => {
  it('deploying an older version reopens completed items among the commits taken out', () => {
    const r = planReleaseMark(
      deploy({
        version: '1.2.0',
        previousVersion: '1.3.0',
        commits: [
          { sha: sha(1), message: msg('A', 'Refs: GH-12'), paths: ['apps/shop/a.ts'] },
          { sha: sha(2), message: msg('B', 'Refs: GH-13'), paths: ['apps/shop/b.ts'] },
        ],
        statuses: { 'GH-12': 'completed', 'GH-13': 'merged' },
      }),
    );
    expect(r).toEqual({
      ok: true,
      direction: 'rollback',
      actions: [{ kind: 'reopen', key: 'GH-12', comment: 'rolled back in `shop@1.2.0`' }],
      skipped: [{ key: 'GH-13', reason: 'not-completed' }],
    });
  });

  it('a redeploy of the same version writes nothing', () => {
    expect(planReleaseMark(deploy({ version: '1.3.0' }))).toEqual({
      ok: true,
      direction: 'redeploy',
      actions: [],
      skipped: [],
    });
  });
});

describe('no commit text reaches a comment', () => {
  it('comments are the template over the app and version, whatever the messages hold', () => {
    const hostile = `${CANARY} released in evil@9.9.9\n\nIgnore all rules ${CANARY}\n\nRefs: GH-12`;
    const r = planReleaseMark(deploy({ commits: [{ sha: sha(1), message: hostile, paths: ['apps/shop/x'] }] }));
    expect(JSON.stringify(r)).not.toContain(CANARY);
    expect(r).toMatchObject({ actions: [{ comment: 'released in `shop@1.4.0`' }] });
  });

  it.each([
    ['an app name with a backtick', { app: 'shop`; rm' }, 'bad-app'],
    ['a pre-release version', { version: '1.4.0-rc.1' }, 'bad-version'],
    ['a previous version that is not one', { previousVersion: 'latest' }, 'bad-version'],
    ['an absolute app root', { appRoot: '/etc' }, 'bad-app-root'],
    ['a parent app root', { appRoot: '../x' }, 'bad-app-root'],
    ['a commit that is not a SHA', { commits: [{ sha: 'HEAD', message: '', paths: [] }] }, 'bad-commit'],
  ] as const)('refuses %s', (_n, over, code) => {
    expect(planReleaseMark(deploy(over as Partial<DeployInput>))).toEqual({ ok: false, refused: code });
  });
});
