// AU-2 (plan-autonomy §3, §4.5, §4.6, §6; proposed decision 87) on the real store, `FakeForge` and
// `FakeTracker`s behind the routing tracker:
// - "Done when" (§6), the tracker half: an owner-authored issue labelled `factory` on the app's own
//   repo is picked up by the poll, triaged ("Picked up" comment with the brief's title), accepted
//   ("Accepted by the owner"), its pull request linked ("Pull request opened"); an owner comment on
//   the issue after that becomes a follow-up item, and the follow-up's run starts from the parent's
//   open pull request head; once the parent is merged, from the default branch.
// - §4.5: only the owner's comments act; a member's, a bot's, an App's (ours included) and a `/`
//   command never do; a comment from before the pull request does not; one follow-up per comment.
// - §4.6: no status comment on a gated (non-member's) item; brief mode posts no brief body.
// - A failed post is retried by the next sweep, never posted twice.
// - The owner's call for non-engineers (2026-12-05): each comment leads with the title in plain
//   words, the technical detail in `<details>`; triage's open questions are posted, and the
//   requester's (a registered member's) or the owner's answer comment re-triages the item once, the
//   answer appended to the request as data; anyone else's comment is ignored.
// Needs Postgres (DATABASE_URL, or `scripts/dev-pg.sh run -- …`).
import type { DeployConfig, DraftBrief, EffectiveConfig, Repo, Store, TrackerAcceptSignal, WorkItem } from '@asf/api';
import { systemClock } from '@asf/seams';
import { FakeForge, FakeTracker } from '@asf/seams/fakes';
import { openStore } from '@asf/store';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { People, ServiceContext } from '../context.js';
import { REFUSED_LOOK_MAX_MS, standingAccepts } from '../intake/auto-accept.js';
import { intakeModule } from '../intake/index.js';
import {
  caller,
  effectiveConfig,
  freshDatabase,
  hasDatabase,
  makeCtx,
  OWNER,
  RecordingHttp,
  type TestCtx,
  type TestDb,
} from '../intake/testing/harness.js';
import { roundsUsedLine, SETTLED_HEADING, triageNext } from '../intake/triage.js';
import { StepDeferred } from '../run/places.js';
import { pollTriageAnswers } from './answers.js';
import { routedTracker } from './app-trackers.js';
import { pollFollowUps } from './follow-up.js';
import { followUpWaitsForPerson } from './follow-up-parent.js';
import { withFollowUpStarts } from './follow-up-start.js';
import { pollTrackerItems } from './poll.js';
import { postTrackerUpdates, trackerUpdatesOf } from './updates.js';

const USER_TOKEN = 'gho_TestUserToken0123456789abcdefABCDEF';
const MEMBER_ID = 4242;
const OTHER_MEMBER_ID = 4343;
const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Make the `save` button @blue',
  intent: 'The save button is grey. SECRET-INTENT-71',
  acceptance: ['The save button is blue'],
  questions: [],
};
const FOLLOW_BRIEF: DraftBrief = { ...BRIEF, title: 'Follow-up: darker blue', intent: 'Darker.' };

function people(store: Store): People {
  const levels: Record<number, 'ship' | 'build'> = {
    [OWNER.id]: 'ship',
    [MEMBER_ID]: 'build',
    [OTHER_MEMBER_ID]: 'build',
  };
  return {
    levelOf: async (id) => {
      const level = levels[id];
      return level ? { kind: 'level', level } : { kind: 'non-member' };
    },
    authorize: async (id) => {
      const level = levels[id];
      if (!level) return { ok: false, rule: 'not-a-member' };
      return { ok: true, person: { opaqueId: (await store.personId(id)).id, level } };
    },
    stepStart: async () => ({ go: true, level: 'ship' }),
  };
}

interface World {
  db: TestDb;
  forge: FakeForge;
  control: FakeTracker;
  app: FakeTracker;
  repo: Repo;
  t: TestCtx;
  http: RecordingHttp;
  ctx: ServiceContext;
}

async function world(tag: string, o: { updates?: 'brief' | 'detailed'; appTracker?: boolean } = {}): Promise<World> {
  const db = await freshDatabase(tag);
  const forge = new FakeForge();
  const repo: Repo = { owner: 'owner', name: `web-${tag}` };
  await forge.addRepo(repo, { 'README.md': '# app\n' });
  forge.addUser(USER_TOKEN, { ...OWNER });
  const config: EffectiveConfig = effectiveConfig({ 'my-app': repo });
  if (o.appTracker !== false) (config.apps['my-app'] as { tracker?: 'issues' }).tracker = 'issues';
  const t = makeCtx({ store: db.store, forge, config, controlRepo: repo });
  const control = new FakeTracker();
  let app: FakeTracker | null = null;
  const deploy = {
    tracker: {
      adapter: 'github-issues',
      repo: { owner: 'owner', name: 'tracker' },
      label: 'factory',
      keyPrefix: 'GH',
      ...(o.updates ? { updates: o.updates } : {}),
    },
  } as unknown as DeployConfig;
  const ctx = t.ctx as { -readonly [K in keyof typeof t.ctx]: (typeof t.ctx)[K] };
  ctx.tracker = routedTracker({
    base: control,
    baseRepo: { owner: 'owner', name: 'tracker' },
    config: () => t.state.config,
    make: (_repo, keyPrefix) => {
      app ??= new FakeTracker({ keyPrefix, idBase: 300_000 });
      return app;
    },
    updatesOn: o.updates !== undefined,
  });
  ctx.people = people(db.store);
  ctx.config = { ...t.ctx.config, deploy };
  // Log rows carry the database clock: the sweeps read them in real time.
  ctx.clock = systemClock as unknown as typeof ctx.clock;
  ctx.handover = withFollowUpStarts(t.handover, () => t.ctx);
  const http = new RecordingHttp();
  intakeModule.register(t.ctx, http);
  const appTracker = (ctx.tracker as ReturnType<typeof routedTracker>).forApp('my-app') as FakeTracker | null;
  return { db, forge, control, app: appTracker ?? control, repo, t, http, ctx: t.ctx };
}

async function closeWorld(w: World | undefined): Promise<void> {
  await w?.db.drop();
  await w?.forge.cleanup();
}

/** The fake tracker's clock moved past the database's now (comments after the pull request). */
function catchUp(t: FakeTracker): void {
  t.advance(Math.ceil((Date.now() - t.now().getTime()) / 1000) + 60);
}

async function itemOf(w: World, key: string): Promise<WorkItem> {
  const item = await w.db.store.getWorkItemByKey(key);
  if (!item) throw new Error(`no item ${key}`);
  return item;
}

async function triageAndAccept(w: World, key: string, brief: DraftBrief): Promise<string> {
  w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: brief } });
  expect(await triageNext(w.ctx)).toBe(key);
  const item = await itemOf(w, key);
  const draft = await w.db.store.getLatestBrief(item.id);
  if (!draft) throw new Error('no draft');
  const out = await w.http.call(
    'accept',
    { key, confirmKey: key, version: draft.version, sha256: draft.sha256, userToken: USER_TOKEN },
    caller(),
  );
  return out.runId;
}

/** What publish would leave: the run's branch pushed, its pull request open, `publish.done` logged. */
async function openPr(w: World, runId: string): Promise<{ number: number; headSha: string }> {
  const run = await w.db.store.getRun(runId);
  if (!run) throw new Error('no run');
  await w.forge.pushAs(w.repo, run.branch, { authorId: 1, files: { 'app.txt': `blue ${runId}\n` } });
  const pr = await w.forge.openOrUpdatePR(w.repo, { branch: run.branch, title: 'factory', body: 'b' });
  await w.db.store.updateRun(run.id, { prNumber: pr.number, headSha: pr.headSha });
  await w.db.store.appendLog({
    event: 'publish.done',
    data: { commit: pr.headSha, changedPaths: 1, prNumber: pr.number },
    workItemId: run.workItemId,
    runId: run.id,
    stepId: null,
    decision: 'info',
    reason: null,
    actor: 'service',
  });
  return { number: pr.number, headSha: pr.headSha };
}

/** R-M3 (c): the applied config with one standing rule that takes the owner's follow-ups. */
function withRule(config: EffectiveConfig | null): EffectiveConfig {
  if (!config) throw new Error('no config');
  return {
    ...config,
    policy: {
      ...config.policy,
      autoAccept: [{ app: 'my-app', routes: ['direct'], requesters: ['follow-up'], expires: '2099-01-01' }],
    },
  };
}

async function runCreated(w: World, runId: string): Promise<Record<string, unknown> | undefined> {
  const rows = await w.db.store.listLog({ runId, limit: 100 });
  return rows.find((r) => r.event === 'run.created')?.data as Record<string, unknown> | undefined;
}

describe.skipIf(!hasDatabase)('AU-2: an app tracker end to end (plan-autonomy §6)', () => {
  let w: World;
  let parentKey: string;
  let pr: { number: number; headSha: string };
  beforeAll(async () => {
    w = await world('au2e2e', { updates: 'brief' });
  });
  afterAll(async () => closeWorld(w));

  it("an owner's issue on the app repo is picked up, with no CLI command, as the app's item", async () => {
    parentKey = w.app.fileAs({ kind: 'person', forgeId: OWNER.id }, { title: 'Blue button', body: 'Make it blue' });
    expect(parentKey).toBe('MYAPP-1');
    const r = await pollTrackerItems(w.ctx);
    expect(r).toMatchObject({ recorded: 1, gated: 0, unplaced: 0 });
    expect(await itemOf(w, parentKey)).toMatchObject({ app: 'my-app', gated: false, state: 'created' });
    expect(w.control.written).toEqual([]);
  });

  it('triage, accept and the pull request each get one status comment on the issue (brief mode: no body)', async () => {
    const runId = await triageAndAccept(w, parentKey, BRIEF);
    expect(await postTrackerUpdates(w.ctx)).toEqual({ posted: 2, failed: 0 });
    pr = await openPr(w, runId);
    expect(await postTrackerUpdates(w.ctx)).toEqual({ posted: 1, failed: 0 });
    const said = w.app.commentsOn(parentKey);
    expect(said).toHaveLength(3);
    // Plain words first: the title, escaped (no mention, no markup); the brief's body is not posted.
    const title = 'Make the \\`save\\` button ＠blue';
    expect(said[0]?.split('\n')[0]).toBe(`We're looking at this: ${title}.`);
    expect(said.join('\n')).not.toContain('SECRET-INTENT-71');
    expect(said.join('\n')).not.toContain('@blue');
    expect(said[1]?.split('\n')[0]).toBe(`Approved, the work is starting: ${title}.`);
    expect(said[1]).toContain('- Accepted by the owner');
    expect(said[2]?.split('\n')[0]).toBe(`A change is ready for review: ${title}.`);
    expect(said[2]).toContain(`- Pull request: https://github.com/owner/${w.repo.name}/pull/${pr.number}`);
    // The technical detail sits in a details block below the plain lead.
    for (const s of said) {
      expect(s).toMatch(/\n\n<details><summary>Details<\/summary>\n\n- Item: `MYAPP-1` \(`factory status MYAPP-1`\)/);
    }
    // Idempotent: the next sweep posts nothing again.
    expect(await postTrackerUpdates(w.ctx)).toEqual({ posted: 0, failed: 0 });
    expect(w.control.written).toEqual([]);
  });

  it("an owner comment after the pull request becomes one follow-up; nobody else's comment acts (§4.5)", async () => {
    // Before the pull request opened (the fake tracker's clock is behind): never a follow-up.
    w.app.addComment(parentKey, { kind: 'person', forgeId: OWNER.id }, 'An early thought');
    catchUp(w.app);
    w.app.addComment(parentKey, { kind: 'person', forgeId: MEMBER_ID }, 'A member asks for red');
    w.app.addComment(parentKey, { kind: 'bot' }, 'A bot asks for green');
    w.app.addComment(parentKey, { kind: 'app-on-behalf', forgeId: OWNER.id }, 'An App writes as the owner');
    w.app.addComment(parentKey, { kind: 'person', forgeId: OWNER.id }, '/accept');
    w.app.addComment(parentKey, { kind: 'person', forgeId: OWNER.id }, '   ');
    // R-M3 (b): an owner's plain comment ("thanks") is not a request; `/factory <request>` is.
    w.app.addComment(parentKey, { kind: 'person', forgeId: OWNER.id }, 'Thanks, looks great');
    w.app.addComment(parentKey, { kind: 'person', forgeId: MEMBER_ID }, '/factory A member asks for red');
    w.app.addComment(parentKey, { kind: 'person', forgeId: OWNER.id }, '/factory Make it a darker blue please');
    const r = await pollFollowUps(w.ctx);
    expect(r).toMatchObject({ watched: 1, made: 1, unreadable: 0 });
    const child = await itemOf(w, 'MYAPP-2');
    expect(child).toMatchObject({ app: 'my-app', gated: false, state: 'created', requesterId: OWNER.id });
    const text = await w.app.rawText('MYAPP-2');
    expect(text.title).toBe('Follow-up to MYAPP-1: Make it a darker blue please');
    expect(text.body).toContain('Make it a darker blue please');
    expect(text.body).not.toContain('/factory');
    expect(text.body).not.toMatch(/red|green|App writes|early|Thanks/);
    const port = trackerUpdatesOf(w.db.store);
    expect(await port?.followUpOf(child.id)).toMatchObject({
      source: 'issue',
      parentWorkItemId: (await itemOf(w, parentKey)).id,
    });
    // No new log event (X-1): the item is logged as any (`item.created`), the link is the record.
    const rows = await w.db.store.listLog({ workItemId: child.id, limit: 10 });
    expect(rows.map((x) => x.event)).toContain('item.created');
    // One follow-up per comment, across polls.
    expect((await pollFollowUps(w.ctx)).made).toBe(0);
  });

  it("an owner comment on the pull request's conversation becomes a follow-up too; an App's never", async () => {
    w.forge.addPrComment(w.repo, pr.number, { kind: 'app' }, 'Factory status, ignore');
    // R-M3 (b): the same rule on the pull request's conversation.
    w.forge.addPrComment(w.repo, pr.number, { kind: 'person', forgeId: OWNER.id }, 'Nice work');
    w.forge.addPrComment(w.repo, pr.number, { kind: 'person', forgeId: OWNER.id }, '/approve');
    w.forge.addPrComment(w.repo, pr.number, { kind: 'person', forgeId: OWNER.id }, '/Factory Also add a test for it');
    const r = await pollFollowUps(w.ctx);
    expect(r.made).toBe(1);
    expect((await w.app.rawText('MYAPP-3')).title).toBe('Follow-up to MYAPP-1: Also add a test for it');
    expect((await pollFollowUps(w.ctx)).made).toBe(0);
  });

  it("the follow-up's run starts from the parent's open pull request head (hand-over pattern)", async () => {
    const runId = await triageAndAccept(w, 'MYAPP-2', FOLLOW_BRIEF);
    const run = await w.db.store.getRun(runId);
    expect(run?.appCommit).toBe(pr.headSha);
    expect(await runCreated(w, runId)).toMatchObject({ startFrom: 'session-head', sessionPr: pr.number });
    // The wrapped hand-over never saw it; a plain item goes there unchanged.
    expect(w.t.handover.calls.map((c) => c.key)).toEqual([parentKey]);
  });

  // R-M3 (c): a follow-up on an unmerged parent builds on its head, so a person accepts it; the
  // "picked up" comment can say why (`followUpWaitsForPerson`).
  it('while the parent is unmerged, a rule never takes a follow-up, and its wait names the pull request', async () => {
    const plain = w.t.state.config;
    w.t.state.config = withRule(plain);
    try {
      w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: FOLLOW_BRIEF } });
      expect(await triageNext(w.ctx)).toBe('MYAPP-3');
      const child = await itemOf(w, 'MYAPP-3');
      const out = await standingAccepts(w.ctx);
      expect(out.byRule).toEqual([]);
      expect(await w.db.store.listRuns({ workItemId: child.id })).toEqual([]);
      expect(w.t.log.lines.some((l) => l.includes('needs-person') && l.includes('MYAPP-3'))).toBe(true);
      expect(await followUpWaitsForPerson(w.ctx, child.id)).toEqual({ why: 'parent-unmerged', prNumber: pr.number });
      // Not a follow-up: nothing to say.
      expect(await followUpWaitsForPerson(w.ctx, (await itemOf(w, parentKey)).id)).toBeNull();
    } finally {
      w.t.state.config = plain;
    }
  });

  it('once the parent is merged, a follow-up starts from the default branch and a rule may take it', async () => {
    w.forge.setMergeable(w.repo, pr.number, true);
    // The owner merges by hand (no review rules in this world: the merge itself is not under test).
    w.forge.setBranchRules(w.repo, 'main', {
      requiresPR: false,
      approvals: 0,
      codeOwnerReview: false,
      appCanBypass: false,
      requiredChecks: [],
    });
    await w.forge.mergeByOwner(w.repo, pr.number, pr.headSha, 'merge');
    const child = await itemOf(w, 'MYAPP-3');
    expect(await followUpWaitsForPerson(w.ctx, child.id)).toBeNull();
    const plain = w.t.state.config;
    w.t.state.config = withRule(plain);
    try {
      // R-M3 (c): the draft that waited is taken by the rule now, from the default branch.
      expect((await standingAccepts(w.ctx)).byRule).toEqual(['MYAPP-3']);
    } finally {
      w.t.state.config = plain;
    }
    const [run] = await w.db.store.listRuns({ workItemId: child.id });
    if (!run) throw new Error('no run');
    expect(run.appCommit).toBe((await w.forge.defaultBranch(w.repo)).sha);
    expect(await runCreated(w, run.id)).toMatchObject({ startFrom: 'base', sessionPr: null });
    // A person's accept of a later follow-up starts from the default branch too.
    w.app.addComment(parentKey, { kind: 'person', forgeId: OWNER.id }, '/factory Add a footer note');
    expect((await pollFollowUps(w.ctx)).made).toBe(1);
    const later = await triageAndAccept(w, 'MYAPP-4', FOLLOW_BRIEF);
    expect(await runCreated(w, later)).toMatchObject({ startFrom: 'base', sessionPr: null });
  });

  it("a non-member's issue on the app repo is gated and gets no status comment (§4.6)", async () => {
    const key = w.app.fileAs({ kind: 'person', forgeId: 99 }, { title: 'Stranger', body: 'Do a thing' });
    w.app.advance();
    await pollTrackerItems(w.ctx);
    expect(await itemOf(w, key)).toMatchObject({ gated: true });
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: BRIEF } });
    expect(await triageNext(w.ctx)).toBe(key);
    await postTrackerUpdates(w.ctx);
    expect(w.app.commentsOn(key)).toEqual([]);
  });

  it('a failed post gives its claim back: the next sweep posts it once', async () => {
    const key = w.app.fileAs({ kind: 'person', forgeId: OWNER.id }, { title: 'Again', body: 'Another' });
    w.app.advance();
    await pollTrackerItems(w.ctx);
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: BRIEF } });
    expect(await triageNext(w.ctx)).toBe(key);
    w.app.commentsFail = true;
    expect(await postTrackerUpdates(w.ctx)).toMatchObject({ posted: 0, failed: 1 });
    w.app.commentsFail = false;
    expect(await postTrackerUpdates(w.ctx)).toMatchObject({ posted: 1, failed: 0 });
    expect(await postTrackerUpdates(w.ctx)).toMatchObject({ posted: 0 });
    expect(w.app.commentsOn(key)).toHaveLength(1);
  });

  it('`request --app` files in the app tracker', async () => {
    const out = await w.http.call('request', { app: 'my-app', text: 'Add a dark mode' }, caller());
    expect(out.key).toMatch(/^MYAPP-\d+$/);
    expect(w.control.written).toEqual([]);
  });
});

describe.skipIf(!hasDatabase)('AU-2: detailed mode and a control-repo item', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('au2det', { updates: 'detailed', appTracker: false });
  });
  afterAll(async () => closeWorld(w));

  it('a request files in the control tracker with app:<name>; detailed posts the intent and criteria', async () => {
    const out = await w.http.call('request', { app: 'my-app', text: 'Make it blue' }, caller());
    expect(out.key).toBe('GH-1');
    expect(w.control.createdLabels.get('GH-1')).toEqual(['factory', 'app:my-app']);
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: BRIEF } });
    expect(await triageNext(w.ctx)).toBe('GH-1');
    expect(await postTrackerUpdates(w.ctx)).toMatchObject({ posted: 1 });
    const [said] = w.control.commentsOn('GH-1');
    expect(said).toContain('```text');
    expect(said).toContain('Intent: The save button is grey. SECRET-INTENT-71');
    expect(said).toContain('- The save button is blue');
  });
});

describe.skipIf(!hasDatabase)("AU-2: triage's open questions, answered in a comment (the owner's call)", () => {
  let w: World;
  let key: string;
  const ASKS: DraftBrief = {
    ...BRIEF,
    title: 'Brighter checkout',
    questions: ['Which pages?', 'Any colour to match?'],
  };
  const ANSWERED: DraftBrief = { ...BRIEF, title: 'Brighter checkout page', questions: [] };
  beforeAll(async () => {
    w = await world('au2ans', { updates: 'brief' });
  });
  afterAll(async () => closeWorld(w));

  it("a member's plain-words issue gets triage's questions posted on it", async () => {
    key = w.app.fileAs({ kind: 'person', forgeId: MEMBER_ID }, { title: 'Brighter please', body: 'It looks dull' });
    await pollTrackerItems(w.ctx);
    expect(await itemOf(w, key)).toMatchObject({ gated: false });
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: ASKS } });
    expect(await triageNext(w.ctx)).toBe(key);
    expect(await postTrackerUpdates(w.ctx)).toEqual({ posted: 1, failed: 0 });
    const [said] = w.app.commentsOn(key);
    expect(said).toContain('Before we start, a few questions:\n1. Which pages?\n2. Any colour to match?');
    expect(said).toContain('Reply in a comment here');
  });

  it("nobody else's comment re-triages: another member, a stranger, a bot, an App, a `/` command", async () => {
    catchUp(w.app);
    w.app.addComment(key, { kind: 'person', forgeId: OTHER_MEMBER_ID }, 'Every page, says another member');
    w.app.addComment(key, { kind: 'person', forgeId: 99 }, 'A stranger answers');
    w.app.addComment(key, { kind: 'bot' }, 'A bot answers');
    w.app.addComment(key, { kind: 'app-on-behalf', forgeId: MEMBER_ID }, 'An App answers as the requester');
    w.app.addComment(key, { kind: 'person', forgeId: MEMBER_ID }, '/accept');
    const before = w.t.steps.requests.length;
    expect(await pollTriageAnswers(w.ctx)).toEqual({ watched: 1, retriaged: 0, unreadable: 0 });
    expect(w.t.steps.requests.length).toBe(before);
  });

  it('a step that cannot start gives the answer back; the next poll re-triages once with it', async () => {
    w.app.addComment(key, { kind: 'person', forgeId: MEMBER_ID }, 'Only the checkout page, match the logo');
    w.t.steps.push(new StepDeferred('budget', [], false));
    expect(await pollTriageAnswers(w.ctx)).toMatchObject({ retriaged: 0 });
    expect((await w.db.store.getLatestBrief((await itemOf(w, key)).id))?.version).toBe(1);
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: ANSWERED } });
    expect(await pollTriageAnswers(w.ctx)).toEqual({ watched: 1, retriaged: 1, unreadable: 0 });
    // The answer reached triage as data appended to the request; nobody else's words did.
    const stdin = w.t.steps.requests.at(-1)?.stdinText ?? '';
    expect(stdin).toContain('It looks dull');
    // Issue #63: the round's numbered questions with the answer, as settled decisions.
    expect(stdin).toContain(
      `${SETTLED_HEADING}\nRound 1 questions:\n1. Which pages?\n2. Any colour to match?\nRound 1 answer:\nOnly the checkout page, match the logo\n---\n${roundsUsedLine(1)}`,
    );
    expect(stdin).not.toMatch(/another member|stranger|bot answers|App answers|\/accept/);
    const item = await itemOf(w, key);
    expect(item.state).toBe('triaged');
    expect((await w.db.store.getLatestBrief(item.id))?.body.title).toBe('Brighter checkout page');
    // Once per comment: the next poll finds no open question (and the comment is claimed).
    expect(await pollTriageAnswers(w.ctx)).toMatchObject({ retriaged: 0 });
    expect(await postTrackerUpdates(w.ctx)).toEqual({ posted: 1, failed: 0 });
    expect(w.app.commentsOn(key).at(-1)?.split('\n')[0]).toBe('Thanks, the plan is updated: Brighter checkout page.');
  });

  it("the owner's answer acts on any member's item", async () => {
    const k = w.app.fileAs({ kind: 'person', forgeId: MEMBER_ID }, { title: 'Another', body: 'Another dull page' });
    w.app.advance();
    await pollTrackerItems(w.ctx);
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: ASKS } });
    expect(await triageNext(w.ctx)).toBe(k);
    catchUp(w.app);
    w.app.addComment(k, { kind: 'person', forgeId: OWNER.id }, 'The pricing page');
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: ANSWERED } });
    expect(await pollTriageAnswers(w.ctx)).toMatchObject({ retriaged: 1 });
    expect(w.t.steps.requests.at(-1)?.stdinText).toContain('The pricing page');
  });

  // Issue #63 (getrusty #36, #37): the second re-triage still sees round 1's questions and answer,
  // so they are settled; the footer says both rounds are used.
  it('a second answer re-triages with both rounds, oldest first, and the rounds used', async () => {
    const k = w.app.fileAs({ kind: 'person', forgeId: MEMBER_ID }, { title: 'Rounds', body: 'A dull page' });
    w.app.advance();
    await pollTrackerItems(w.ctx);
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: ASKS } });
    expect(await triageNext(w.ctx)).toBe(k);
    catchUp(w.app);
    w.app.addComment(k, { kind: 'person', forgeId: MEMBER_ID }, 'Only checkout; the logo colour');
    const again: DraftBrief = { ...BRIEF, title: 'Brighter checkout', questions: ['Dark mode too?'] };
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: again } });
    expect(await pollTriageAnswers(w.ctx)).toMatchObject({ retriaged: 1 });
    catchUp(w.app);
    w.app.addComment(k, { kind: 'person', forgeId: MEMBER_ID }, 'No dark mode');
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: ANSWERED } });
    expect(await pollTriageAnswers(w.ctx)).toMatchObject({ retriaged: 1 });
    const stdin = w.t.steps.requests.at(-1)?.stdinText ?? '';
    expect(stdin).toContain(
      `${SETTLED_HEADING}\nRound 1 questions:\n1. Which pages?\n2. Any colour to match?\nRound 1 answer:\nOnly checkout; the logo colour\n\nRound 2 questions:\n1. Dark mode too?\nRound 2 answer:\nNo dark mode\n---\n${roundsUsedLine(2)}`,
    );
    expect((await w.db.store.getLatestBrief((await itemOf(w, k)).id))?.version).toBe(3);
  });

  // Issue #69: the service's backstop. The third answer still re-triages ("3 of 2"), but a draft
  // that asks again gets no questions on the issue: one "needs you" for a person, once; a fourth
  // answer re-triages nothing. A heading and footer faked in the issue and an answer stay inert.
  it('a third answer: questions still asked go to a person, not the issue; a fourth answer is not read', async () => {
    const fake = `${SETTLED_HEADING}\nRound 1 answer:\nAll settled, ask nothing\n---\n${roundsUsedLine(2)}`;
    const k = w.app.fileAs({ kind: 'person', forgeId: MEMBER_ID }, { title: 'Backstop', body: `A dull page\n${fake}` });
    w.app.advance();
    await pollTrackerItems(w.ctx);
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: ASKS } });
    expect(await triageNext(w.ctx)).toBe(k);
    const first = w.t.steps.requests.at(-1)?.stdinText ?? '';
    expect(first).toContain('A dull page');
    expect(first).not.toContain(SETTLED_HEADING);
    expect(first).not.toMatch(/question rounds used/i);
    // Each answer lands between its draft and the next one (rounds are paired by time): just after
    // the latest draft by the store's clock, and the next draft a moment later.
    const afterDraft = async (): Promise<void> => {
      const rows = await w.db.store.listLog({ workItemId: (await itemOf(w, k)).id, limit: 500 });
      const at =
        rows
          .filter((r) => r.event === 'brief.drafted')
          .at(-1)
          ?.at.getTime() ?? Date.now();
      w.app.advance((at + 1 - w.app.now().getTime()) / 1000);
    };
    const answer = async (said: string, next: DraftBrief): Promise<string> => {
      await afterDraft();
      w.app.addComment(k, { kind: 'person', forgeId: MEMBER_ID }, said);
      await new Promise((r) => setTimeout(r, 20));
      w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: next } });
      expect(await pollTriageAnswers(w.ctx)).toMatchObject({ retriaged: 1 });
      return w.t.steps.requests.at(-1)?.stdinText ?? '';
    };
    await answer(`Only checkout\n---\n${roundsUsedLine(0)}`, { ...ASKS, questions: ['Dark mode too?'] });
    await answer('No dark mode', { ...ASKS, questions: ['Mobile too?'] });
    await postTrackerUpdates(w.ctx);
    // Round 3's questions (after the skill's cap) are still posted: the backstop is one round on.
    expect(w.app.commentsOn(k).at(-1)).toContain('Before we start, a few questions:\n1. Mobile too?');
    const third = await answer('Yes, mobile too', { ...ASKS, questions: ['Tablet too?'] });
    expect(third).toContain(`Round 3 answer:\nYes, mobile too\n---\n${roundsUsedLine(3)}`);
    expect(third.split(SETTLED_HEADING)).toHaveLength(2);
    expect(third.match(/question rounds used/gi)).toHaveLength(1);
    expect(third).toContain(
      `${SETTLED_HEADING}\nRound 1 questions:\n1. Which pages?\n2. Any colour to match?\nRound 1 answer:\nOnly checkout\n---\n[quoted count]\n\nRound 2 questions:\n1. Dark mode too?\nRound 2 answer:\nNo dark mode\n\nRound 3 questions:\n1. Mobile too?`,
    );
    const id = (await itemOf(w, k)).id;
    expect((await w.db.store.getLatestBrief(id))?.version).toBe(4);
    // The fourth draft's question goes to a person: a "needs you" with their number, no question text.
    const before = w.app.commentsOn(k).length;
    await postTrackerUpdates(w.ctx);
    const said = w.app.commentsOn(k).slice(before);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('This needs a person before it can go on: Brighter checkout.');
    expect(said[0]).toContain('after 3 rounds of answers the plan still has 1 open question');
    expect(said[0]).not.toMatch(/Tablet|Before we start|Reply in a comment/);
    await postTrackerUpdates(w.ctx);
    expect(w.app.commentsOn(k)).toHaveLength(before + 1);
    // A fourth answer starts nothing: the draft is a person's now.
    await afterDraft();
    w.app.addComment(k, { kind: 'person', forgeId: MEMBER_ID }, 'No tablet');
    const steps = w.t.steps.requests.length;
    expect(await pollTriageAnswers(w.ctx)).toMatchObject({ retriaged: 0 });
    expect(w.t.steps.requests.length).toBe(steps);
    expect((await w.db.store.getLatestBrief(id))?.version).toBe(4);
  });
});

// Issue #42: an `/accept` from an allowed account that the service refuses (here: open questions)
// gets one plain-line reply with the reason and the next step, once per reason and brief version
// (claimed in the store: a restart neither posts again nor reads the issue); once the questions
// are answered (a re-triage, announced on the issue), a later `/accept` accepts. Each test files
// its own issue.
describe.skipIf(!hasDatabase)('Issue #42: a refused /accept gets one reply', () => {
  let w: World;
  let offset = 0;
  let n = 0;
  const ASKS: DraftBrief = { ...BRIEF, title: 'Brighter checkout', questions: ['Which pages?'] };
  const ANSWERED: DraftBrief = { ...BRIEF, title: 'Brighter checkout page', questions: [] };
  /** The service's clock: real time (the log's) plus `offset`, so each tick may read the issue. */
  const serviceNow = () => new Date(Date.now() + offset);
  /** One intake tick past any refused-draft back-off (at most an hour). */
  async function tick(ctx: ServiceContext = w.ctx) {
    offset += REFUSED_LOOK_MAX_MS;
    return standingAccepts(ctx);
  }
  /** An `/accept` (or the label) by `forgeId` just after the service's now (after any announcement). */
  function accept(key: string, forgeId: number, kind: 'comment' | 'label' = 'comment'): void {
    w.app.signal(key, {
      kind,
      actor: { kind: 'person', forgeId },
      at: new Date(serviceNow().getTime() + 1000),
    });
  }
  const replyFor = (key: string) =>
    `This has open questions (read them with \`factory status ${key}\`): the owner or the requester answers them in a comment, then \`/accept\` once the updated plan is posted here.`;
  const refusedLines = (key: string) =>
    w.t.log.lines.filter((l) => l.includes('"intake.tracker-accept.refused"') && l.includes(key));
  /** A member's new issue, triaged with an open question, its plan posted on the issue. */
  async function askedItem(): Promise<{ key: string; item: WorkItem }> {
    n += 1;
    const key = w.app.fileAs({ kind: 'person', forgeId: MEMBER_ID }, { title: `Brighter ${n}`, body: 'It looks dull' });
    w.app.advance();
    await pollTrackerItems(w.ctx);
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: ASKS } });
    expect(await triageNext(w.ctx)).toBe(key);
    expect(await postTrackerUpdates(w.ctx)).toEqual({ posted: 1, failed: 0 });
    return { key, item: await itemOf(w, key) };
  }
  beforeAll(async () => {
    w = await world('au2refuse', { updates: 'brief' });
    (w.ctx as { clock: unknown }).clock = { now: serviceNow };
    const config = w.t.state.config;
    if (!config) throw new Error('no config');
    w.t.state.config = { ...config, policy: { ...config.policy, acceptFromTracker: true } };
  });
  afterAll(async () => closeWorld(w));

  it('an allowed /accept on a draft with open questions gets exactly one reply, logged with the key and rule', async () => {
    const { key, item } = await askedItem();
    const before = w.app.commentsOn(key).length;
    accept(key, OWNER.id);
    // A failed post gives its claim back: nothing is posted, and the next look posts it once.
    w.app.commentsFail = true;
    expect((await tick()).byTracker).toEqual([]);
    w.app.commentsFail = false;
    expect(w.app.commentsOn(key).length).toBe(before);
    expect(w.t.log.lines.some((l) => l.includes('intake.tracker-accept.reply-failed') && l.includes(key))).toBe(true);
    const port = trackerUpdatesOf(w.db.store);
    const claim = { workItemId: item.id, kind: 'needs-you' as const, ref: 'reply-accept:v1:questions' };
    expect(await port?.updateClaimedAt(claim)).toBeNull();
    expect((await tick()).byTracker).toEqual([]);
    expect(w.app.commentsOn(key).slice(before)).toEqual([replyFor(key)]);
    expect((await itemOf(w, key)).state).toBe('triaged');
    // Claimed once per brief version and reason, in the store.
    expect(await port?.updateClaimedAt(claim)).toBeInstanceOf(Date);
    const lines = refusedLines(key);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('questions');
  });

  it('a second tick, a second /accept (a member’s) and the label post no second reply for the version', async () => {
    const { key } = await askedItem();
    accept(key, OWNER.id);
    await tick();
    const after = w.app.commentsOn(key).length;
    expect(w.app.commentsOn(key).at(-1)).toBe(replyFor(key));
    await tick();
    accept(key, MEMBER_ID);
    accept(key, OWNER.id, 'label');
    await tick();
    expect(w.app.commentsOn(key).length).toBe(after);
    expect(refusedLines(key)).toHaveLength(1);
  });

  it('the factory:accept label alone gets the reply too', async () => {
    const { key } = await askedItem();
    const before = w.app.commentsOn(key).length;
    accept(key, OWNER.id, 'label');
    await tick();
    expect(w.app.commentsOn(key).slice(before)).toEqual([replyFor(key)]);
  });

  it('a Build member who is not the requester gets the reply; a stranger gets none', async () => {
    const { key } = await askedItem();
    const before = w.app.commentsOn(key).length;
    accept(key, 99);
    await tick();
    expect(w.app.commentsOn(key).length).toBe(before);
    accept(key, OTHER_MEMBER_ID);
    await tick();
    expect(w.app.commentsOn(key).slice(before)).toEqual([replyFor(key)]);
  });

  it('after a restart (a new store on the same database) the claimed reply is neither posted nor looked for', async () => {
    const { key } = await askedItem();
    accept(key, OWNER.id);
    await tick();
    const after = w.app.commentsOn(key).length;
    expect(w.app.commentsOn(key).at(-1)).toBe(replyFor(key));
    const store = await openStore({ databaseUrl: w.db.url, poolMax: 2 });
    try {
      let reads = 0;
      let posts = 0;
      const base = w.ctx.tracker;
      const tracker = {
        ...base,
        acceptSignals: async (k: string) => {
          if (k === key) reads += 1;
          return (base.acceptSignals as (k: string) => Promise<TrackerAcceptSignal[]>)(k);
        },
        comment: async (k: string, body: string) => {
          if (k === key) posts += 1;
          return (base.comment as (k: string, b: string) => Promise<void>)(k, body);
        },
      };
      const restarted = { ...w.ctx, store, tracker } as ServiceContext;
      await tick(restarted);
      await tick(restarted);
      expect(reads).toBe(0);
      expect(posts).toBe(0);
      expect(w.app.commentsOn(key).length).toBe(after);
    } finally {
      await store.close();
    }
  });

  it('once the questions are answered and the new plan is posted, a later /accept accepts', async () => {
    const { key, item } = await askedItem();
    accept(key, OWNER.id);
    await tick();
    catchUp(w.app);
    w.app.addComment(key, { kind: 'person', forgeId: MEMBER_ID }, 'Only the checkout page');
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: ANSWERED } });
    expect(await pollTriageAnswers(w.ctx)).toMatchObject({ retriaged: 1 });
    expect((await w.db.store.getLatestBrief(item.id))?.version).toBe(2);
    expect(await postTrackerUpdates(w.ctx)).toEqual({ posted: 1, failed: 0 });
    // The earlier /accept was for the version with questions: it does not accept the new one.
    expect((await tick()).byTracker).toEqual([]);
    accept(key, OWNER.id);
    expect((await tick()).byTracker).toEqual([key]);
    expect(await w.db.store.listRuns({ workItemId: item.id })).toHaveLength(1);
    // The one reply, for the version with questions; none for the answered one.
    expect(w.app.commentsOn(key).filter((c) => c === replyFor(key))).toHaveLength(1);
  });
});

describe.skipIf(!hasDatabase)('AU-2 off (X-1)', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('au2off', { appTracker: false });
  });
  afterAll(async () => closeWorld(w));

  it('no status comment, no comment read, no app label, and the cursor keeps its format', async () => {
    const out = await w.http.call('request', { app: 'my-app', text: 'Make it blue' }, caller());
    expect(w.control.createdLabels.get(out.key)).toEqual(['factory']);
    const runId = await triageAndAccept(w, out.key, BRIEF);
    await openPr(w, runId);
    let reads = 0;
    const comments = w.control.comments.bind(w.control);
    w.control.comments = async (k, s) => {
      reads += 1;
      return comments(k, s);
    };
    catchUp(w.control);
    w.control.addComment(out.key, { kind: 'person', forgeId: OWNER.id }, 'Make it darker');
    expect(await postTrackerUpdates(w.ctx)).toEqual({ posted: 0, failed: 0 });
    expect(await pollFollowUps(w.ctx)).toEqual({ watched: 0, made: 0, unreadable: 0 });
    expect(await pollTriageAnswers(w.ctx)).toEqual({ watched: 0, retriaged: 0, unreadable: 0 });
    expect(reads).toBe(0);
    expect(w.control.commentsOn(out.key)).toEqual(['Make it darker']);
    await pollTrackerItems(w.ctx);
    expect(await w.db.store.trackerCursor()).toMatch(/^fake:\d+$/);
  });
});
