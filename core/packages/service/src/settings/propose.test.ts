// plan-ofs WP7c (§7.6): `settingsPropose` over a FakeForge control repo holding an OFS tree. The pull
// request is opened through the generalised onboarding control-PR path on `factory/settings/*`,
// changes only the edit's declared file, and is never merged, approved or reviewed by the service;
// a refused edit, a legacy tree or an unchanged setting opens nothing.
import {
  ALWAYS_HUMAN_PATHS,
  ApiError,
  type FactoryFormat,
  forbiddenClass,
  HostConfigSchema,
  matchAny,
  SETTINGS_EDITS_MAX,
  type SettingsProposeInput,
  SettingsProposeOutputSchema,
} from '@asf/api';
import { changedLinesOf } from '@asf/factory';
import { git } from '@asf/seams';
import { FakeForge } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Caller, ServiceLogger } from '../context.js';
import { operationsBranchPattern } from '../run/stop-pr.js';
import { createSettingsPropose, PAUSE_READ_FROM_CODE, settingsBody, settingsBranch } from './propose.js';
import { OFS_CONTROL, ofsControlFiles, ofsTreeFiles } from './testing/ofs-tree.js';

const OWNER = { login: 'owner', id: 1001 };
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };
/** A host file for the control repo (fake paths; no secret value exists). */
const HOST = HostConfigSchema.parse({
  controlRepo: 'owner/control',
  owner: OWNER,
  githubApp: { appId: 12, clientId: 'Iv1.abc123' },
  postgres: { url: 'postgresql://asf@localhost/asf?host=/nonexistent-socket-dir' },
  vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/nonexistent/vm-key' },
  harnessBinaryPath: '/opt/asf/harness/2.1.30/claude',
  secrets: {
    GITHUB_APP_PRIVATE_KEY: { file: '/nonexistent/fake-app.pem', use: 'github-app' },
    ASF_API_TOKEN: { file: '/nonexistent/fake-api-token', use: 'door-cli' },
  },
});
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

  async function setUp(files: Record<string, string>): Promise<void> {
    fake = new FakeForge({ owner: OWNER });
    ({ sha: base } = await fake.addRepo(OFS_CONTROL, { ...files, 'README.md': '# control\n' }));
    format = 'ofs';
    const r = recorded(fake);
    calls = r.calls;
    propose = createSettingsPropose({
      controlRepo: OFS_CONTROL,
      forge: r.forge,
      format: () => format,
      log: quiet,
      host: async () => HOST,
    });
  }
  beforeEach(() => setUp(ofsControlFiles()));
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

  it('the body says when each setting takes effect: dailyRunCap at the next start', async () => {
    const cap = await propose(input(), CLI, null);
    const capBody = fake.prText(OFS_CONTROL, cap.pr.number).body;
    expect(capBody).toContain('`dailyRunCap`: takes effect at the next service start, not at the merge');
    expect(capBody).not.toContain('pauses nothing');
    const poll = await propose(
      input({ edits: [{ kind: 'setOperation', key: 'sessionPollSeconds', value: 120 }] }),
      CLI,
      null,
    );
    expect(fake.prText(OFS_CONTROL, poll.pr.number).body).toContain('`sessionPollSeconds`: takes effect at the next');
    // WP7a is in: the service reads the pause keys from code, so no body says a merge pauses nothing.
    expect(PAUSE_READ_FROM_CODE).toBe(true);
  });

  it('pausing is WP7a’s: setPaused, setAppPaused and pauseReason are refused, nothing read or pushed', async () => {
    for (const edits of [
      [{ kind: 'setPaused', paused: true, reason: 'freeze' }],
      [{ kind: 'setPaused', paused: false }],
      [{ kind: 'setAppPaused', app: 'web', paused: true }],
      [{ kind: 'setAppPaused', app: 'web', paused: false }],
      [{ kind: 'setOperation', key: 'pauseReason', value: 'freeze' }],
      // Mixed with an allowed edit: the whole proposal is refused.
      [
        { kind: 'setOperation', key: 'dailyRunCap', value: 5 },
        { kind: 'setPaused', paused: false },
      ],
    ] as SettingsProposeInput['edits'][]) {
      const err = await propose(input({ edits }), CLI, null).catch((e: unknown) => e);
      expect(err).toMatchObject({ code: 'invalid-input', rule: 'operations-owned' });
      expect((err as ApiError).message).toContain('factory pause');
    }
    expect(calls).toEqual([]);
    expect(await fake.listOpenPRs(OFS_CONTROL)).toEqual([]);
  });

  it('a settings pull request never takes a WP7a operations branch name', async () => {
    const out = await propose(input(), CLI, null);
    for (const kind of ['stop', 'resume'] as const) {
      for (const scope of [{ kind: 'factory' as const }, { kind: 'app' as const, app: 'web' }]) {
        expect(operationsBranchPattern(kind, scope).test(out.branch)).toBe(false);
      }
    }
  });

  it('two edits of one setting: the title names it once, with the final value', async () => {
    const out = await propose(
      input({
        edits: [
          { kind: 'setOperation', key: 'dailyRunCap', value: 5 },
          { kind: 'setOperation', key: 'sessionPollSeconds', value: 60 },
          { kind: 'setOperation', key: 'dailyRunCap', value: 9 },
        ],
      }),
      CLI,
      null,
    );
    expect(fake.prText(OFS_CONTROL, out.pr.number).title).toBe(
      'Factory settings: dailyRunCap 9, sessionPollSeconds 60',
    );
  });

  it('every explain row is one code span, whatever its value holds', () => {
    const body = settingsBody({
      input: input(),
      reasonSpan: '`r`',
      explain: ['x-asf.operations.pauseReason: (unset) → "see `x` and ``y``"'],
      files: ['.factory/factory.yaml'],
      base: base,
      proposer: 'owner',
      door: 'cli',
    });
    expect(body).toContain('  - ```x-asf.operations.pauseReason: (unset) → "see `x` and ``y``"```');
  });

  it('a pause reason with hidden text or a secret is refused; nothing is read or pushed', async () => {
    const token = `ghp_${'a'.repeat(36)}`;
    for (const [edits, rule] of [
      [[{ kind: 'setOperation', key: 'pauseReason', value: 'freeze\u{E0041}' }], 'hidden-text'],
      [[{ kind: 'setPaused', paused: true, reason: 'ok\u202etxt' }], 'hidden-text'],
      [[{ kind: 'setOperation', key: 'pauseReason', value: `rotate ${token}` }], 'secret-shaped'],
      [[{ kind: 'setPaused', paused: true, reason: `key ${token}` }], 'secret-shaped'],
    ] as [SettingsProposeInput['edits'], string][]) {
      await expect(propose(input({ edits }), CLI, null)).rejects.toMatchObject({ code: 'invalid-input', rule });
    }
    expect(calls).toEqual([]);
  });

  it('flow-style lines no edit touches keep their bytes (the review’s changedLines check)', async () => {
    const out = await propose(
      input({ edits: [{ kind: 'setAppTriggers', app: 'web', triggers: ['request', 'alert'] }] }),
      CLI,
      null,
    );
    const before = ofsTreeFiles()['factory.yaml'] as string;
    const after = await show(`refs/heads/${out.branch}`, '.factory/factory.yaml');
    const lines = after.split('\n');
    expect(changedLinesOf(before, after).map((n) => lines[n - 1])).toEqual([
      '        web: {triggers: [request, alert]}',
    ]);
    // The other flow lines, untouched, as written.
    expect(after).toContain('        core: {triggers: [request], maxParallelRuns: 1}\n');
    expect(after).toContain('  x-asf: {packageMirrors: true}\n');
    expect(after).toContain('    triage: {worker: triage, prompt: {file: stages/triage.md}, to: build}\n');
    const op = await propose(input(), CLI, null);
    const opAfter = await show(`refs/heads/${op.branch}`, '.factory/factory.yaml');
    const opLines = opAfter.split('\n');
    expect(changedLinesOf(before, opAfter).map((n) => opLines[n - 1])).toEqual([
      '  operations:',
      '    dailyRunCap: 500',
    ]);
  });

  it('a CRLF tree keeps its line endings, and only the edited lines change', async () => {
    await fake.cleanup();
    const crlf = Object.fromEntries(Object.entries(ofsControlFiles()).map(([p, t]) => [p, t.replaceAll('\n', '\r\n')]));
    await setUp(crlf);
    const out = await propose(
      input({ edits: [{ kind: 'setAutomationEnabled', name: 'nightly-deps', enabled: false }] }),
      CLI,
      null,
    );
    const before = crlf['.factory/automations/nightly-deps/automation.md'] as string;
    const after = await show(`refs/heads/${out.branch}`, '.factory/automations/nightly-deps/automation.md');
    expect(after.split('\r\n').length - 1).toBe(after.split('\n').length - 1);
    expect(changedLinesOf(before, after).map((n) => after.split('\n')[n - 1])).toEqual(['enabled: false\r']);
    const y = await propose(input(), CLI, null);
    const yAfter = await show(`refs/heads/${y.branch}`, '.factory/factory.yaml');
    expect(yAfter.split('\r\n').length - 1).toBe(yAfter.split('\n').length - 1);
    expect(yAfter.replaceAll('\r\n', '\n')).toContain("# The owner's factory (hand-written).\n");
  });

  it('validated with host.yaml: a result the start merge refuses is refused up front', async () => {
    await fake.cleanup();
    // Local mode (two live steps allowed by the tree), but host.yaml binds no slot VM for the second.
    const local = (ofsTreeFiles()['factory.yaml'] as string).replace(
      '  policy: {}',
      '  policy: {}\n  deployment: {mode: local, clientWork: false}',
    );
    await setUp(ofsControlFiles({ factoryYaml: local }));
    const err = await propose(
      input({ edits: [{ kind: 'setOperation', key: 'liveSteps', value: 2 }] }),
      CLI,
      null,
    ).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'invalid-input', rule: 'settings-invalid' });
    expect((err as ApiError).message).toContain('with host.yaml');
    expect(await fake.listOpenPRs(OFS_CONTROL)).toEqual([]);
    // One live step is fine with one VM.
    await expect(
      propose(input({ edits: [{ kind: 'setOperation', key: 'liveSteps', value: 1 }] }), CLI, null),
    ).resolves.toHaveProperty('pr');
  });

  it('caps agree: a full proposal’s files always fit the output (one file per served edit at most)', () => {
    const files = Array.from({ length: SETTINGS_EDITS_MAX }, (_, i) => `.factory/automations/a${i}/automation.md`);
    const out = { pr: { number: 1, url: 'https://github.com/o/c/pull/1' }, branch: 'factory/settings/x-1', files };
    expect(SettingsProposeOutputSchema.safeParse(out).success).toBe(true);
    expect(SettingsProposeOutputSchema.safeParse({ ...out, files: [...files, 'one-more'] }).success).toBe(false);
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
