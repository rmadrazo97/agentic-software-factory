// V1 plan, items 4 and 8: what `status` says from the tests to the owner's approval, read in the middle
// of each step of the real worker and poller, and that `needsYou` names the owner at the same moment.
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { policyYaml } from './support/repo.js';
import { ScriptedSandbox } from './support/sandbox.js';
import { PASSING_REVIEW, World } from './support/world.js';

const APPROVE = { verdict: 'approve', summary: 'Nothing to change.', findings: [] };
const policy = policyYaml({}).replace('\nspec:\n', '\nspec:\n  reviewAgent: {}\n');

type Said = [percent: number | undefined, text: string | undefined];
const TESTING: Said = [50, 'Testing the change'];
const CHECKING: Said = [50, 'Checking that the change does what was asked'];
const READY: Said = [66, 'Ready. Waiting for the owner to approve.'];

describe.skipIf(!hasDatabase)('status from the tests to the approval', () => {
  let w: World;
  /** What the doors said while each step ran. */
  let during: [step: string, said: Said, asksOwner: boolean][];

  beforeEach(async () => {
    w = await World.create('sho', { files: { '.factory/policies/local.yaml': policy } });
    during = [];
    watchSteps();
  });
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  /** Reads both doors as each step starts, and lets the fake agent play the review agent. */
  function watchSteps(): void {
    const exec = w.sandbox.exec.bind(w.sandbox);
    w.sandbox.exec = async (h, req) => {
      const schema = req.argv[req.argv.indexOf('--json-schema') + 1] ?? '';
      if (!req.argv.includes('--json-schema') || schema.includes('"route"')) return exec(h, req);
      const review = schema.includes('"findings"');
      const [item] = (await w.client.status({}).then((s) => (s.kind === 'factory' ? s.items : []))) ?? [];
      if (item) {
        const kind = review ? 'review' : schema.includes('"verdict"') ? 'verify' : 'build';
        during.push([kind, [item.progress?.percent, item.plain?.text], await asksOwner(item.key)]);
      }
      if (!review) return exec(h, req);
      const script = JSON.parse(req.env.FAKE_CLAUDE_SCRIPT ?? '{}');
      script.outputs = { ...script.outputs, verify: APPROVE };
      return exec(h, { ...req, env: { ...req.env, FAKE_CLAUDE_SCRIPT: JSON.stringify(script) } });
    };
  }

  const rowOf = async (key: string) =>
    (await w.client.needsYou({})).rows.find((r) => r.kind === 'run-pr' && r.key === key);
  const asksOwner = async (key: string) => (await rowOf(key)) !== undefined;

  /** The same in the list and for one request; the owner is asked exactly when the sentence says so. */
  async function says(key: string): Promise<Said> {
    const { item } = await w.item(key);
    const list = await w.client.status({});
    const row = list.kind === 'factory' ? list.items.find((i) => i.key === key) : undefined;
    expect([row?.plain, row?.progress]).toEqual([item.plain, item.progress]);
    const need = await rowOf(key);
    expect(need !== undefined).toBe(item.plain?.who === 'owner');
    if (need?.kind === 'run-pr') expect(need.handOver?.reason).toBe(item.plain?.text);
    return [item.progress?.percent, item.plain?.text];
  }

  /** Green tests, then rounds until verify and the review agent are done with the head. */
  async function checked(key: string): Promise<void> {
    during = [];
    await w.ci(key, 'success');
    await w.tick();
    await w.tick();
    expect(during).toEqual([
      ['verify', CHECKING, false],
      ['review', CHECKING, false],
    ]);
  }

  it('checking, ready, a restart, and a new commit that takes "ready" back', async () => {
    const { key } = await w.accepted();
    await w.tick();
    expect(await says(key)).toEqual(TESTING);
    await checked(key);
    expect(await says(key)).toEqual(READY);

    // A restart: the same answer, with no step run again.
    await w.svc.stop();
    await w.start({ sandbox: new ScriptedSandbox(w.fakeSandbox), freshPorts: true });
    watchSteps();
    during = [];
    expect(await says(key)).toEqual(READY);
    await w.tick();
    expect(await says(key)).toEqual(READY);
    expect(during).toEqual([]);

    // The owner asks for changes: the new commit is not ready before its own checks.
    const before = (await w.pr(key)).headSha;
    w.script('edit:src/second.ts');
    await w.review(key, 'changes_requested', 'Make the button blue.');
    await w.tick();
    expect(during).toEqual([['build', [33, 'Fixing the change: changes were asked for'], false]]);
    expect((await w.pr(key)).headSha).not.toBe(before);
    expect(await says(key)).toEqual(TESTING);
    await checked(key);
    expect(await says(key)).toEqual(READY);
  }, 120_000);

  it('a risk the check found: a decision and why, still at 50%', async () => {
    w.script('edit', { verify: { ...PASSING_REVIEW, verdict: 'concerns', risks: ['It may be slow.'] } });
    const { key } = await w.accepted();
    await w.tick();
    await checked(key);
    expect(await says(key)).toEqual([50, "Needs the owner's decision: the check found a risk"]);
  }, 120_000);
});
