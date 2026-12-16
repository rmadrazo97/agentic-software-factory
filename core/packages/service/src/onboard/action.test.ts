// `onboard {repo, name}` (plan-v0.3 §3.4 step 1): the estimate from the mirror, a fixed-template
// brief, and every refusal creating nothing. FakeForge (real git) and a stub store.
import {
  ApiError,
  BriefBodySchema,
  briefSha256,
  type EffectiveConfig,
  type LogEntryInput,
  type Repo,
  StoreConflictError,
  type StoreQueries,
} from '@asf/api';
import { ForgeError } from '@asf/seams';
import { FakeClock, FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Caller } from '../context.js';
import { handleOnboard, type OnboardActionDeps } from './action.js';
import { HISTORY_ACK_PREFIX } from './constants.js';
import { appliedConfig, OWNER, recordingLog, workItem } from './testing/fixtures.js';
import { ALICE, BOB, commitAs } from './testing/history.js';

type Created = Parameters<StoreQueries['createOnboardItem']>[0];

const CALLER: Caller = { door: 'cli', owner: OWNER, actor: `owner:${OWNER.id}@cli` };

describe('onboard action', () => {
  let forge: FakeForge;
  let control: Repo;
  let shop: Repo;
  let created: Created[];
  let logRows: LogEntryInput[];
  let openItems: ReturnType<typeof workItem>[];
  let config: EffectiveConfig | null;
  let paused: boolean;
  let createError: Error | null;
  let deps: OnboardActionDeps;

  beforeEach(async () => {
    forge = new FakeForge({ owner: OWNER });
    control = fakeRepo('owner');
    shop = { owner: 'owner', name: 'shop' };
    await forge.addRepo(control, { '.factory/factory.yaml': 'x' });
    await forge.addRepo(shop, { 'package.json': '{}', 'src/index.ts': 'export {}\n', 'README.md': '# shop\n' });
    created = [];
    logRows = [];
    openItems = [];
    config = appliedConfig(control);
    paused = false;
    createError = null;
    deps = {
      config: { owner: OWNER, controlRepo: control },
      store: {
        listWorkItems: async (f) => openItems.filter((i) => f.app === undefined || i.app === f.app),
        appendLog: async (e) => {
          logRows.push(e);
          return logRows.length;
        },
        createOnboardItem: async (i) => {
          if (createError) throw createError;
          created.push(i);
          return {
            item: workItem({ key: 'ASF-9', state: 'triaged', app: i.app }),
            brief: {
              id: 'b',
              workItemId: 'i',
              version: 1,
              status: 'draft',
              body: i.brief,
              sha256: i.sha256,
              acceptedBy: null,
              acceptedAt: null,
              expiresAt: i.expiresAt,
            },
          };
        },
      },
      forge,
      factory: { current: () => config },
      control: { paused: async () => paused },
      clock: new FakeClock('2026-12-01T09:00:00Z'),
      log: recordingLog(),
    };
  });
  afterEach(() => forge.cleanup());

  const onboard = (name = 'shop', repo = 'https://github.com/owner/shop') =>
    handleOnboard(deps, { repo, name }, CALLER);

  async function refusedWith(p: Promise<unknown>, code: string, rule: string | undefined): Promise<void> {
    const err = await p.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe(code);
    expect((err as ApiError).rule).toBe(rule);
    expect(created).toEqual([]);
  }

  it('stores the estimate as a fixed-template brief and waits in triaged', async () => {
    await expect(onboard()).resolves.toEqual({ key: 'ASF-9', state: 'triaged' });
    expect(created).toHaveLength(1);
    const c = created[0] as Created;
    expect(c.app).toBe('shop');
    expect(c.repo).toEqual({ owner: 'owner', name: 'shop' });
    expect(c.requesterId).toBe(OWNER.id);
    expect(c.brief.route).toBe('onboard');
    expect(BriefBodySchema.parse(c.brief)).toEqual(c.brief);
    expect(c.sha256).toBe(briefSha256(c.brief));
    expect(c.brief.questions).toEqual([]);
    // Counts from the mirror: three files, one commit. Limits: min(runner, ceilings).
    expect(c.brief.intent).toContain('3 files and 1 commits');
    expect(c.brief.intent).toContain('at most 40 turns and 45 minutes');
    expect(c.brief.acceptance.join('\n')).toContain('A secret finding opens no pull request');
    expect(c.expiresAt.toISOString()).toBe('2026-12-15T09:00:00.000Z');
    expect(logRows).toEqual([]);
  });

  it('carries the colour and related apps on the brief, so the accepted hash covers them', async () => {
    await handleOnboard(
      deps,
      { repo: 'https://github.com/owner/shop', name: 'shop', display: { color: 'rose' }, related: ['core'] },
      CALLER,
    );
    const c = created[0] as Created;
    expect(c.brief.onboardApp).toEqual({ display: { color: 'rose' }, related: ['core'] });
    expect(c.brief.intent).toContain('also sets colour rose and related apps core');
    expect(c.sha256).toBe(briefSha256(c.brief));
    // Neither given: no `onboardApp` on the brief (X-1).
    await onboard();
    expect(Object.hasOwn(created[1]?.brief ?? {}, 'onboardApp')).toBe(false);
  });

  it('refuses a related app the factory does not list, or the new app itself, creating nothing', async () => {
    for (const related of [['ghost'], ['shop']]) {
      await refusedWith(
        handleOnboard(deps, { repo: 'https://github.com/owner/shop', name: 'shop', related }, CALLER),
        'invalid-input',
        'app-related',
      );
    }
  });

  it('builds the same brief for the same repo state (a fixed template)', async () => {
    await onboard();
    await onboard();
    expect(created[0]?.sha256).toBe(created[1]?.sha256);
  });

  it('refuses a caller other than the owner', async () => {
    const other: Caller = { door: 'cli', owner: { login: 'x', id: 7 }, actor: 'owner:7@cli' };
    await refusedWith(
      handleOnboard(deps, { repo: 'https://github.com/owner/shop', name: 'shop' }, other),
      'refused',
      'not-owner',
    );
    expect(logRows.map((r) => r.event)).toEqual(['request.refused']);
  });

  it('refuses while paused and without an applied config', async () => {
    paused = true;
    await refusedWith(onboard(), 'refused', 'paused');
    paused = false;
    config = null;
    await refusedWith(onboard(), 'refused', 'config-invalid');
  });

  it('refuses a name factory.yaml or the Policy already lists (app-exists)', async () => {
    await refusedWith(onboard('core'), 'conflict', 'app-exists');
    (config as EffectiveConfig).policy.apps.shop = { triggers: [] };
    await refusedWith(onboard('shop'), 'conflict', 'app-exists');
  });

  it('refuses a repo that is already an app, or the control repo', async () => {
    config = appliedConfig(control, { web: shop });
    await refusedWith(onboard('shop2'), 'conflict', 'app-exists');
    await refusedWith(onboard('ctl', `https://github.com/${control.owner}/${control.name}`), 'conflict', 'app-exists');
  });

  it('refuses a name an open item already uses, and a race the store catches', async () => {
    openItems = [workItem({ state: 'triaged' })];
    await refusedWith(onboard(), 'conflict', 'app-exists');
    openItems = [];
    createError = new StoreConflictError('unique', 'taken');
    await expect(onboard()).rejects.toMatchObject({ code: 'conflict', rule: 'app-exists' });
  });

  it('m6: refuses a repo an open onboarding holds under another name; a request item does not count', async () => {
    const held = { owner: 'owner', name: 'shop' };
    openItems = [workItem({ app: 'shop-old', state: 'triaged', route: 'onboard', onboardRepo: held })];
    await refusedWith(onboard('shop'), 'conflict', 'app-exists');
    // GitHub names compare case-insensitively.
    await refusedWith(onboard('shop', 'https://github.com/Owner/Shop'), 'conflict', 'app-exists');
    // A request item names no repo; an onboarding item without one fails closed.
    openItems = [workItem({ app: 'shop-old', state: 'triaged', route: 'brief', onboardRepo: null })];
    await expect(onboard('shop')).resolves.toMatchObject({ state: 'triaged' });
    created = [];
    openItems = [workItem({ app: 'shop-old', state: 'triaged', route: 'onboard', onboardRepo: null })];
    await refusedWith(onboard('shop'), 'conflict', 'app-exists');
  });

  it('refuses a repo the App is not installed on, or not the owner’s (repo-not-installed)', async () => {
    await refusedWith(onboard('other', 'https://github.com/owner/nowhere'), 'refused', 'repo-not-installed');
    forge.setInstallation(shop, { ownerId: 4242 });
    await refusedWith(onboard(), 'refused', 'repo-not-installed');
    expect(logRows.map((r) => r.event)).toEqual(['request.refused', 'request.refused']);
  });

  it('R8 §1: on a client organisation (deploy.organisation) its repos are the account; others are not', async () => {
    const acme: Repo = { owner: 'acme', name: 'shop' };
    await forge.addRepo(acme, { 'package.json': '{}', 'README.md': '# shop\n' });
    forge.setInstallation(acme, { ownerId: 7700 });
    // Without the organisation, the org's installation is not the owner's: refused.
    await refusedWith(onboard('shop', 'https://github.com/acme/shop'), 'refused', 'repo-not-installed');
    deps.config = { ...deps.config, deploy: { organisation: 'acme' } as OnboardActionDeps['config']['deploy'] };
    await expect(onboard('shop', 'https://github.com/acme/shop')).resolves.toMatchObject({ state: 'triaged' });
    // The owner's own repo is not the organisation's account.
    created = [];
    await refusedWith(onboard('shop2'), 'refused', 'repo-not-installed');
  });

  it('answers unavailable when the forge cannot be read, creating nothing', async () => {
    deps.forge = {
      installation: async () => {
        throw new ForgeError('unavailable', 'down');
      },
      defaultBranch: forge.defaultBranch.bind(forge),
      mirror: forge.mirror.bind(forge),
    };
    await refusedWith(onboard(), 'unavailable', undefined);
  });

  it('v0.8: a clean history is stated in the estimate, with its fixed acceptance line', async () => {
    await onboard();
    const c = created[0] as Created;
    expect(c.brief.intent).toContain('of history for secrets and found none');
    expect(c.brief.acceptance.at(-1)).toBe(`${HISTORY_ACK_PREFIX} no findings in 1 commits.`);
  });

  it('v0.8: a secret in history is listed by rule, path and commit; accepting acknowledges its fingerprint', async () => {
    const key = ['AKIA', 'Z7Q2EXAMPLE0FAKE'].join('');
    const leak = await commitAs(forge, shop, [{ author: ALICE, files: { 'src/keys.js': `k = "${key}"\n` } }]);
    await commitAs(forge, shop, [{ author: BOB, deletes: ['src/keys.js'] }]);
    await onboard();
    const c = created[0] as Created;
    expect(c.brief.intent).toContain(`cloud-access-key in src/keys.js at ${leak.slice(0, 12)}`);
    expect(c.brief.intent).toContain('No pull request opens until they are acknowledged');
    const line = c.brief.acceptance.find((l) => l.startsWith(HISTORY_ACK_PREFIX));
    expect(line).toMatch(/1 likely secret\(s\) in 1 commit\(s\); fingerprint [0-9a-f]{64}\./);
    expect(JSON.stringify(c.brief)).not.toContain(key);
    expect(BriefBodySchema.parse(c.brief)).toEqual(c.brief);
    const warned = (deps.log as ReturnType<typeof recordingLog>).lines.find(
      (l) => l.event === 'onboard.history_findings',
    );
    expect(warned?.fields).toEqual({ findings: 1, commits: 1, truncated: false });
  });

  it('issue 24: a history secret in a declared fixture path needs no acknowledgement; the estimate counts it', async () => {
    const key = ['AKIA', 'Z7Q2EXAMPLE0FAKE'].join('');
    await commitAs(forge, shop, [{ author: ALICE, files: { 'test/keys.test.js': `k = "${key}"\n` } }]);
    const c0 = config as EffectiveConfig;
    config = {
      ...c0,
      policy: {
        ...c0.policy,
        onboarding: { secretScan: { 'https://github.com/owner/shop': { fixtures: ['test/**'], reason: 'fake keys' } } },
      },
    };
    await onboard();
    const c = created[0] as Created;
    expect(c.brief.intent).toContain('found none outside the declared fixtures');
    expect(c.brief.intent).toContain(
      'it counted 1 cloud-access-key (cloud-access-key test/keys.test.js 1); those need no acknowledgement',
    );
    expect(c.brief.acceptance.at(-1)).toBe(`${HISTORY_ACK_PREFIX} no findings in 2 commits.`);
    expect(JSON.stringify(c.brief)).not.toContain(key);
    expect(BriefBodySchema.parse(c.brief)).toEqual(c.brief);
  });
});
