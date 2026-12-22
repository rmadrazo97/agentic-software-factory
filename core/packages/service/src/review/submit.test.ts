// Reviews from the console (spec SA/RV §5.3, RV-7): `approve` and `requestChanges` on the real store
// and FakeForge. One test per step of §5.3, in order; agent and remote callers; the nonce of another
// person, another head, used twice; adopt after a simulated crash; switch off and on; a console
// approval merges as a github.com one would, and a request for changes starts one fix with the note;
// neither token nor the note is in any log row, any table or any service log line.
import {
  type ApproveInput,
  HTTP_ACTION_NAMES,
  OPTIONAL_ACTIONS,
  type RequestChangesInput,
  ReviewSubmitOutputSchema,
  type RunLogEntry,
  USER_TOKEN_HEADER,
  type VerifiedUser,
} from '@asf/api';
import type { BranchRules } from '@asf/seams';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTION_OWNERS, type Caller, type ServiceContext } from '../context.js';
import { createHttpApi, type HttpApi } from '../http.js';
import { decisionNoncesOf } from '../intake/decision-nonce.js';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import { createReviewSubmit, noteHasSecret, REVIEW_SUBMIT_LIMIT, type ReviewSubmitDeps } from './submit.js';
import { effectiveConfig, type Harness, makeHarness, reviewBrief, STEP_REPORT, waitingRun } from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';

const d = baseUrl ? describe : describe.skip;

// Planted markers: neither may appear in a log row, a table, a service log line or an error.
const MARK = 'Zq7RvSevenMarker';
const OWNER_TOKEN = `ghu_owner${MARK}user0000000000000000000`;
const OWNER_REVIEW = `ghu_owner${MARK}review00000000000000000`;
const NOTE = `Please rename the flag; ${MARK} note.`;

const WRITER: VerifiedUser = { login: 'wren-writer', id: 4242 };
const READER: VerifiedUser = { login: 'rhea-reader', id: 5151 };
const STRANGER: VerifiedUser = { login: 'sam-stranger', id: 7777 };
const tokenOf = (u: VerifiedUser) => `ghu_user${u.id}${MARK}`;
const reviewTokenOf = (u: VerifiedUser) => `ghu_review${u.id}${MARK}`;

const SLUG = 'factory-reviews-octo';
const DEPS: ReviewSubmitDeps = { reviewApp: () => ({ clientId: 'Iv1.reviewapp', slug: SLUG }) };
const NO_REVIEW: BranchRules = {
  requiresPR: true,
  approvals: 0,
  codeOwnerReview: false,
  appCanBypass: false,
  requiredChecks: [],
};

describe('noteHasSecret (D2: refuse, never mask and send)', () => {
  it('only the masker rules count, not its folding', () => {
    for (const plain of [
      'Rename the flag, please.',
      'no-break\u00a0space here',
      'a ligature: ﬁle',
      'warning ⚠️ and “quotes” … done',
      'full width ＡＢＣ',
      'zero\u200bwidth space',
      'see #12 and step 3',
    ]) {
      // The fold this module mirrors is the masker's: on rule-free text nothing is a secret.
      expect(noteHasSecret(plain)).toBe(false);
    }
    expect(noteHasSecret(`use ghp_${'a'.repeat(36)} here`)).toBe(true);
    // A token split by a zero-width character is still one.
    expect(noteHasSecret(`use ghp_${'a'.repeat(18)}\u200b${'a'.repeat(18)} here`)).toBe(true);
    expect(noteHasSecret('write to someone@example.com')).toBe(true);
    expect(noteHasSecret('-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----')).toBe(true);
  });
});

d('RV-7: approve and requestChanges', { timeout: 20_000 }, () => {
  let db: TestDb;
  let h: Harness;
  let mem: PollerMemory;
  let owner: VerifiedUser;
  let handlers: ReturnType<typeof createReviewSubmit>;
  let lines: string[];
  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });

  beforeAll(async () => {
    db = await freshDatabase('reviewsubmit');
  });
  afterAll(async () => {
    await db?.drop();
  });
  beforeEach(async () => {
    h = await makeHarness(db.store);
    mem = newPollerMemory();
    owner = { login: h.forge.owner.login, id: h.forge.owner.id };
    lines = [];
    const keep =
      (level: string) =>
      (event: string, fields?: Record<string, unknown>): void =>
        void lines.push(`${level} ${event} ${JSON.stringify(fields ?? {})}`);
    (h.ctx as { log: ServiceContext['log'] }).log = { info: keep('info'), warn: keep('warn'), error: keep('error') };
    h.forge.addUser(OWNER_TOKEN, owner);
    h.forge.addReviewUser(OWNER_REVIEW, owner);
    for (const u of [WRITER, READER, STRANGER]) {
      h.forge.addUser(tokenOf(u), u);
      h.forge.addReviewUser(reviewTokenOf(u), u);
    }
    h.forge.setPermission(h.repo, WRITER.id, 'write');
    h.forge.setPermission(h.repo, READER.id, 'read');
    handlers = createReviewSubmit(h.ctx, DEPS);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service').catch(() => undefined);
    }
    await h.forge.cleanup();
  });

  function policy(over: Parameters<typeof effectiveConfig>[2]) {
    const current = h.config.current;
    if (!current) throw new Error('no config');
    h.config.current = effectiveConfig(h.repo, current.commit, { ...current.policy, ...over });
  }
  function switchOn() {
    policy({ access: { fromGitHub: true } });
    h.forge.mergeGuard = false;
  }
  const consoleCaller = (): Caller => ({
    door: 'console',
    owner: { ...h.forge.owner },
    actor: `owner:${h.forge.owner.id}@console`,
  });

  /** A run in its review wait: checks green, verified. */
  async function inReview(opts: { requester?: string } = {}) {
    const w = await waitingRun(h, opts);
    h.forge.setBranchRules(h.repo, 'main', NO_REVIEW);
    h.forge.setCheck(h.repo, w.run.headSha as string, 'ci/test', 'success');
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect((await db.store.getRun(w.run.id))?.waitKind).toBe('review');
    return { ...w, head: w.run.headSha as string, n: w.run.prNumber as number };
  }

  /** A fresh nonce as `status { key }` on the console gives one: bound to the key, the head and the person. */
  function nonce(key: string, head: string | null, person: number | null): string {
    return decisionNoncesOf(h.ctx).issue(
      { key, version: null, sha256: null, door: 'console', head },
      h.ctx.clock.now(),
      person,
    );
  }
  function approveInput(key: string, head: string, who: VerifiedUser, more: Partial<ApproveInput> = {}): ApproveInput {
    const isOwner = who.id === owner.id;
    return {
      key,
      headSha: head,
      nonce: nonce(key, head, who.id),
      userToken: isOwner ? OWNER_TOKEN : tokenOf(who),
      reviewToken: isOwner ? OWNER_REVIEW : reviewTokenOf(who),
      ...more,
    };
  }
  const changesInput = (
    key: string,
    head: string,
    who: VerifiedUser,
    more: Partial<RequestChangesInput> = {},
  ): RequestChangesInput => ({ ...approveInput(key, head, who), note: NOTE, ...more });

  async function refusedWith(p: Promise<unknown>, rule: string | null, code?: string): Promise<void> {
    const e = await p.then(
      () => new Error('not refused'),
      (x: unknown) => x,
    );
    expect(e).toMatchObject({ ...(rule !== null ? { rule } : {}), ...(code ? { code } : {}) });
  }
  async function refusals(workItemId: string | null = null): Promise<RunLogEntry[]> {
    const all = await db.store.listLog(workItemId ? { workItemId } : { limit: 1000 });
    return all.filter((r) => r.event === 'decision.refused');
  }
  async function lastRefusal(): Promise<RunLogEntry | undefined> {
    return (await refusals()).at(-1);
  }

  describe('step by step (switch off unless said)', () => {
    it('1. door: another door, a run token, an agent shell or a remote caller is refused, nothing read', async () => {
      const { item, head } = await inReview();
      const tries: Caller[] = [
        { ...consoleCaller(), door: 'cli', actor: `owner:${owner.id}@cli` },
        { ...consoleCaller(), sessionUserId: owner.id },
        { ...consoleCaller(), agentShell: true },
        { ...consoleCaller(), remote: true },
      ];
      for (const c of tries) {
        await refusedWith(handlers.approve(approveInput(item.key, head, owner), c), 'door', 'forbidden');
      }
      expect(h.forge.verifyCalls).toBe(0);
      expect(h.forge.reviewSubmitCalls).toBe(0);
      const rows = await refusals(item.id);
      expect(rows.map((r) => r.data)).toEqual([
        { action: 'approve', check: 'door', unverified: true, door: 'cli' },
        { action: 'approve', check: 'door', unverified: true, door: 'console' },
        { action: 'approve', check: 'door', unverified: true, door: 'console' },
        { action: 'approve', check: 'door', unverified: true, door: 'console' },
      ]);
      expect(rows.every((r) => r.actor === 'service')).toBe(true);
    });

    it('2. door-off: console not in decisionDoors', async () => {
      const { item, head } = await inReview();
      policy({ decisionDoors: ['cli'] });
      await refusedWith(
        handlers.approve(approveInput(item.key, head, owner), consoleCaller()),
        'door-off',
        'forbidden',
      );
      expect(h.forge.verifyCalls).toBe(0);
      expect((await lastRefusal())?.data).toEqual({
        action: 'approve',
        check: 'door-off',
        unverified: true,
        door: 'console',
      });
    });

    it('3. a note with a likely secret is refused note-secret and never sent; a plain note passes', async () => {
      const { item, head } = await inReview();
      const secret = `ghp_${'s'.repeat(36)}`;
      await refusedWith(
        handlers.requestChanges(changesInput(item.key, head, owner, { note: `try ${secret}` }), consoleCaller()),
        'note-secret',
        'refused',
      );
      expect(h.forge.verifyCalls).toBe(0);
      expect(h.forge.reviewSubmitCalls).toBe(0);
      const row = await lastRefusal();
      expect(row?.data).toEqual({
        action: 'requestChanges',
        check: 'note-unredacted',
        unverified: true,
        door: 'console',
      });
      expect(JSON.stringify(row)).not.toContain(secret);
    });

    it('4. bad-token: the identity token is checked before the nonce, which stays unspent', async () => {
      const { item, head } = await inReview();
      const input = approveInput(item.key, head, owner);
      await refusedWith(
        handlers.approve({ ...input, userToken: 'ghu_nobody' }, consoleCaller()),
        'bad-token',
        'refused',
      );
      // A review token is never an identity token.
      await refusedWith(handlers.approve({ ...input, userToken: OWNER_REVIEW }, consoleCaller()), 'bad-token');
      expect((await lastRefusal())?.actor).toBe('service');
      // The same nonce still works: nothing before the person spends it.
      const out = ReviewSubmitOutputSchema.parse(await handlers.approve(input, consoleCaller()));
      expect(out).toMatchObject({ state: 'approved', headSha: head, adopted: false });
    });

    it("5. bad-nonce: another person's, another head's, another item's, none, or used twice", async () => {
      const { item, head } = await inReview();
      const other = 'f'.repeat(40);
      const cases: string[] = [
        nonce(item.key, head, WRITER.id),
        nonce(item.key, other, owner.id),
        nonce(item.key, null, owner.id),
        nonce('GH-99999', head, owner.id),
        'A'.repeat(43),
      ];
      for (const n of cases) {
        await refusedWith(
          handlers.approve(approveInput(item.key, head, owner, { nonce: n }), consoleCaller()),
          'bad-nonce',
        );
      }
      const once = approveInput(item.key, head, owner);
      await handlers.approve(once, consoleCaller());
      await refusedWith(handlers.approve(once, consoleCaller()), 'bad-nonce');
      // The owner's own row (owner:<id>@console), never an opaque ID made for it.
      const last = await lastRefusal();
      expect(last).toMatchObject({
        actor: `owner:${owner.id}@console`,
        data: { action: 'approve', check: 'bad-nonce' },
      });
      expect(h.forge.submittedReviews).toHaveLength(1);
    });

    it('6. not-in-review: no run waiting with a pull request', async () => {
      const { run, item, head } = await inReview();
      await h.control.kill(run.id, 'killed', 'service');
      await refusedWith(
        handlers.approve(approveInput(item.key, head, owner), consoleCaller()),
        'not-in-review',
        'conflict',
      );
      expect((await lastRefusal())?.data).toEqual({ action: 'approve', check: 'not-waiting' });
      expect(h.forge.reviewSubmitCalls).toBe(0);
    });

    it('7. switch off: only the configured owner; a writer is not-owner and no role is read', async () => {
      const permission = vi.spyOn(h.forge, 'permission');
      const { item, head } = await inReview();
      await refusedWith(
        handlers.approve(approveInput(item.key, head, WRITER), consoleCaller()),
        'not-owner',
        'refused',
      );
      expect(await lastRefusal()).toMatchObject({
        actor: 'service',
        data: { action: 'approve', check: 'not-owner', door: 'console' },
      });
      await handlers.approve(approveInput(item.key, head, owner), consoleCaller());
      expect(permission).not.toHaveBeenCalled();
    });

    it('7. switch on: the live role; read and none are refused with the access field, a stranger is no opaque ID', async () => {
      switchOn();
      const { item, head } = await inReview();
      await refusedWith(handlers.approve(approveInput(item.key, head, READER), consoleCaller()), 'role-too-low');
      expect(await lastRefusal()).toMatchObject({
        actor: 'service',
        data: {
          action: 'approve',
          check: 'not-owner',
          door: 'console',
          access: { scope: 'app', app: item.app, role: 'read', source: 'repo-role' },
        },
      });
      await refusedWith(handlers.requestChanges(changesInput(item.key, head, STRANGER), consoleCaller()), 'role-none');
      expect((await lastRefusal())?.actor).toBe('service');
      // GitHub down for the role read: role-unreadable.
      vi.spyOn(h.forge, 'permission').mockRejectedValueOnce(new Error('down'));
      await refusedWith(handlers.approve(approveInput(item.key, head, WRITER), consoleCaller()), 'role-unreadable');
    });

    it('8. self-review: the writer who asked cannot approve (they can request changes); an admin can', async () => {
      switchOn();
      const writerId = (await db.store.personId(WRITER.id)).id;
      const { item, head } = await inReview({ requester: writerId });
      await refusedWith(handlers.approve(approveInput(item.key, head, WRITER), consoleCaller()), 'self-review');
      expect(await lastRefusal()).toMatchObject({
        actor: `person:${writerId}@console`,
        data: { action: 'approve', check: 'self-review', access: { role: 'write' } },
      });
      const out = await handlers.requestChanges(changesInput(item.key, head, WRITER), consoleCaller());
      expect(out.state).toBe('changes_requested');
      // An admin who asked approves their own (a one-person install works).
      await h.control.kill((await db.store.getActiveRun(item.id))?.id as string, 'killed', 'service');
      const mine = await inReview();
      expect((await handlers.approve(approveInput(mine.item.key, mine.head, owner), consoleCaller())).state).toBe(
        'approved',
      );
    });

    it('8. self-review: an asker the store cannot name means admin only', async () => {
      switchOn();
      const askerId = (await db.store.personId(STRANGER.id)).id;
      const { item, head } = await inReview({ requester: askerId });
      vi.spyOn(h.ctx.store, 'forgeIdOf').mockResolvedValue(null);
      await refusedWith(handlers.approve(approveInput(item.key, head, WRITER), consoleCaller()), 'self-review');
      expect(h.forge.reviewSubmitCalls).toBe(0);
      expect((await handlers.approve(approveInput(item.key, head, owner), consoleCaller())).state).toBe('approved');
    });

    it("7. role-owner-only: an item with no recorded asker is the owner's alone", async () => {
      switchOn();
      const { item, head } = await inReview();
      const read = h.ctx.store.getWorkItemByKey.bind(h.ctx.store);
      vi.spyOn(h.ctx.store, 'getWorkItemByKey').mockImplementation(async (key) => {
        const it = await read(key);
        return it ? { ...it, requesterId: null } : it;
      });
      await refusedWith(handlers.approve(approveInput(item.key, head, WRITER), consoleCaller()), 'role-owner-only');
      expect((await lastRefusal())?.data).toMatchObject({ action: 'approve', check: 'not-owner' });
      expect(h.forge.reviewSubmitCalls).toBe(0);
    });

    it('9. head-moved: the card showed another head, or the branch moved on GitHub', async () => {
      const { item, head, run } = await inReview();
      const old = 'e'.repeat(40);
      await refusedWith(
        handlers.approve(
          approveInput(item.key, old, owner, { nonce: nonce(item.key, old, owner.id) }),
          consoleCaller(),
        ),
        'head-moved',
        'conflict',
      );
      // A push GitHub has, which the run has not seen yet.
      const pushed = await h.forge.pushAs(h.repo, run.branch, {
        authorId: h.forge.appId,
        files: { 'src/export.ts': 'export const x = 3;\n' },
      });
      const e = await handlers.approve(approveInput(item.key, head, owner), consoleCaller()).catch((x: unknown) => x);
      expect(e).toMatchObject({ rule: 'head-moved' });
      expect((e as Error).message).toContain(pushed);
      expect((await lastRefusal())?.data).toEqual({ action: 'approve', check: 'head-moved' });
      expect(h.forge.reviewSubmitCalls).toBe(0);
    });

    it("10. review-token: another person's review token, an identity token, or an unknown one", async () => {
      const { item, head } = await inReview();
      for (const reviewToken of [reviewTokenOf(WRITER), OWNER_TOKEN, 'ghu_nothing']) {
        await refusedWith(
          handlers.approve(approveInput(item.key, head, owner, { reviewToken }), consoleCaller()),
          'review-token',
        );
      }
      expect(await lastRefusal()).toMatchObject({
        actor: `owner:${owner.id}@console`,
        data: { action: 'approve', check: 'review-token' },
      });
      expect(h.forge.reviewSubmitCalls).toBe(0);
    });

    it('11. adopt: the latest review of the person on this head is used (a retry after a crash)', async () => {
      const { item, head, n } = await inReview();
      // A crash after GitHub took the review and before the log row: the review is on GitHub.
      const done = h.forge.addReview(h.repo, n, { authorId: owner.id, state: 'approved', commitSha: head });
      const out = ReviewSubmitOutputSchema.parse(
        await handlers.approve(approveInput(item.key, head, owner), consoleCaller()),
      );
      expect(out).toMatchObject({ reviewId: done.id, adopted: true, state: 'approved' });
      expect(out.url).toBe(`https://github.com/${h.repo.owner}/${h.repo.name}/pull/${n}#pullrequestreview-${done.id}`);
      expect(h.forge.reviewSubmitCalls).toBe(0);
      // A second click adopts the same review again: still one review.submitted row for it.
      expect((await handlers.approve(approveInput(item.key, head, owner), consoleCaller())).adopted).toBe(true);
      const submitted = async () =>
        (await db.store.listLog({ workItemId: item.id })).filter((r) => r.event === 'review.submitted');
      expect(await submitted()).toHaveLength(1);
      // A later request for changes is the latest: an approval is then a new one, not the old one adopted.
      h.forge.addReview(h.repo, n, { authorId: owner.id, state: 'changes_requested', commitSha: head, body: 'x' });
      const again = await handlers.approve(approveInput(item.key, head, owner), consoleCaller());
      expect(again.adopted).toBe(false);
      expect(h.forge.reviewSubmitCalls).toBe(1);
      expect(await submitted()).toHaveLength(2);
    });

    it("11. adopt only the person's own review: another author's approval on the head is not theirs", async () => {
      const { item, head, n } = await inReview();
      h.forge.addReview(h.repo, n, { authorId: WRITER.id, state: 'approved', commitSha: head });
      const out = await handlers.approve(approveInput(item.key, head, owner), consoleCaller());
      expect(out.adopted).toBe(false);
      expect(h.forge.reviewSubmitCalls).toBe(1);
    });

    it('11. adopt a request for changes only with the same note', async () => {
      const { item, head, n } = await inReview();
      const done = h.forge.addReview(h.repo, n, {
        authorId: owner.id,
        state: 'changes_requested',
        commitSha: head,
        body: NOTE,
      });
      const same = await handlers.requestChanges(changesInput(item.key, head, owner), consoleCaller());
      expect(same).toMatchObject({ reviewId: done.id, adopted: true });
      const other = await handlers.requestChanges(
        changesInput(item.key, head, owner, { note: 'Also handle --pretty.' }),
        consoleCaller(),
      );
      expect(other.adopted).toBe(false);
      expect(h.forge.submittedReviews.map((r) => r.body)).toEqual(['Also handle --pretty.']);
    });

    it('12. submit: on the head, the note as written; GitHub refusals map to their rules', async () => {
      const { item, head, n } = await inReview();
      await handlers.requestChanges(changesInput(item.key, head, owner), consoleCaller());
      expect(h.forge.submittedReviews).toEqual([
        expect.objectContaining({ n, authorId: owner.id, event: 'REQUEST_CHANGES', commitSha: head, body: NOTE }),
      ]);
      h.forge.refuseReviews(h.repo, 'review-rejected');
      await refusedWith(handlers.approve(approveInput(item.key, head, owner), consoleCaller()), 'review-rejected');
      expect((await lastRefusal())?.data).toEqual({ action: 'approve', check: 'review-rejected' });
      h.forge.refuseReviews(h.repo, 'not-accessible');
      const e = await handlers.approve(approveInput(item.key, head, owner), consoleCaller()).catch((x: unknown) => x);
      expect(e).toMatchObject({ rule: 'review-app-not-installed' });
      expect((e as Error).message).toContain(`https://github.com/apps/${SLUG}/installations/new`);
      expect((await lastRefusal())?.data).toEqual({ action: 'approve', check: 'review-rejected' });
      // An outage is no refusal: no row, try again.
      const before = (await refusals()).length;
      h.forge.refuseReviews(h.repo, 'unavailable');
      await refusedWith(handlers.approve(approveInput(item.key, head, owner), consoleCaller()), null, 'unavailable');
      expect((await refusals()).length).toBe(before);
    });

    it("13. the review.submitted row: the person at the console door; the writer's approval then merges", async () => {
      switchOn();
      const writerSelf = await inReview();
      const out = await handlers.approve(approveInput(writerSelf.item.key, writerSelf.head, WRITER), consoleCaller());
      const rows = (await db.store.listLog({ runId: writerSelf.run.id })).filter((r) => r.event === 'review.submitted');
      const writerId = (await db.store.personId(WRITER.id)).id;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actor: `person:${writerId}@console`,
        workItemId: writerSelf.item.id,
        data: {
          reviewId: out.reviewId,
          state: 'approved',
          headSha: writerSelf.head,
          adopted: false,
          access: { scope: 'app', app: writerSelf.item.app, role: 'write', level: null, source: 'repo-role' },
        },
      });
      // Item 11 counts it as a github.com review: the writer's approval merges.
      expect(out.next).toBe('merges');
      await tick();
      expect(await db.store.getRun(writerSelf.run.id)).toMatchObject({ state: 'done' });
    });

    it('14. next: an approval says what item 11 decides, and the poller then merges as for a github.com review', async () => {
      const { run, item, head } = await inReview();
      const out = await handlers.approve(approveInput(item.key, head, owner), consoleCaller());
      expect(out.next).toBe('merges');
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    });

    it('14. next: a request for changes says the round; the poller starts one fix with the note', async () => {
      const { run, item, head } = await inReview();
      const out = await handlers.requestChanges(changesInput(item.key, head, owner), consoleCaller());
      expect(out.next).toEqual({ round: 1, limit: 2 });
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick();
      const fix = h.steps.calls.find((c) => c.kind === 'fix')?.input as { reviewText?: string } | undefined;
      expect(fix?.reviewText).toContain('Please rename the flag');
      expect((await db.store.listLog({ runId: run.id })).filter((r) => r.event === 'fix.started')).toEqual([
        expect.objectContaining({ data: expect.objectContaining({ cause: 'review', reviewId: out.reviewId }) }),
      ]);
    });

    it('14. next: past the last round, how the run ends', async () => {
      // A split budget with no review rounds and no follow-up: the run ends as review.
      policy({ fixSteps: 0 });
      const { item, head } = await inReview();
      const out = await handlers.requestChanges(changesInput(item.key, head, owner), consoleCaller());
      expect(out.next).toEqual({ ends: 'review' });
    });
  });

  it('at most 10 review actions per person per minute', async () => {
    const { item, head } = await inReview();
    for (let i = 0; i < REVIEW_SUBMIT_LIMIT.count; i += 1) {
      await refusedWith(
        handlers.approve(approveInput(item.key, head, owner, { nonce: 'B'.repeat(43) }), consoleCaller()),
        'bad-nonce',
      );
    }
    const limited = approveInput(item.key, head, owner);
    await refusedWith(handlers.approve(limited, consoleCaller()), 'rate-limited');
    h.clock.advance(REVIEW_SUBMIT_LIMIT.windowMs + 1);
    // The limited call spent its nonce (§5.3 step 5: whatever follows).
    await refusedWith(handlers.approve(limited, consoleCaller()), 'bad-nonce');
    expect((await handlers.approve(approveInput(item.key, head, owner), consoleCaller())).state).toBe('approved');
  });

  it('no token and no note in any table, any service log line or any error', async () => {
    switchOn();
    const { item, head } = await inReview();
    const errors: unknown[] = [];
    await handlers.requestChanges(changesInput(item.key, head, owner), consoleCaller());
    errors.push(await handlers.approve(approveInput(item.key, head, owner), consoleCaller()).catch((e: unknown) => e));
    errors.push(
      await handlers
        .approve(approveInput(item.key, head, owner, { reviewToken: reviewTokenOf(WRITER) }), consoleCaller())
        .catch((e: unknown) => e),
    );
    errors.push(await handlers.approve(approveInput(item.key, head, READER), consoleCaller()).catch((e: unknown) => e));
    for (const e of errors) {
      if (e instanceof Error) {
        expect(`${e.message} ${e.stack ?? ''} ${JSON.stringify(e)}`).not.toContain(MARK);
      }
    }
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain(MARK);
    const scan = (marker: string) => `DO $$ DECLARE t record; n bigint; BEGIN
      FOR t IN SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE' LOOP
        EXECUTE format('SELECT count(*) FROM %I x WHERE x::text LIKE %L', t.table_name, '%${marker}%') INTO n;
        IF n > 0 THEN RAISE EXCEPTION 'found in %', t.table_name; END IF;
      END LOOP; END $$;`;
    // The scan finds what is there (the item's key), and finds neither marker.
    await expect(db.sql(scan(item.key))).rejects.toThrow();
    await expect(db.sql(scan(MARK))).resolves.toBeUndefined();
  });

  describe('through the HTTP API', () => {
    const TOKEN = 'T'.repeat(48);
    const CONSOLE = 'C'.repeat(48);
    let api: HttpApi | undefined;
    afterEach(async () => {
      await api?.close();
      api = undefined;
    });

    async function serve(): Promise<string> {
      api = createHttpApi({
        apiToken: TOKEN,
        consoleApiToken: CONSOLE,
        owner,
        log: { info: () => undefined, warn: () => undefined, error: () => undefined },
        verifyUser: async (t) => {
          if (t === OWNER_TOKEN) return owner;
          throw Object.assign(new Error('bad'), { code: 'bad-token' });
        },
        authorizeCall: async () => ({ ok: true, person: null }),
        optional: {
          approve: (input, caller) => handlers.approve(input, caller),
          requestChanges: (input, caller) => handlers.requestChanges(input, caller),
        },
      });
      for (const name of HTTP_ACTION_NAMES) {
        api.forModule(ACTION_OWNERS[name]).handle(name, async () => {
          throw new Error('not used here');
        });
      }
      return api.listen(0);
    }

    async function post(url: string, token: string, path: string, body: unknown) {
      const res = await fetch(`${url}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
          [USER_TOKEN_HEADER]: OWNER_TOKEN,
        },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    }

    it('the console door reaches the handler; the CLI door does not hold the action', async () => {
      const { item, head } = await inReview();
      const url = await serve();
      const cli = await post(url, TOKEN, OPTIONAL_ACTIONS.approve.path, approveInput(item.key, head, owner));
      expect(cli.status).toBe(403);
      expect(h.forge.verifyCalls).toBe(0);
      const ok = await post(url, CONSOLE, OPTIONAL_ACTIONS.approve.path, approveInput(item.key, head, owner));
      expect(ok.status).toBe(200);
      expect(ReviewSubmitOutputSchema.parse(ok.body)).toMatchObject({ state: 'approved', next: 'merges' });
      // A note over the limit fails the schema: no row, not cut.
      const long = await post(url, CONSOLE, OPTIONAL_ACTIONS.requestChanges.path, {
        ...changesInput(item.key, head, owner),
        note: 'x'.repeat(4001),
      });
      expect(long.status).toBe(400);
    });
  });
});
