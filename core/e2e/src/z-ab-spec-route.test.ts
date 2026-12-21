// Scenarios (z), (aa), (ab), plan-v0.3 §3.1 and §9, invariants 21 and 22:
// (z)  Route Spec: the `spec` step's questions park the run (no sandbox held), `answer` resumes
//      the same run on its branch, `SPEC.md` is the pull request's first commit, then `build`,
//      CI, verify and the owner's merge.
// (aa) The spec changes a criterion: the run waits `(accept)` with a new draft version, no build
//      step runs before a CLI accept of it; the accept queues the same run.
// (ab) A parked run expires after 14 days. An answer sent through Slack is masked like a request.
import { ANSWER_WAIT_EXPIRY_DAYS, specPath } from '@asf/api';
import { git } from '@asf/seams';
import { FAKE_CLAUDE_ADDED_CRITERION, FAKE_CLAUDE_CRITERION } from '@asf/seams/fakes';
import { ownerMessage } from '@asf/slack/testing';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { startSlackDoor } from './support/slack.js';
import { passingReview, routedBrief, World } from './support/world.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const SPEC_BRIEF = routedBrief('spec', FAKE_CLAUDE_CRITERION);
const SECRET = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';

/** The commits on `branch` that `base` lacks, oldest first, each with the paths it changed. */
async function commitsOf(w: World, base: string, head: string): Promise<{ sha: string; paths: string[] }[]> {
  const gitDir = w.forge.originDir(w.repo);
  const shas = (await git(['rev-list', '--reverse', `${base}..${head}`], { gitDir })).stdout
    .split('\n')
    .filter(Boolean);
  const out: { sha: string; paths: string[] }[] = [];
  for (const sha of shas) {
    const paths = (await git(['diff-tree', '--no-commit-id', '--name-only', '-r', sha], { gitDir })).stdout
      .split('\n')
      .filter(Boolean);
    out.push({ sha, paths });
  }
  return out;
}

describe.skipIf(!hasDatabase)('(z), (aa), (ab) route Spec', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('(z) questions park the run, answer resumes it, SPEC.md is the first commit, build, merge', async () => {
    w = await World.create('z');
    const base = (await w.forge.defaultBranch(w.repo)).sha;
    w.script('ask-questions', { triage: SPEC_BRIEF, verify: passingReview(SPEC_BRIEF.acceptance) });
    const { key, runId } = await w.accepted('Write the export spec first');
    expect((await w.item(key)).brief).toMatchObject({ route: 'spec', status: 'accepted' });

    // The spec step asks three questions: the run parks, holding no sandbox.
    await w.tick();
    expect(w.sandbox.of('spec')).toHaveLength(1);
    expect(w.sandbox.of('spec')[0]?.input).toMatchObject({ kind: 'spec', key, route: 'spec', specDir: `specs/${key}` });
    expect(w.sandbox.of('build-or-fix')).toHaveLength(0);
    expect(await w.fakeSandbox.list()).toEqual([]);
    const parked = await w.item(key);
    expect(parked.item.state).toBe('running');
    expect(parked.run).toMatchObject({ id: runId, state: 'waiting', waitKind: 'answer' });
    expect(parked.run?.questions?.map((q) => q.text)).toEqual(['Question 1?', 'Question 2?', 'Question 3?']);
    const rows = (await w.client.needsYou({})).rows;
    expect(rows).toMatchObject([{ kind: 'question', key, runId, count: 3 }]);
    expect(JSON.stringify(rows)).not.toContain('Question 1?');
    // The question text is in no log row (invariant 21).
    expect(JSON.stringify(await w.events()) + w.log.lines.join('\n')).not.toContain('Question 1?');
    // Partial answers are refused; nothing moves.
    await expect(w.personClient().answer({ key, answers: [{ n: 1, text: 'CSV and JSON' }] })).rejects.toMatchObject({
      code: 'invalid-input',
      rule: 'answers-incomplete',
    });

    // Every question at once; the same run is queued again on the same branch.
    const answered = await w.personClient().answer({
      key,
      answers: [
        { n: 1, text: 'CSV and JSON only' },
        { n: 2, recommended: true },
        { n: 3, recommended: true },
      ],
    });
    expect(answered).toEqual({ key, runId, state: 'queued' });
    expect(JSON.stringify(await w.events()) + w.log.lines.join('\n')).not.toContain('CSV and JSON only');

    // The second spec step reads the answers through `get_step_input` only, writes SPEC.md; build follows.
    w.script('write-spec', { triage: SPEC_BRIEF, verify: passingReview(SPEC_BRIEF.acceptance) });
    await w.tick();
    const second = w.sandbox.of('spec')[1];
    expect(second?.input).toMatchObject({
      kind: 'spec',
      answers: [
        { n: 1, question: 'Question 1?', answer: 'CSV and JSON only' },
        { n: 2, question: 'Question 2?', answer: 'Answer 2.' },
        { n: 3, question: 'Question 3?', answer: 'Answer 3.' },
      ],
    });
    const exposed = JSON.stringify([second?.argv, second?.stdin, second?.harnessFiles]);
    expect(exposed).not.toContain('CSV and JSON only');
    const build = w.sandbox.of('build-or-fix');
    expect(build).toHaveLength(1);
    expect(build[0]?.input).toMatchObject({ kind: 'build', key, specPath: specPath(key) });
    const s = await w.item(key);
    expect(s.run).toMatchObject({ id: runId, state: 'waiting', waitKind: 'ci', branch: `factory/${key}-${runId}` });

    // One pull request whose first commit is exactly the spec.
    const pr = await w.pr(key);
    const commits = await commitsOf(w, base, pr.headSha);
    expect(commits.length).toBeGreaterThanOrEqual(2);
    expect(commits[0]?.paths).toEqual([specPath(key)]);
    expect(commits.slice(1).flatMap((c) => c.paths)).not.toContain(specPath(key));
    expect(pr.files).toContain(specPath(key));

    // CI, verify (with the spec path), the owner's approval: merged.
    await w.ci(key, 'success');
    await w.tick();
    expect(w.sandbox.of('verify')[0]?.input).toMatchObject({ kind: 'verify', specPath: specPath(key) });
    await w.review(key, 'approved');
    await w.tick();
    expect((await w.item(key)).item.state).toBe('merged');
    expect((await w.forge.getPR(w.repo, pr.number)).state).toBe('merged');
    const names = (await w.events()).map((e) => e.event);
    expect(names).toContain('run.parked');
    expect(names).toContain('run.answered');
  }, 120_000);

  it('(aa) a changed criterion waits for a new CLI accept; no build step runs before it', async () => {
    w = await World.create('aa');
    const changed = [FAKE_CLAUDE_CRITERION, FAKE_CLAUDE_ADDED_CRITERION];
    w.script('change-criteria', { triage: SPEC_BRIEF, verify: passingReview(changed) });
    const { key, runId } = await w.accepted('Write the export spec first');
    await w.tick();

    const waiting = await w.item(key);
    expect(waiting.run).toMatchObject({ id: runId, state: 'waiting', waitKind: 'accept' });
    expect(waiting.brief).toMatchObject({ version: 2, status: 'draft', acceptance: changed });
    expect(w.sandbox.of('build-or-fix')).toHaveLength(0);
    expect((await w.events()).filter((e) => e.event === 'brief.changed').map((e) => e.data)).toEqual([
      expect.objectContaining({ version: 2 }),
    ]);
    expect((await w.client.needsYou({})).rows).toMatchObject([{ kind: 'brief', key }]);
    // More ticks change nothing: the contract is not accepted.
    await w.tick();
    expect(w.sandbox.of('build-or-fix')).toHaveLength(0);

    // The new version accepted in the CLI's forge session: the same run is queued, then builds.
    w.script('change-criteria', { triage: SPEC_BRIEF, verify: passingReview(changed) });
    const r = await w.accept(key);
    expect(r).toMatchObject({ key, runId, state: 'queued' });
    const accepted = await w.item(key);
    expect(accepted.brief).toMatchObject({ version: 2, status: 'accepted', acceptance: changed });
    await w.tick();
    expect(w.sandbox.of('build-or-fix')).toHaveLength(1);
    expect((await w.item(key)).run).toMatchObject({ id: runId, state: 'waiting', waitKind: 'ci' });
    // The criteria the build works to are the stored, accepted draft's.
    expect(w.sandbox.of('build-or-fix')[0]?.input).toMatchObject({ brief: { acceptance: changed } });
  }, 120_000);

  it('(ab) a parked run expires after 14 days; a Slack answer is masked like a request', async () => {
    w = await World.create('ab');
    w.script('ask-questions', { triage: SPEC_BRIEF });
    const d = await startSlackDoor(w);
    d.slack.take();
    const first = await w.accepted('Write the export spec first');
    const second = await w.accepted('Write the import spec too');
    w.script('ask-questions', { triage: SPEC_BRIEF }, first.key);
    await w.tick();
    w.script('ask-questions', { triage: SPEC_BRIEF }, second.key);
    await w.tick();
    expect((await w.item(first.key)).run).toMatchObject({ state: 'waiting', waitKind: 'answer' });
    expect((await w.item(second.key)).run).toMatchObject({ state: 'waiting', waitKind: 'answer' });

    // Slack: the notice is the key, a count and the command, never the question text.
    const posted = (await d.poll()).join('\n');
    expect(posted).toContain(first.key);
    expect(posted).not.toContain('Question 1?');

    // An answer through Slack carrying a secret reaches the next spec step masked.
    await d.slack.deliver(
      ownerMessage(`answer ${second.key} 1 "use ${SECRET} for the upload" 2 --recommended 3 --recommended`),
    );
    const reply = d.slack.take().join('\n');
    expect(reply).toContain(second.key);
    expect(reply).not.toContain(SECRET);
    expect((await w.item(second.key)).run).toMatchObject({ state: 'queued' });
    w.script('write-spec', { triage: SPEC_BRIEF, verify: passingReview(SPEC_BRIEF.acceptance) }, second.key);
    await w.tick();
    const spec = w.sandbox.of('spec').at(-1);
    const answer = (spec?.input as { answers?: { answer: string }[] } | undefined)?.answers?.[0]?.answer ?? '';
    expect(answer).toContain('use ');
    expect(answer).not.toContain(SECRET);
    expect(JSON.stringify(await w.events()) + w.log.lines.join('\n')).not.toContain(SECRET);
    expect(`${d.slack.history.join('\n')}\n${d.log.lines.join('\n')}`).not.toContain(SECRET);

    // Fourteen days on, the first run's wait ends `expired`.
    w.clock.advance(ANSWER_WAIT_EXPIRY_DAYS * DAY_MS + 60_000);
    await w.tick();
    const expired = await w.item(first.key);
    expect(expired.item.state).toBe('cancelled');
    expect(expired.run).toMatchObject({ state: 'cancelled', reason: 'expired' });
    expect((await w.client.needsYou({})).rows.filter((r) => r.kind === 'question')).toEqual([]);
  }, 120_000);
});
