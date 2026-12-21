// Ship v1 (F2): the deploy state of a merged item, from the merge commit's checks.
import { describe, expect, it } from 'vitest';
import { ACTIONS } from './actions.js';
import { DEPLOY_CHECK_STATES, DeployCheckSchema, deployCheckOf, deployCheckState } from './deploy-check.js';

const SHA = 'a'.repeat(40);

describe('deployCheckState', () => {
  it('maps the check named deploy', () => {
    expect(deployCheckState([{ name: 'deploy', status: 'success' }])).toBe('passed');
    expect(deployCheckState([{ name: 'deploy', status: 'failure' }])).toBe('failed');
    expect(deployCheckState([{ name: 'deploy', status: 'pending' }])).toBe('pending');
    expect(deployCheckState([{ name: 'deploy', status: 'neutral' }])).toBe('skipped');
  });

  it('is none with no check named exactly deploy', () => {
    expect(deployCheckState([])).toBe('none');
    expect(
      deployCheckState([
        { name: 'Deploy', status: 'success' },
        { name: 'deploy / deploy', status: 'success' },
        { name: 'ci', status: 'success' },
      ]),
    ).toBe('none');
  });

  it('is unknown, never passed, when the forge read failed', () => {
    expect(deployCheckState(null)).toBe('unknown');
  });

  it('lets the worst row win when more than one is named deploy', () => {
    expect(
      deployCheckState([
        { name: 'deploy', status: 'success' },
        { name: 'deploy', status: 'failure' },
      ]),
    ).toBe('failed');
    expect(
      deployCheckState([
        { name: 'deploy', status: 'neutral' },
        { name: 'deploy', status: 'pending' },
      ]),
    ).toBe('pending');
  });

  it('ignores other checks', () => {
    expect(
      deployCheckState([
        { name: 'ci', status: 'failure' },
        { name: 'deploy', status: 'success' },
      ]),
    ).toBe('passed');
  });
});

describe('deployCheckOf', () => {
  it('carries the merge SHA', () => {
    expect(deployCheckOf(SHA, [{ name: 'deploy', status: 'success' }])).toEqual({ state: 'passed', sha: SHA });
    expect(deployCheckOf(SHA, null)).toEqual({ state: 'unknown', sha: SHA });
  });

  it('is absent without a merge SHA', () => {
    expect(deployCheckOf(null, [{ name: 'deploy', status: 'success' }])).toBeUndefined();
    expect(deployCheckOf(undefined, [])).toBeUndefined();
    expect(deployCheckOf('not-a-sha', [])).toBeUndefined();
  });
});

describe('DeployCheckSchema', () => {
  it('accepts every state and refuses extra keys', () => {
    for (const state of DEPLOY_CHECK_STATES)
      expect(DeployCheckSchema.safeParse({ state, sha: SHA }).success).toBe(true);
    expect(DeployCheckSchema.safeParse({ state: 'live', sha: SHA }).success).toBe(false);
    expect(DeployCheckSchema.safeParse({ state: 'passed', sha: SHA, url: 'x' }).success).toBe(false);
  });
});

describe('status output', () => {
  const item = ACTIONS.status.output.options[1];

  it('takes an optional deploy on a single item', () => {
    const shape = item.shape;
    expect('deploy' in shape).toBe(true);
    expect(shape.deploy.safeParse(undefined).success).toBe(true);
    expect(shape.deploy.safeParse({ state: 'passed', sha: SHA }).success).toBe(true);
  });

  it('has no deploy on the status list', () => {
    expect('deploy' in ACTIONS.status.output.options[0].shape).toBe(false);
  });
});
