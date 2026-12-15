// plan-ofs WP7a (§7.4, §7.6): the stop and resume edit of `factory.yaml`. It changes only
// `x-asf.operations.{paused, pauseReason, pausedApps}`, keeps comments and order, and says when the
// file already holds what it would write. The pull request path itself runs in e2e `ofs-pause`.
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  editOperations,
  OperationsEditRefused,
  onlyOperationsChanged,
  onlyOperationsLinesChanged,
  operationsBranchPattern,
  stopReasonText,
} from './stop-pr.js';

const TREE = [
  'schemaVersion: "0.1"',
  'name: owner',
  '# the owner keeps this comment',
  'x-asf:',
  '  profile: 1',
  '  operations:',
  '    dailyRunCap: 5 # per day',
  '  apps:',
  '    shop: {repo: octo/shop}',
  '',
].join('\n');

const ops = (t: string | null) =>
  (parse(t ?? '') as { 'x-asf': { operations: Record<string, unknown> } })['x-asf'].operations;

describe('editOperations (§7.4)', () => {
  it('a factory stop sets paused and the reason; keeps comments, order and every other key', () => {
    const out = editOperations(TREE, { kind: 'stop', scope: { kind: 'factory' }, reason: stopReasonText('owner') });
    expect(ops(out)).toEqual({
      dailyRunCap: 5,
      paused: true,
      pauseReason: 'Emergency stop (owner), written by the factory service',
    });
    expect(out).toContain('# the owner keeps this comment');
    expect(out).toContain('# per day');
    expect(out?.indexOf('operations:')).toBeLessThan(out?.indexOf('apps:') ?? 0);
    expect(onlyOperationsChanged(TREE, out as string)).toBe(true);
    // Already paused: nothing to write.
    expect(editOperations(out as string, { kind: 'stop', scope: { kind: 'factory' }, reason: 'x' })).toBe(out);
  });

  it('an app stop appends the app once; an app resume removes it', () => {
    const a = editOperations(TREE, { kind: 'stop', scope: { kind: 'app', app: 'shop' }, reason: 'x' }) as string;
    expect(ops(a).pausedApps).toEqual(['shop']);
    const b = editOperations(a, { kind: 'stop', scope: { kind: 'app', app: 'blog' }, reason: 'x' }) as string;
    expect(ops(b).pausedApps).toEqual(['shop', 'blog']);
    expect(editOperations(b, { kind: 'stop', scope: { kind: 'app', app: 'shop' }, reason: 'x' })).toBe(b);
    const c = editOperations(b, { kind: 'resume', scope: { kind: 'app', app: 'shop' } }) as string;
    expect(ops(c).pausedApps).toEqual(['blog']);
    expect(editOperations(c, { kind: 'resume', scope: { kind: 'app', app: 'shop' } })).toBe(c);
    expect(onlyOperationsChanged(TREE, c)).toBe(true);
  });

  it('a factory resume clears paused and every app (resume with no app); nothing held: unchanged', () => {
    let t = editOperations(TREE, { kind: 'stop', scope: { kind: 'factory' }, reason: 'r' }) as string;
    t = editOperations(t, { kind: 'stop', scope: { kind: 'app', app: 'shop' }, reason: 'r' }) as string;
    const out = editOperations(t, { kind: 'resume', scope: { kind: 'factory' } }) as string;
    expect(ops(out)).toEqual({ dailyRunCap: 5, paused: false, pauseReason: '', pausedApps: [] });
    expect(editOperations(TREE, { kind: 'resume', scope: { kind: 'factory' } })).toBe(TREE);
  });

  it('an operations block that is absent is created; a legacy or malformed file is refused (null)', () => {
    const bare = 'schemaVersion: "0.1"\nname: owner\nx-asf:\n  profile: 1\n';
    expect(ops(editOperations(bare, { kind: 'stop', scope: { kind: 'factory' }, reason: 'r' }))).toMatchObject({
      paused: true,
    });
    expect(
      editOperations('apiVersion: asf.dev/v1alpha1\nkind: Factory\n', { kind: 'resume', scope: { kind: 'factory' } }),
    ).toBeNull();
    expect(
      editOperations('schemaVersion: "0.1"\nname: owner\n', { kind: 'resume', scope: { kind: 'factory' } }),
    ).toBeNull();
    expect(
      editOperations('schemaVersion: "0.1"\nx-asf:\n  operations: [1]\n', {
        kind: 'resume',
        scope: { kind: 'factory' },
      }),
    ).toBeNull();
  });

  it('onlyOperationsChanged refuses any change outside the three keys', () => {
    expect(onlyOperationsChanged(TREE, TREE.replace('dailyRunCap: 5', 'dailyRunCap: 6'))).toBe(false);
    expect(onlyOperationsChanged(TREE, TREE.replace('octo/shop', 'octo/other'))).toBe(false);
    expect(onlyOperationsChanged(TREE, 'not: [valid')).toBe(false);
  });

  it('review of #208: every line outside the operations block is kept byte for byte', () => {
    const styled = [
      'schemaVersion: "0.1"',
      'name: owner',
      'description: >-',
      `  ${'a long folded line that a printer would wrap at eighty columns '.repeat(3).trim()}`,
      'x-asf:',
      '  profile: 1   # spaced comment',
      '  operations:',
      '    dailyRunCap: 5 # per day',
      '  apps:',
      "    shop: { repo: 'octo/shop' }",
      '    blog: {repo: "octo/blog"}',
      'labels: [ a,  b ]',
      '',
    ].join('\n');
    const out = editOperations(styled, { kind: 'stop', scope: { kind: 'factory' }, reason: 'r' }) as string;
    const a = styled.split('\n');
    const b = out.split('\n');
    const opsAt = a.indexOf('  operations:');
    expect(b.slice(0, opsAt + 1)).toEqual(a.slice(0, opsAt + 1));
    expect(b.slice(-5)).toEqual(a.slice(-5));
    expect(b.slice(opsAt, opsAt + 4)).toEqual([
      '  operations:',
      '    dailyRunCap: 5 # per day',
      '    paused: true',
      '    pauseReason: r',
    ]);
    expect(onlyOperationsLinesChanged(styled, out)).toBe(true);
    expect(onlyOperationsLinesChanged(styled, out.replace("{ repo: 'octo/shop' }", '{repo: octo/shop}'))).toBe(false);
  });

  it('review of #208: CRLF files keep CRLF; a new block is inserted with no other line touched', () => {
    const crlf = TREE.replace(/\n/g, '\r\n');
    const out = editOperations(crlf, { kind: 'stop', scope: { kind: 'app', app: 'shop' }, reason: 'r' }) as string;
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
    expect(ops(out).pausedApps).toEqual(['shop']);
    expect(out.startsWith(crlf.slice(0, crlf.indexOf('  operations:')))).toBe(true);
    expect(out.endsWith(crlf.slice(crlf.indexOf('  apps:')))).toBe(true);
    const bare = 'schemaVersion: "0.1"\nname: owner\nx-asf:\n  profile:   1\nother: {a:  1}\n';
    const made = editOperations(bare, { kind: 'stop', scope: { kind: 'factory' }, reason: 'r' }) as string;
    expect(made).toBe(
      'schemaVersion: "0.1"\nname: owner\nx-asf:\n  profile:   1\n  operations:\n    paused: true\n    pauseReason: r\nother: {a:  1}\n',
    );
  });

  it('review of #208: an operations block sharing a line with other content is refused', () => {
    const inline = 'schemaVersion: "0.1"\nx-asf: {profile: 1, operations: {dailyRunCap: 5}}\n';
    expect(() => editOperations(inline, { kind: 'stop', scope: { kind: 'factory' }, reason: 'r' })).toThrow(
      OperationsEditRefused,
    );
  });

  it('review of #208: the branch pattern is exact per scope', () => {
    const shop = operationsBranchPattern('resume', { kind: 'app', app: 'shop' });
    expect(shop.test('factory/operations-resume-app-shop-0123456789ab')).toBe(true);
    expect(shop.test('factory/operations-resume-app-shop-0123456789ab-r2')).toBe(true);
    expect(shop.test('factory/operations-resume-app-shop-x-0123456789ab')).toBe(false);
    expect(shop.test('factory/operations-stop-app-shop-0123456789ab')).toBe(false);
    expect(
      operationsBranchPattern('resume', { kind: 'factory' }).test('factory/operations-resume-factory-0123456789ab'),
    ).toBe(true);
  });

  it('the reason text is fixed text around the code, within the schema', () => {
    expect(stopReasonText('kill-all')).toBe('Emergency stop (kill-all), written by the factory service');
    expect(stopReasonText(`a\u0007${'x'.repeat(400)}`).length).toBeLessThanOrEqual(300);
    expect([...stopReasonText('a\nb')].every((ch) => ch.charCodeAt(0) > 0x1f)).toBe(true);
  });
});
