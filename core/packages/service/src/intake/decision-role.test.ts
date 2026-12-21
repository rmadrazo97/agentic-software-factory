// Sign-in plan item 7, review of #277: what `decisionRole` judges before any role is read.
// - An onboarding item and an item with no requester stay the configured owner's (`role-owner-only`):
//   a collaborator is refused and the forge is never asked. The owner is judged as before.
// - An onboarding item's repository is read from `onboardRepo` only for the `onboard` route and only
//   when it parses as a repository.
import type { Repo } from '@asf/api';
import { describe, expect, it, vi } from 'vitest';
import { type DecisionRoleItem, decisionRepo, decisionRole } from './decision-role.js';

const OWNER_ID = 1001;
const OTHER_ID = 2002;
const APP_REPO: Repo = { owner: 'acme', name: 'my-app' };
const NEW_REPO: Repo = { owner: 'acme', name: 'new-app' };

function fakeCtx(roleName: string | null = 'write') {
  const permission = vi.fn(async () => ({ permission: 'write', roleName }));
  const ctx = {
    config: { owner: { login: 'owner', id: OWNER_ID } },
    factory: { current: () => ({ apps: { 'my-app': { repo: APP_REPO } }, policy: { access: { fromGitHub: true } } }) },
    forge: { permission },
    log: { warn: () => {}, info: () => {} },
  };
  return { ctx: ctx as unknown as Parameters<typeof decisionRole>[0], permission };
}

const appItem = (over: Partial<DecisionRoleItem> = {}): DecisionRoleItem => ({
  app: 'my-app',
  route: 'direct',
  requesterId: OWNER_ID,
  ...over,
});

const onboardItem = (over: Partial<DecisionRoleItem> = {}): DecisionRoleItem => ({
  app: 'new-app',
  route: 'onboard',
  requesterId: OWNER_ID,
  onboardRepo: NEW_REPO,
  ...over,
});

describe('decisionRole: owner-only items while the role table decides', () => {
  it('a collaborator with write decides an app item with a requester', async () => {
    const { ctx, permission } = fakeCtx('write');
    expect(await decisionRole(ctx, 'accept', OTHER_ID, appItem())).toMatchObject({ ok: true, role: 'write' });
    expect(permission).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['an onboarding item', onboardItem()],
    ['an item with no requester', appItem({ requesterId: null })],
  ])('%s: a collaborator, even admin, is refused role-owner-only; the forge is never asked', async (_n, item) => {
    const { ctx, permission } = fakeCtx('admin');
    for (const action of ['accept', 'adjust', 'cancel', 'answer'] as const) {
      const r = await decisionRole(ctx, action, OTHER_ID, item);
      expect(r).toMatchObject({ ok: false, refusal: { check: 'not-owner', rule: 'role-owner-only' } });
    }
    expect(permission).not.toHaveBeenCalled();
  });

  it.each([
    ['an onboarding item', onboardItem()],
    ['an item with no requester', appItem({ requesterId: null })],
  ])('%s: the owner is judged by their role as before', async (_n, item) => {
    const { ctx, permission } = fakeCtx('admin');
    expect(await decisionRole(ctx, 'accept', OWNER_ID, item)).toMatchObject({ ok: true, role: 'admin' });
    expect(permission).toHaveBeenCalledTimes(1);
  });
});

describe('decisionRepo', () => {
  const { ctx } = fakeCtx();
  it("a listed app's configured repo", () => {
    expect(decisionRepo(ctx, appItem({ onboardRepo: NEW_REPO }))).toEqual(APP_REPO);
  });
  it("an onboarding item's onboardRepo", () => {
    expect(decisionRepo(ctx, onboardItem())).toEqual(NEW_REPO);
  });
  it('an unlisted app off the onboard route, or a malformed onboardRepo: no repo', () => {
    expect(decisionRepo(ctx, onboardItem({ route: 'direct' }))).toBeNull();
    expect(decisionRepo(ctx, onboardItem({ onboardRepo: { owner: '', name: '../x' } }))).toBeNull();
  });
});
