// plan-ofs WP7c (§7.6): `settingsPropose` over a FakeForge control repo holding an OFS tree. The pull
// request is opened through the generalised onboarding control-PR path on `factory/settings/*`,
// changes only the edit's declared file, and is never merged, approved or reviewed by the service;
// a refused edit, a legacy tree or an unchanged setting opens nothing.
import {
  ALWAYS_HUMAN_PATHS,
  ApiError,
  type FactoryFormat,
  forbiddenClass,
  matchAny,
  type SettingsProposeInput,
} from '@asf/api';
import { git } from '@asf/seams';
import { FakeForge } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Caller, ServiceLogger } from '../context.js';
import { createSettingsPropose, settingsBranch } from './propose.js';
import { OFS_CONTROL, ofsControlFiles } from './testing/ofs-tree.js';

const OWNER = { login: 'owner', id: 1001 };
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };
const CLI: Caller = { door: 'cli', owner: OWNER, actor: 'owner:1001@cli' as Caller['actor'] };

/** The forge's calls by method name (a merge, an approval or a review would show here). */
function recorded(forge: FakeForge): { forge: FakeForge; calls: string[] } {
  const calls: string[] = [];
  const proxy = new Proxy(forge, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        calls.push(String(prop));
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { forge: proxy, calls };
}

describe('settingsPropose (§7.6)', () => {
  let fake: FakeForge;
  let base: string;
  let format: FactoryFormat;
  let calls: string[];
  let propose: ReturnType<typeof createSettingsPropose>;

  beforeEach(async () => {
    fake = new FakeForge({ owner: OWNER });
    ({ sha: base } = await fake.addRepo(OFS_CONTROL, { ...ofsControlFiles(), 'README.md': '# control\n' }));
    format = 'ofs';
    const r = recorded(fake);
    calls = r.calls;
    propose = createSettingsPropose({ controlRepo: OFS_CONTROL, forge: r.forge, format: () => format, log: quiet });
  });
  afterEach(() => fake.cleanup());

  const input = (over: Partial<SettingsProposeInput> = {}): SettingsProposeInput => ({
    edits: [{ kind: 'setOperation', key: 'dailyRunCap', value: 500 }],
    reason: 'Fewer runs while the team is away',
    ...over,
  });
  const show = async (ref: string, path: string) =>
    (await git(['show', `${ref}:${path}`], { gitDir: fake.originDir(OFS_CONTROL) })).stdout;

  it('opens one pull request on factory/settings/*, changing only the declared file, merged by nobody', async () => {
    const out = await propose(input(), CLI, null);
    expect(out.branch).toBe(settingsBranch(base, input()));
    expect(out.branch).toMatch(/^factory\/settings\/daily-run-cap-[0-9a-f]{8}$/);
    expect(out.files).toEqual(['.factory/factory.yaml']);
    const pr = await fake.getPR(OFS_CONTROL, out.pr.number);
    expect(pr.state).toBe('open');
    expect(pr.headRef).toBe(out.branch);
    expect([...pr.files]).toEqual(['.factory/factory.yaml']);
    expect(out.pr.url).toBe(`https://github.com/owner/control/pull/${out.pr.number}`);

    const yaml = await show(`refs/heads/${out.branch}`, '.factory/factory.yaml');
    expect(yaml).toContain("# The owner's factory (hand-written).");
    expect(yaml).toContain('profile: 1 # ASF profile 1');
    expect(yaml).toContain('  operations:\n    dailyRunCap: 500\n');
    expect(await show(`refs/heads/${out.branch}`, '.factory/automations/nightly-deps/automation.md')).toBe(
      await show('refs/heads/main', '.factory/automations/nightly-deps/automation.md'),
    );

    const { title, body } = fake.prText(OFS_CONTROL, out.pr.number);
    expect(title).toBe('Factory settings: dailyRunCap 500');
    expect(body).toContain('- Reason: `Fewer runs while the team is away`');
    expect(body).toContain('`x-asf.operations.dailyRunCap: (unset) → 500`');
    expect(body).toContain('The service never merges it.');
    // §7.6 ALWAYS_HUMAN: no merge, approval or review call, and the default branch did not move.
    expect(calls.filter((c) => /merge|approve|review/i.test(c))).toEqual([]);
    expect((await fake.defaultBranch(OFS_CONTROL)).sha).toBe(base);
  });

  it('a second identical call reuses the branch and the pull request', async () => {
    const a = await propose(input(), CLI, null);
    const b = await propose(input(), CLI, null);
    expect(b).toEqual(a);
    expect((await fake.listOpenPRs(OFS_CONTROL)).length).toBe(1);
  });

  it('a branch someone moved is refused (conflict, branch-moved), never forced', async () => {
    const branch = settingsBranch(base, input());
    await fake.pushAs(OFS_CONTROL, branch, { authorId: OWNER.id, files: { 'README.md': 'other\n' } });
    await expect(propose(input(), CLI, null)).rejects.toMatchObject({ code: 'conflict', rule: 'branch-moved' });
    expect(await fake.listOpenPRs(OFS_CONTROL)).toEqual([]);
  });

  it('the restart-time settings say so in the body (§7.1a)', async () => {
    const out = await propose(
      input({ edits: [{ kind: 'setOperation', key: 'sessionPollSeconds', value: 120 }] }),
      CLI,
      null,
    );
    expect(fake.prText(OFS_CONTROL, out.pr.number).body).toContain('take effect at the next service start');
  });

  it('switches a scan automation off in its frontmatter; the body bytes stay', async () => {
    const out = await propose(
      input({ edits: [{ kind: 'setAutomationEnabled', name: 'nightly-deps', enabled: false }] }),
      CLI,
      null,
    );
    expect(out.files).toEqual(['.factory/automations/nightly-deps/automation.md']);
    const md = await show(`refs/heads/${out.branch}`, '.factory/automations/nightly-deps/automation.md');
    expect(md).toContain('enabled: false');
    expect(md.endsWith('---\nScans the dependencies every night.\n')).toBe(true);
  });

  it('a refused edit opens nothing: the whole tree is validated first', async () => {
    // S27: liveSteps > 1 only in local mode; the tree has no mode (cloud).
    const err = await propose(
      input({ edits: [{ kind: 'setOperation', key: 'liveSteps', value: 2 }] }),
      CLI,
      null,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: 'invalid-input', rule: 'settings-invalid' });
    expect((err as ApiError).message).toContain('guardrail.live-steps-mode');
    await expect(
      propose(input({ edits: [{ kind: 'setAppTriggers', app: 'nope', triggers: [] }] }), CLI, null),
    ).rejects.toMatchObject({ code: 'invalid-input', rule: 'settings-invalid' });
    await expect(
      propose(input({ edits: [{ kind: 'setAppTriggers', app: 'web', triggers: ['request'] }] }), CLI, null),
    ).rejects.toMatchObject({ code: 'conflict', rule: 'no-change' });
    expect(calls.filter((c) => ['push', 'openOrUpdatePR'].includes(c))).toEqual([]);
    expect((await fake.listBranches(OFS_CONTROL)).map((b) => b.name)).toEqual(['main']);
  });

  it('a reason with hidden text is refused before anything is read', async () => {
    await expect(propose(input({ reason: 'ok‮txt' }), CLI, null)).rejects.toMatchObject({
      code: 'invalid-input',
      rule: 'hidden-text',
    });
    expect(calls).toEqual([]);
  });

  it('on a legacy tree it is no action at all, and reads nothing (§7.5)', async () => {
    format = 'legacy';
    await expect(propose(input(), CLI, null)).rejects.toMatchObject({ code: 'not-found' });
    expect(calls).toEqual([]);
  });

  it('names the verified person who proposed it', async () => {
    const out = await propose(input(), { ...CLI, door: 'console' }, { login: 'ana', id: 7 });
    expect(fake.prText(OFS_CONTROL, out.pr.number).body).toContain('proposed by `ana` through the console door');
  });
});

describe('S1: every file the writer can touch is human-merged and out of a run’s reach', () => {
  it('the OFS tree’s paths are ALWAYS_HUMAN and FORBIDDEN to a run', () => {
    for (const p of [
      '.factory/factory.yaml',
      '.factory/x-asf/onboarding/shop/report.md',
      '.factory/x-asf/policy.yaml',
      '.factory/automations/nightly-deps/automation.md',
      '.factory/stages/build.md',
      '.factory/skills/conventions/SKILL.md',
      '.factory/skills/verify-shop/SKILL.md',
    ]) {
      expect(matchAny(ALWAYS_HUMAN_PATHS, p), p).toBe(true);
      expect(forbiddenClass(p, []), p).toBe('factory-config');
    }
  });
});
