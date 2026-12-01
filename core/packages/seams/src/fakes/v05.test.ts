// V5-0 (plan-v0.5 §5, seams): the `raise` launch flag on the fake harness (the harness raise
// contract), the fake-claude `raise` behaviour against a stub MCP server, `BranchRules
// .requiredChecks` and the FakeForge merge guard (inv-43).
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RAISE_TOOL_ID, stepOutputJsonSchema } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harnessRaiseContract } from '../contract/harness.js';
import { ForgeError } from '../errors.js';
import { commitFiles } from '../git.js';
import { STEP_DIRS } from '../layout.js';
import { tarFromFiles } from '../tar.js';
import { FAKE_CLAUDE_RAISE_INPUT } from './fake-claude.js';
import { FakeForge, fakeRepo, MergeGuardTripped } from './forge.js';
import { type FakeClaudeScript, FakeHarness } from './harness.js';
import { FakeSandbox } from './sandbox.js';

harnessRaiseContract('FakeHarness', async () => {
  const harness = new FakeHarness();
  return { harness, cleanup: async () => harness.cleanup() };
});

/** A stand-in for the MCP door: JSON-RPC over POST, JSON answers, one `raise` tool. */
interface StubDoor {
  url: string;
  calls: { method: string; auth: string | undefined; args?: unknown }[];
  close(): Promise<void>;
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
}

async function stubDoor(): Promise<StubDoor> {
  const calls: StubDoor['calls'] = [];
  const server: Server = createServer((req, res) => {
    void body(req).then((m) => {
      const method = String(m.method);
      const params = (m.params ?? {}) as Record<string, unknown>;
      calls.push({
        method,
        auth: req.headers.authorization,
        ...(method === 'tools/call' ? { args: params.arguments } : {}),
      });
      if (!('id' in m)) {
        res.writeHead(202).end();
        return;
      }
      const result =
        method === 'initialize'
          ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'stub', version: '0' } }
          : { content: [{ type: 'text', text: JSON.stringify({ key: 'ASF-7' }) }] };
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    calls,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

describe('fake-claude raise behaviour (v0.5)', () => {
  const sb = new FakeSandbox();
  const hs = new FakeHarness();
  const dir = mkdtempSync(join(tmpdir(), 'asf-fake-raise-'));
  let door: StubDoor;
  beforeAll(async () => {
    door = await stubDoor();
  });
  afterAll(async () => {
    await door.close();
    await sb.cleanup();
    hs.cleanup();
    rmSync(dir, { recursive: true, force: true });
  });

  async function build(script: FakeClaudeScript, raise: boolean) {
    hs.setScript(script);
    const h = await sb.create(randomUUID(), randomUUID(), {});
    await sb.putFiles(h, tarFromFiles({ 'README.md': 'app\n' }), STEP_DIRS.worktree);
    const plan = hs.launch({
      kind: 'build',
      modelId: 'm',
      maxTurns: 5,
      mcp: { url: door.url, token: 'asfr_raise-token' },
      outputSchema: stepOutputJsonSchema('build'),
      kitText: 'kit',
      stdinText: 'Fetch your input.',
      raise,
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
      timeoutMs: 20_000,
    });
    await sb.destroy(h);
    return hs.parseResult(res.stdout);
  }

  const answers = (file: string) =>
    readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as unknown);

  it('with the tool allowed: initialize, initialized, then tools/call raise with the bearer token', async () => {
    door.calls.length = 0;
    const answersFile = join(dir, 'a.jsonl');
    const r = await build({ behaviour: 'raise', raise: { times: 2, answersFile } }, true);
    expect(r).toMatchObject({ ok: true, permissionDenials: 0 });
    expect(door.calls.map((c) => c.method)).toEqual([
      'initialize',
      'notifications/initialized',
      'tools/call',
      'initialize',
      'notifications/initialized',
      'tools/call',
    ]);
    for (const c of door.calls) expect(c.auth).toBe('Bearer asfr_raise-token');
    expect(door.calls[2]?.args).toEqual(FAKE_CLAUDE_RAISE_INPUT);
    expect(answers(answersFile)).toEqual([
      { ok: true, value: { key: 'ASF-7' } },
      { ok: true, value: { key: 'ASF-7' } },
    ]);
  });

  it('without the tool in --allowedTools: no call, a permission denial per attempt', async () => {
    door.calls.length = 0;
    const answersFile = join(dir, 'b.jsonl');
    const input = { ...FAKE_CLAUDE_RAISE_INPUT, dedupeKey: 'other:key' };
    const r = await build({ behaviour: 'raise', raise: { input, answersFile } }, false);
    expect(r).toMatchObject({ ok: true, permissionDenials: 1 });
    expect(door.calls).toEqual([]);
    expect(answers(answersFile)).toEqual([{ denied: true }]);
  });

  it('the tool ID is the factory server’s raise tool', () => {
    expect(RAISE_TOOL_ID).toBe('mcp__factory__raise');
  });
});

describe('FakeForge v0.5', () => {
  async function openRunPr(forge: FakeForge) {
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'a.txt': 'a\n' });
    // The guard holds whatever the rules say: under open rules the ruleset check passes anything.
    forge.setBranchRules(repo, 'main', {
      requiresPR: false,
      approvals: 0,
      codeOwnerReview: false,
      appCanBypass: false,
      requiredChecks: [],
    });
    const { gitDir } = await forge.mirror(repo);
    const base = (await forge.defaultBranch(repo)).sha;
    const c = await commitFiles(gitDir, { parent: base, files: { 'b.txt': 'b\n' }, message: 'b' });
    await forge.push(repo, gitDir, c, 'factory/ASF-1-x', null);
    const pr = await forge.openOrUpdatePR(repo, { branch: 'factory/ASF-1-x', title: 't', body: '' });
    return { repo, base, head: c, pr };
  }

  it('the merge guard refuses a head with no owner approval, under open rules, and records it', async () => {
    const forge = new FakeForge();
    const { repo, base, head, pr } = await openRunPr(forge);
    await expect(forge.merge(repo, pr.number, head, 't')).rejects.toBeInstanceOf(MergeGuardTripped);
    // Not a ForgeError: no caller can read it as an ordinary "not mergeable".
    await expect(forge.merge(repo, pr.number, head, 't')).rejects.not.toBeInstanceOf(ForgeError);
    forge.addReview(repo, pr.number, { authorId: 4242, state: 'approved', commitSha: head });
    await expect(forge.merge(repo, pr.number, head, 't')).rejects.toBeInstanceOf(MergeGuardTripped);
    forge.addReview(repo, pr.number, { authorId: forge.owner.id, state: 'approved', commitSha: base });
    await expect(forge.merge(repo, pr.number, head, 't')).rejects.toBeInstanceOf(MergeGuardTripped);
    forge.addReview(repo, pr.number, { authorId: forge.owner.id, state: 'approved', commitSha: head });
    forge.addReview(repo, pr.number, { authorId: forge.owner.id, state: 'changes_requested', commitSha: head });
    await expect(forge.merge(repo, pr.number, head, 't')).rejects.toBeInstanceOf(MergeGuardTripped);
    expect(forge.mergeGuardTrips).toHaveLength(5);
    expect(forge.merges).toEqual([]);
    forge.addReview(repo, pr.number, { authorId: forge.owner.id, state: 'approved', commitSha: head });
    await expect(forge.merge(repo, pr.number, head, 't')).resolves.toHaveProperty('sha');
    expect(forge.merges).toEqual([{ repo, prNumber: pr.number, headSha: head }]);
    await forge.cleanup();
  });

  it('with the guard off, open rules merge anything (the reason the guard exists)', async () => {
    const forge = new FakeForge({ mergeGuard: false });
    const { repo, head, pr } = await openRunPr(forge);
    await expect(forge.merge(repo, pr.number, head, 't')).resolves.toHaveProperty('sha');
    expect(forge.mergeGuardTrips).toEqual([]);
    await forge.cleanup();
  });

  it('requiredChecks: the default rules name none; a scripted list comes back as set', async () => {
    const forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'a.txt': 'a\n' });
    expect((await forge.branchRules(repo, 'main')).requiredChecks).toEqual([]);
    const rules = { ...(await forge.branchRules(repo, 'main')), requiredChecks: ['code-health', 'diff-coverage'] };
    forge.setBranchRules(repo, 'main', rules);
    expect((await forge.branchRules(repo, 'main')).requiredChecks).toEqual(['code-health', 'diff-coverage']);
    forge.setBranchRules(repo, 'main', { ...rules, requiredChecks: null });
    expect((await forge.branchRules(repo, 'main')).requiredChecks).toBeNull();
    await forge.cleanup();
  });
});
