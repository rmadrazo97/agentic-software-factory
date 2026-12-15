// plan-ofs WP7d (§7.7): the drift checks' pure parts and their forge reads, over FakeForge.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EffectiveConfig, HostConfig, Repo } from '@asf/api';
import { FAKE_DEFAULT_RULES, FakeForge } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  APP_INSTALLATION_RULE,
  appDriftNotices,
  COMMITTED_RULES,
  controlRulesetsProblems,
  expectedFromRulesets,
  logAppDrift,
  onlyRulesetsProblems,
  RULESETS_RULE,
  RULESETS_UNREADABLE_RULE,
  rulesetsBackoffMs,
  SLOTS_RULE,
  slotsProblem,
  startupDriftNotices,
  weakerThanCommitted,
} from './drift.js';

const RULESETS_DIR = fileURLToPath(new URL('../../../github/rulesets/', import.meta.url));
const OWNER = { login: 'octo-owner', id: 4242 };
const CONTROL: Repo = { owner: OWNER.login, name: 'factory-control' };
const APP: Repo = { owner: OWNER.login, name: 'shop' };

describe('rulesets: what core/github/rulesets/*.json commits', () => {
  it('COMMITTED_RULES is derived from the committed JSON (a ruleset change this check cannot follow fails here)', () => {
    const files = readdirSync(RULESETS_DIR)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => JSON.parse(readFileSync(join(RULESETS_DIR, f), 'utf8')) as unknown);
    expect(files).toHaveLength(3);
    expect(expectedFromRulesets(files)).toEqual(COMMITTED_RULES);
  });

  it('an unreadable or inactive ruleset throws rather than expecting less', () => {
    expect(() => expectedFromRulesets([])).toThrow(/unreadable/);
    const one = JSON.parse(readFileSync(join(RULESETS_DIR, '1-default-branch.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    const two = JSON.parse(readFileSync(join(RULESETS_DIR, '2-other-branches.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(() => expectedFromRulesets([{ ...one, enforcement: 'evaluate' }, two])).toThrow(/unreadable/);
  });

  it('weakerThanCommitted: each weaker field is named; stronger passes; reviews: optional relaxes only the two review rules', () => {
    const e = COMMITTED_RULES.defaultBranch;
    expect(weakerThanCommitted({ ...FAKE_DEFAULT_RULES }, e)).toEqual([]);
    expect(weakerThanCommitted({ ...FAKE_DEFAULT_RULES, approvals: 3, requiredChecks: ['ci'] }, e)).toEqual([]);
    const all = weakerThanCommitted(
      {
        requiresPR: false,
        approvals: 0,
        codeOwnerReview: false,
        appCanBypass: null,
        requiredChecks: null,
        blocksForcePush: null,
        blocksDeletion: false,
      },
      e,
    );
    expect(all).toEqual([
      'a pull request is not required',
      'fewer than 1 approval(s) required',
      'code-owner review is not required',
      'force pushes are not blocked',
      'deletion is not blocked',
      'the App may bypass the rules',
    ]);
    expect(weakerThanCommitted({ ...FAKE_DEFAULT_RULES, approvals: 0, codeOwnerReview: false }, e, 'optional')).toEqual(
      [],
    );
    expect(weakerThanCommitted({ ...FAKE_DEFAULT_RULES, blocksDeletion: undefined }, e, 'optional')).toEqual([
      'deletion is not blocked',
    ]);
  });
});

describe('controlRulesetsProblems (the control repo, at apply)', () => {
  let forge: FakeForge;
  beforeEach(async () => {
    forge = new FakeForge({ owner: OWNER });
    await forge.addRepo(CONTROL, { 'README.md': 'x\n' });
  });
  afterEach(async () => {
    await forge.cleanup();
  });

  it('the committed protection passes; a weaker field or a creatable branch refuses rulesets-weaker', async () => {
    expect(await controlRulesetsProblems(forge, CONTROL)).toEqual([]);
    forge.setBranchRules(CONTROL, 'main', { ...FAKE_DEFAULT_RULES, codeOwnerReview: false });
    const weak = await controlRulesetsProblems(forge, CONTROL);
    expect(weak.map((p) => [p.rule, p.file])).toEqual([[RULESETS_RULE, 'github:rulesets']]);
    expect(weak[0]?.message).toMatch(/code-owner review is not required/);
    forge.setBranchRules(CONTROL, 'main', { ...FAKE_DEFAULT_RULES });
    forge.setRefCreate(CONTROL, 'created');
    const probe = await controlRulesetsProblems(forge, CONTROL);
    expect(probe.map((p) => p.message)).toEqual([
      "the control repo's live protection is weaker than committed: a branch outside factory/** can be created",
    ]);
  });

  it('fails closed as rulesets-unreadable: a forge without the reads, a read that throws; no probe after a failed or weaker read', async () => {
    expect((await controlRulesetsProblems({}, CONTROL)).map((p) => p.rule)).toEqual([RULESETS_UNREADABLE_RULE]);
    const probes: string[] = [];
    const throwing = {
      defaultBranch: () => Promise.reject(new Error('down')),
      branchRules: () => Promise.reject(new Error('down')),
      probeRefCreate: async (_r: Repo, ref: string) => {
        probes.push(ref);
        return 'refused' as const;
      },
    };
    const r = await controlRulesetsProblems(throwing, CONTROL);
    expect(r.map((p) => [p.rule, p.message])).toEqual([
      [
        RULESETS_UNREADABLE_RULE,
        "the control repo's live protection could not be checked: the default branch rules could not be read",
      ],
    ]);
    forge.setBranchRules(CONTROL, 'main', { ...FAKE_DEFAULT_RULES, codeOwnerReview: false });
    const weak = await controlRulesetsProblems(
      {
        ...forge,
        defaultBranch: forge.defaultBranch.bind(forge),
        branchRules: forge.branchRules.bind(forge),
        probeRefCreate: throwing.probeRefCreate,
      },
      CONTROL,
    );
    expect(weak.map((p) => p.rule)).toEqual([RULESETS_RULE]);
    expect(probes).toEqual([]);
    const probeDown = {
      defaultBranch: forge.defaultBranch.bind(forge),
      branchRules: async () => ({ ...FAKE_DEFAULT_RULES }),
      probeRefCreate: () => Promise.reject(new Error('down')),
    };
    expect((await controlRulesetsProblems(probeDown, CONTROL)).map((p) => p.rule)).toEqual([RULESETS_UNREADABLE_RULE]);
  });

  it('backoff between rules checks of a held commit: 1, 2, 5, then 15 minutes', () => {
    expect([0, 1, 2, 3, 4, 50].map(rulesetsBackoffMs)).toEqual([60_000, 120_000, 300_000, 900_000, 900_000, 900_000]);
  });

  it('onlyRulesetsProblems: true only for a refusal made of rulesets-weaker problems', async () => {
    forge.setRefCreate(CONTROL, 'created');
    const drift = await controlRulesetsProblems(forge, CONTROL);
    expect(onlyRulesetsProblems(drift)).toBe(true);
    expect(onlyRulesetsProblems([])).toBe(false);
    expect(onlyRulesetsProblems(await controlRulesetsProblems({}, CONTROL))).toBe(true);
    expect(
      onlyRulesetsProblems([...drift, { ...(drift[0] as (typeof drift)[number]), rule: 'codeowners-changed' }]),
    ).toBe(false);
  });
});

describe('appDriftNotices (app-installation, app-repo rulesets): notices only', () => {
  let forge: FakeForge;
  beforeEach(async () => {
    forge = new FakeForge({ owner: OWNER });
    await forge.addRepo(CONTROL, { 'README.md': 'x\n' });
    await forge.addRepo(APP, { 'README.md': 'x\n' });
  });
  afterEach(async () => {
    await forge.cleanup();
  });
  const config = (apps: Record<string, Repo>, optional: string[] = []) =>
    ({
      apps: Object.fromEntries(Object.entries(apps).map(([n, repo]) => [n, { repo }])),
      policy: { apps: Object.fromEntries(optional.map((n) => [n, { reviews: 'optional' }])) },
    }) as unknown as Pick<EffectiveConfig, 'apps' | 'policy'>;

  it('none when every repository in code has the App and the committed rules', async () => {
    expect(await appDriftNotices(forge, config({ factory: CONTROL, shop: APP }), CONTROL)).toEqual([]);
  });

  it('a repository without the App, and an app repo weaker than committed; the control repo is apply’s', async () => {
    const missing: Repo = { owner: OWNER.login, name: 'gone' };
    forge.setBranchRules(APP, 'main', { ...FAKE_DEFAULT_RULES, blocksForcePush: false });
    forge.setBranchRules(CONTROL, 'main', { ...FAKE_DEFAULT_RULES, codeOwnerReview: false });
    const n = await appDriftNotices(forge, config({ factory: CONTROL, shop: APP, zed: missing }), CONTROL);
    expect(n).toEqual([
      { check: RULESETS_RULE, app: 'shop', reason: 'force pushes are not blocked' },
      { check: APP_INSTALLATION_RULE, app: 'zed', reason: 'the App is not installed on the repository' },
    ]);
  });

  it("only the forge's not-found reads as not installed; any other error is an unreadable installation", async () => {
    const down = {
      installation: () => Promise.reject(new Error('rate limited')),
      defaultBranch: forge.defaultBranch.bind(forge),
      branchRules: forge.branchRules.bind(forge),
    };
    expect(await appDriftNotices(down, config({ shop: APP }), CONTROL)).toEqual([
      { check: APP_INSTALLATION_RULE, app: 'shop', reason: 'the installation could not be read' },
    ]);
  });

  it('decision 75: an app marked reviews: optional may relax its reviews', async () => {
    forge.setBranchRules(APP, 'main', { ...FAKE_DEFAULT_RULES, approvals: 0, codeOwnerReview: false });
    expect(await appDriftNotices(forge, config({ shop: APP }, ['shop']), CONTROL)).toEqual([]);
    expect((await appDriftNotices(forge, config({ shop: APP }), CONTROL)).map((x) => x.reason)).toEqual([
      'fewer than 1 approval(s) required',
      'code-owner review is not required',
    ]);
  });

  it('logAppDrift logs each notice and never throws', async () => {
    const lines: string[] = [];
    const log = { warn: (e: string, f?: Record<string, unknown>) => lines.push(`${e} ${JSON.stringify(f)}`) };
    await logAppDrift(log, async () => [{ check: APP_INSTALLATION_RULE, app: 'zed', reason: 'r' }]);
    await logAppDrift(log, () => Promise.reject(new TypeError('x')));
    expect(lines).toEqual([
      'drift.notice {"check":"app-installation","app":"zed","reason":"r"}',
      'drift.unreadable {"error":"TypeError"}',
    ]);
  });
});

describe('startupDriftNotices (the main.ts hook): an OFS install only', () => {
  it('legacy, or no applied config: no forge read, nothing logged; ofs: the notices are logged', async () => {
    const forge = new FakeForge({ owner: OWNER });
    try {
      await forge.addRepo(CONTROL, { 'README.md': 'x\n' });
      const reads: string[] = [];
      const counting = {
        installation: (r: Repo) => {
          reads.push(`installation ${r.name}`);
          return forge.installation(r);
        },
        defaultBranch: (r: Repo) => forge.defaultBranch(r),
        branchRules: (r: Repo, b: string) => forge.branchRules(r, b),
      };
      const lines: string[] = [];
      const log = { warn: (e: string, f?: Record<string, unknown>) => lines.push(`${e} ${JSON.stringify(f)}`) };
      const applied = {
        apps: { factory: { repo: CONTROL }, gone: { repo: { owner: OWNER.login, name: 'gone' } } },
        policy: { apps: {} },
      } as unknown as Pick<EffectiveConfig, 'apps' | 'policy'>;
      expect(
        startupDriftNotices({ format: () => 'legacy', current: () => applied }, counting, CONTROL, log),
      ).toBeNull();
      expect(startupDriftNotices({ format: () => 'ofs', current: () => null }, counting, CONTROL, log)).toBeNull();
      expect(reads).toEqual([]);
      const run = startupDriftNotices({ format: () => 'ofs', current: () => applied }, counting, CONTROL, log);
      await run;
      expect(reads).toEqual(['installation factory-control', 'installation gone']);
      expect(lines).toEqual([
        'drift.notice {"check":"app-installation","app":"gone","reason":"the App is not installed on the repository"}',
      ]);
    } finally {
      await forge.cleanup();
    }
  });
});

describe('slots (§7.1 row 7): liveSteps - 1 <= bound slot VMs', () => {
  const host = (slots: number) =>
    ({
      vm: {
        sshTarget: 'asf-ctl@lima-asf',
        sshKeyPath: '/k/1',
        ...(slots > 0
          ? {
              slots: Array.from({ length: slots }, (_, i) => ({
                sshTarget: `asf-ctl@lima-asf-${i + 2}`,
                sshKeyPath: `/k/${i + 2}`,
              })),
            }
          : {}),
      },
    }) as Pick<HostConfig, 'vm'>;

  it('passes with enough slot VMs or no liveSteps; refuses slots naming the counts', () => {
    expect(slotsProblem(undefined, host(0))).toBeNull();
    expect(slotsProblem(1, host(0))).toBeNull();
    expect(slotsProblem(3, host(2))).toBeNull();
    const p = slotsProblem(3, host(1));
    expect(p?.rule).toBe(SLOTS_RULE);
    expect(p?.message).toMatch(/liveSteps is 3, which needs 2 slot VM\(s\) in host.yaml vm.slots; 1 bound/);
    expect(slotsProblem(2, host(0))?.rule).toBe(SLOTS_RULE);
  });
});
