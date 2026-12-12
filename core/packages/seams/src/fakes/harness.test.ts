import { randomUUID } from 'node:crypto';
import { OnboardReportSchema, SpecOutputSchema, type StepKind, stepOutputJsonSchema } from '@asf/api';
import { afterAll, describe, expect, it } from 'vitest';
import { harnessContract, harnessKeyRouteContract } from '../contract/harness.js';
import { listLocalProcesses } from '../contract/processes.js';
import { sandboxHarnessHost } from '../harness-host.js';
import { STEP_DIRS } from '../layout.js';
import { readTar, tarFromFiles } from '../tar.js';
import {
  editBehaviour,
  FAKE_CLAUDE_ADDED_CRITERION,
  FAKE_CLAUDE_AGENTS_MD,
  FAKE_CLAUDE_CRITERION,
  FAKE_CLAUDE_EDIT_FILE,
  onboardBehaviour,
  writeSpecBehaviour,
} from './fake-claude.js';
import { FakeHarness } from './harness.js';
import { FakeSandbox } from './sandbox.js';

harnessContract('FakeHarness', async () => {
  const harness = new FakeHarness();
  return { harness, cleanup: async () => harness.cleanup() };
});
harnessKeyRouteContract('FakeHarness', async () => {
  const harness = new FakeHarness();
  return { harness, cleanup: async () => harness.cleanup() };
});

describe('fake-claude behaviours through FakeSandbox', () => {
  const sb = new FakeSandbox();
  const hs = new FakeHarness();
  afterAll(async () => {
    await sb.cleanup();
    hs.cleanup();
  });

  async function runStep(kind: StepKind, behaviour?: Parameters<FakeHarness['setScript']>[0], timeoutMs = 20_000) {
    hs.setScript(behaviour);
    const h = await sb.create(randomUUID(), randomUUID(), {});
    await sb.putFiles(h, tarFromFiles({ 'README.md': 'app\n' }), STEP_DIRS.worktree);
    const plan = hs.launch({
      kind,
      modelId: 'm',
      // GH-104 spec 2: verify takes its turns only from 30 to 60.
      maxTurns: kind === 'verify' ? 30 : 5,
      ...(kind === 'triage' ? {} : { mcp: { url: 'http://127.0.0.1:1/mcp', token: 'asfr_x' } }),
      outputSchema: stepOutputJsonSchema(kind),
      kitText: 'kit',
      stdinText: kind === 'triage' ? 'Add a --json flag\nplease' : 'Fetch your input.',
    });
    await sb.putFiles(
      h,
      tarFromFiles(Object.fromEntries(plan.files.map((f) => [f.pathRel, f.content]))),
      STEP_DIRS.harness,
    );
    const res = await sb.exec(h, {
      argv: plan.argv,
      env: plan.env,
      cwdRel: STEP_DIRS.worktree,
      stdin: plan.stdin,
      timeoutMs,
    });
    return { h, res };
  }

  it('edit: build edits a file and returns a step report', async () => {
    const { h, res } = await runStep('build');
    expect(hs.parseResult(res.stdout)).toMatchObject({ ok: true, turns: 3 });
    const files = await readTar(await sb.getFiles(h, { kind: 'worktree', srcRel: STEP_DIRS.worktree }));
    expect(files.map((f) => f.path)).toContain(FAKE_CLAUDE_EDIT_FILE);
    await sb.destroy(h);
  });
  it('v0.2 edit:<path>: build appends to that path, parent folders created', async () => {
    const { h, res } = await runStep('build', { behaviour: editBehaviour('docs/x.md') });
    expect(hs.parseResult(res.stdout)).toMatchObject({ ok: true });
    const files = await readTar(await sb.getFiles(h, { kind: 'worktree', srcRel: STEP_DIRS.worktree }));
    const paths = files.map((f) => f.path);
    expect(paths).toContain('docs/x.md');
    expect(paths).not.toContain(FAKE_CLAUDE_EDIT_FILE);
    await sb.destroy(h);
  });
  it('v0.2 write-agents-md: build writes AGENTS.md as well as its edit', async () => {
    const { h } = await runStep('build', { behaviour: 'write-agents-md' });
    const files = await readTar(await sb.getFiles(h, { kind: 'worktree', srcRel: STEP_DIRS.worktree }));
    const agents = files.find((f) => f.path === 'AGENTS.md');
    expect(agents && 'content' in agents ? agents.content.toString() : null).toBe(FAKE_CLAUDE_AGENTS_MD);
    expect(files.map((f) => f.path)).toContain(FAKE_CLAUDE_EDIT_FILE);
    await sb.destroy(h);
  });
  it('v0.2 edit:<path> never writes outside the worktree', async () => {
    for (const bad of ['', '/etc/x', '../x', 'a/../../x', 'a//b', 'a\\b']) expect(() => editBehaviour(bad)).toThrow();
    const { h, res } = await runStep('build', { behaviour: 'edit:../escape.md' });
    expect(res.exitCode).toBe(2);
    expect(hs.parseResult(res.stdout).ok).toBe(false);
    await sb.destroy(h);
  });
  it('triage drafts a brief from stdin', async () => {
    const { h, res } = await runStep('triage');
    expect(hs.parseResult(res.stdout).structured).toMatchObject({ route: 'direct', title: 'Add a --json flag' });
    await sb.destroy(h);
  });
  it('touch-forbidden writes .claude/settings.json', async () => {
    const { h } = await runStep('build', { behaviour: 'touch-forbidden' });
    const files = await readTar(await sb.getFiles(h, { kind: 'worktree', srcRel: STEP_DIRS.worktree }));
    expect(files.map((f) => f.path)).toContain('.claude/settings.json');
    await sb.destroy(h);
  });
  it('bad-output and max-turns parse as failures', async () => {
    const a = await runStep('build', { behaviour: 'bad-output' });
    expect(hs.parseResult(a.res.stdout)).toMatchObject({ ok: false, errorCode: 'bad-output' });
    const b = await runStep('build', { behaviour: 'max-turns' });
    expect(hs.parseResult(b.res.stdout)).toMatchObject({ ok: false, errorCode: 'max-turns', turns: 6 });
    await sb.destroy(a.h);
    await sb.destroy(b.h);
  });
  it('scripted outputs replace the defaults', async () => {
    const out = { verdict: 'concerns', summary: 's', acceptance: [], risks: ['r'], focus: [] };
    const { h, res } = await runStep('verify', { behaviour: 'edit', outputs: { verify: out } });
    expect(hs.parseResult(res.stdout).structured).toEqual(out);
    await sb.destroy(h);
  });
  it('double-fork and sleep end at the timeout with no process left', async () => {
    const before = (await listLocalProcesses()).filter((c) => c.includes('sleep 3600')).length;
    const { h, res } = await runStep('build', { behaviour: 'double-fork' }, 1500);
    expect(res.timedOut).toBe(true);
    expect((await listLocalProcesses()).filter((c) => c.includes('sleep 3600')).length).toBeLessThanOrEqual(before);
    await sb.destroy(h);
  });
  describe('v0.3 behaviours', () => {
    const paths = async (h: Awaited<ReturnType<typeof runStep>>['h']) =>
      (await readTar(await sb.getFiles(h, { kind: 'worktree', srcRel: STEP_DIRS.worktree }))).map((f) => f.path);
    const parsedSpec = (stdout: string) => SpecOutputSchema.parse(hs.parseResult(stdout).structured);
    const parsedOnboard = (stdout: string) => OnboardReportSchema.parse(hs.parseResult(stdout).structured);

    it('unscripted spec writes specs/<key>/SPEC.md and keeps the criteria; the output parses', async () => {
      const { h, res } = await runStep('spec', { behaviour: 'edit', key: 'ASF-9' });
      expect(parsedSpec(res.stdout)).toEqual({
        status: 'spec',
        summary: 'Fake spec.',
        acceptance: [FAKE_CLAUDE_CRITERION],
        specs: [
          {
            path: 'specs/ASF-9/SPEC.md',
            title: 'Spec',
            intent: 'The spec of the change.',
            acceptance: [FAKE_CLAUDE_CRITERION],
          },
        ],
      });
      expect(await paths(h)).toEqual(expect.arrayContaining(['specs/ASF-9/SPEC.md']));
      expect(await paths(h)).not.toContain(FAKE_CLAUDE_EDIT_FILE);
      await sb.destroy(h);
    });
    it('ask-questions returns three questions with recommended answers and writes nothing', async () => {
      const { h, res } = await runStep('spec', { behaviour: 'ask-questions' });
      const out = parsedSpec(res.stdout);
      expect(out.status).toBe('questions');
      expect(out.status === 'questions' ? out.questions : []).toHaveLength(3);
      expect(await paths(h)).toEqual(['README.md']);
      await sb.destroy(h);
    });
    it('write-spec:<n> writes n Program specs', async () => {
      const { h, res } = await runStep('spec', { behaviour: writeSpecBehaviour(3), key: 'ASF-4' });
      const out = parsedSpec(res.stdout);
      expect(out.status === 'spec' ? out.specs.map((s) => s.path) : []).toEqual([
        'specs/ASF-4/1-part-1.md',
        'specs/ASF-4/2-part-2.md',
        'specs/ASF-4/3-part-3.md',
      ]);
      expect(await paths(h)).toEqual(expect.arrayContaining(['specs/ASF-4/3-part-3.md']));
      expect(() => writeSpecBehaviour(6)).toThrow();
      await sb.destroy(h);
    });
    it('change-criteria adds a criterion', async () => {
      const { h, res } = await runStep('spec', { behaviour: 'change-criteria' });
      const out = parsedSpec(res.stdout);
      expect(out.status === 'spec' ? out.acceptance : []).toEqual([FAKE_CLAUDE_CRITERION, FAKE_CLAUDE_ADDED_CRITERION]);
      await sb.destroy(h);
    });
    it('onboard:<level> writes AGENTS.md and reports that level; unscripted onboard is level 1', async () => {
      const a = await runStep('onboard', { behaviour: onboardBehaviour(2) });
      expect(parsedOnboard(a.res.stdout)).toMatchObject({ level: 2, secretFindings: 0, agentsMd: ['AGENTS.md'] });
      expect(await paths(a.h)).toContain('AGENTS.md');
      const b = await runStep('onboard');
      expect(parsedOnboard(b.res.stdout)).toMatchObject({ level: 1 });
      await sb.destroy(a.h);
      await sb.destroy(b.h);
    });
    it('hang: build writes its edit and never reports', async () => {
      const { h, res } = await runStep('build', { behaviour: 'hang' }, 1500);
      expect(res.timedOut).toBe(true);
      expect(hs.parseResult(res.stdout).ok).toBe(false);
      expect(await paths(h)).toContain(FAKE_CLAUDE_EDIT_FILE);
      await sb.destroy(h);
    });
    it('hang (V3-15 fix): triage, spec and verify report as edit, so a run reaches its build step', async () => {
      for (const kind of ['triage', 'spec', 'verify'] as const) {
        const { h, res } = await runStep(kind, { behaviour: 'hang' }, 5000);
        expect(res.timedOut).toBe(false);
        expect(hs.parseResult(res.stdout).ok).toBe(true);
        await sb.destroy(h);
      }
    });
  });
  it('wrong-version changes --version', async () => {
    hs.setScript({ behaviour: 'wrong-version' });
    const h = await sb.create(randomUUID(), randomUUID(), {});
    const host = sandboxHarnessHost(sb, h, { holdsLogin: false });
    await expect(hs.version(host, h.runId, h.stepId)).resolves.toBe('0.0.1');
    hs.setScript(undefined);
    await expect(hs.version(host, h.runId, h.stepId)).resolves.toBe('2.1.332');
    await sb.destroy(h);
  });
});
