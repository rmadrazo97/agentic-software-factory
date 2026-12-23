// Reviews from the console (spec SA/RV §5.2, RV-6): the review card, on the real store and FakeForge.
// It reads only: the buttons' rules in the mock's order, what item 11 would decide with this person's
// approval added (checked against the poller itself), the fix round a request would start, and the
// history with notes masked.
import {
  ApiError,
  HTTP_ACTION_NAMES,
  OPTIONAL_ACTIONS,
  ReviewCardOutputSchema,
  USER_TOKEN_HEADER,
  type VerifiedUser,
} from '@asf/api';
import type { BranchRules } from '@asf/seams';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTION_OWNERS, type ServiceLogger } from '../context.js';
import { createHttpApi, type HttpApi } from '../http.js';
import { roleReaderOf } from '../intake/decision-role.js';
import { createRoleGate } from '../people/role-gate.js';
import { type ReviewCardDeps, reviewCard } from './card.js';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import { runRow } from './steps.js';
import { effectiveConfig, type Harness, makeHarness, reviewBrief, waitingRun } from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';

const d = baseUrl ? describe : describe.skip;
const WRITER: VerifiedUser = { login: 'wren-writer', id: 4242 };
const WRITER_2: VerifiedUser = { login: 'wade-writer', id: 4343 };
const READER: VerifiedUser = { login: 'rhea-reader', id: 5151 };
const CLIENT = 'Iv1.cardreviewapp';
const WITH_APP: ReviewCardDeps = { reviewApp: () => ({ clientId: CLIENT }) };
const NO_APP: ReviewCardDeps = { reviewApp: () => undefined };

const CODE_OWNERS: BranchRules = {
  requiresPR: true,
  approvals: 0,
  codeOwnerReview: true,
  appCanBypass: false,
  requiredChecks: [],
};
const NO_REVIEW: BranchRules = { ...CODE_OWNERS, codeOwnerReview: false };

d('RV-6: the review card', { timeout: 15_000 }, () => {
  let db: TestDb;
  let h: Harness;
  let mem: PollerMemory;
  let owner: VerifiedUser;
  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });
  const card = async (key: string, user: VerifiedUser | null, deps: ReviewCardDeps = WITH_APP) =>
    ReviewCardOutputSchema.parse(await reviewCard(h.ctx, deps, { key }, user));

  beforeAll(async () => {
    db = await freshDatabase('reviewcard');
  });
  afterAll(async () => {
    await db?.drop();
  });
  beforeEach(async () => {
    h = await makeHarness(db.store);
    mem = newPollerMemory();
    owner = { login: h.forge.owner.login, id: h.forge.owner.id };
    h.forge.setPermission(h.repo, WRITER.id, 'write');
    h.forge.setPermission(h.repo, WRITER_2.id, 'write');
    h.forge.setPermission(h.repo, READER.id, 'read');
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

  /** A run in its review wait: checks green, verified. */
  async function inReview(rules: BranchRules = NO_REVIEW, opts: { requester?: string } = {}) {
    const w = await waitingRun(h, opts);
    h.forge.setBranchRules(h.repo, 'main', rules);
    h.forge.setCheck(h.repo, w.run.headSha as string, 'ci/test', 'success');
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect((await db.store.getRun(w.run.id))?.waitKind).toBe('review');
    return w;
  }

  const approve = (n: number, who: VerifiedUser, commitSha: string, body = '') =>
    h.forge.addReview(h.repo, n, {
      authorId: who.id,
      state: 'approved',
      commitSha,
      body,
      authorLogin: who.login,
      submittedAt: new Date('2026-12-20T10:00:00Z'),
      url: `https://github.com/example/app/pull/${n}#pullrequestreview-${who.id}`,
    });

  describe('switch off (the default)', () => {
    it('the owner: both buttons, the approval merges, round 1 of 2 ending checks; no role read', async () => {
      const permission = vi.spyOn(h.forge, 'permission');
      const { run, item } = await inReview();
      const c = await card(item.key, owner);
      expect(c).toMatchObject({
        key: item.key,
        app: item.app,
        pr: { number: run.prNumber, url: `https://github.com/${h.repo.owner}/${h.repo.name}/pull/${run.prNumber}` },
        headSha: run.headSha,
        checks: 'green',
        reviewApp: { clientId: CLIENT },
        can: { approve: null, requestChanges: null },
        ifApprove: 'merges',
        ifChanges: { round: 1, limit: 2, onExhausted: 'checks', thenNeedsPerson: false },
        reviews: [],
        mine: null,
      });
      expect(permission).not.toHaveBeenCalled();
    });

    it('anyone but the owner is not-owner; they add no approval, even once the owner approved', async () => {
      const permission = vi.spyOn(h.forge, 'permission');
      const { run, item } = await inReview();
      const c = await card(item.key, WRITER);
      expect(c.can).toEqual({ approve: 'not-owner', requestChanges: 'not-owner' });
      expect(c.ifApprove).toBe('not-known');
      approve(run.prNumber as number, owner, run.headSha as string);
      expect((await card(item.key, WRITER)).ifApprove).toBe('not-known');
      expect(permission).not.toHaveBeenCalled();
    });

    it('a pull request that conflicts: not-known, not merges', async () => {
      const { run, item } = await inReview();
      h.forge.setMergeable(h.repo, run.prNumber as number, false);
      expect((await card(item.key, owner)).ifApprove).toBe('not-known');
      h.forge.setMergeable(h.repo, run.prNumber as number, null); // still computing: the merge waits
      expect((await card(item.key, owner)).ifApprove).toBe('merges');
    });

    it('no review App: reviewApp is null (the console keeps "Open PR")', async () => {
      const { item } = await inReview();
      expect((await card(item.key, owner, NO_APP)).reviewApp).toBeNull();
    });

    it('nobody signed in: sign-in-again, and nothing to add to item 11', async () => {
      const { item } = await inReview();
      const c = await card(item.key, null);
      expect(c.can).toEqual({ approve: 'sign-in-again', requestChanges: 'sign-in-again' });
      expect(c.ifApprove).toBe('not-known');
      expect(c.mine).toBeNull();
    });

    it('decisions off on the console: door-off comes first', async () => {
      const { item } = await inReview();
      policy({ decisionDoors: ['cli'] });
      expect((await card(item.key, null)).can).toEqual({ approve: 'door-off', requestChanges: 'door-off' });
    });

    it('a run still waiting on CI: merges when green', async () => {
      const { run, item } = await waitingRun(h);
      h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'pending');
      const c = await card(item.key, owner);
      expect(c.checks).toBe('pending');
      expect(c.ifApprove).toBe('merges-when-green');
    });

    it("after the owner's handled request for changes, the owner's own approval merges; another adds none", async () => {
      const { run, item } = await inReview();
      const request = h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: owner.id,
        state: 'changes_requested',
        commitSha: run.headSha as string,
        body: 'rename it',
      });
      // As the poller records a request it acted on (its fix round).
      await db.store.appendLog({
        ...runRow(run),
        event: 'review.received',
        data: { reviewId: request.id, state: 'changes_requested', commitSha: request.commitSha, onHead: true },
        decision: 'info',
      });
      expect((await card(item.key, WRITER)).ifApprove).toBe('not-known');
      expect((await card(item.key, owner)).ifApprove).toBe('merges');
    });

    it('a split budget: the review rounds, and a follow-up past the last', async () => {
      policy({ fixSteps: 3, followUpOnExhausted: true });
      const { item } = await inReview();
      expect((await card(item.key, owner)).ifChanges).toEqual({
        round: 1,
        limit: 3,
        onExhausted: 'follow-up',
        thenNeedsPerson: false,
      });
      const current = h.config.current as NonNullable<typeof h.config.current>;
      h.config.current = effectiveConfig(h.repo, current.commit, { fixSteps: 1 });
      expect((await card(item.key, owner)).ifChanges).toMatchObject({ limit: 1, onExhausted: 'review' });
    });

    it('history: newest first, the note masked; a hidden-text note and an undescribed review left out', async () => {
      const { run, item } = await inReview();
      const n = run.prNumber as number;
      const head = run.headSha as string;
      const base = (await h.forge.defaultBranch(h.repo)).sha;
      approve(n, WRITER, base, 'looks fine');
      h.forge.addReview(h.repo, n, { authorId: READER.id, state: 'approved', commitSha: head }); // no login or URL
      const secret = `ghp_${'a'.repeat(36)}`;
      approve(n, WRITER_2, head, `token ${secret} works`);
      approve(n, owner, head, 'ok‮reversed');
      const coloured = `ghp_${'b'.repeat(36)}`;
      approve(n, READER, base, `token \x1b[31m${coloured}`);
      const c = await card(item.key, owner);
      expect(c.mine).toBe('approved-on-head');
      expect(c.reviews.map((r) => r.login)).toEqual([READER.login, owner.login, WRITER_2.login, WRITER.login]);
      const [painted, mine, other, old] = c.reviews;
      expect(painted?.note).toBeDefined();
      expect(painted?.note).not.toContain(coloured);
      expect(painted?.note).not.toContain('\x1b');
      expect(mine?.note).toBeUndefined();
      expect(other?.note).toBeDefined();
      expect(other?.note).not.toContain(secret);
      expect(other).toMatchObject({ onHead: true, state: 'approved', at: '2026-12-20T10:00:00.000Z' });
      expect(old).toMatchObject({ onHead: false, headSha: base, note: 'looks fine' });
    });

    it('a dismissed review is not in the history, and leaves its author no approval of the head', async () => {
      const { run, item } = await inReview();
      const n = run.prNumber as number;
      const head = run.headSha as string;
      approve(n, owner, head, 'first');
      approve(n, owner, head, 'second');
      expect((await card(item.key, owner)).mine).toBe('approved-on-head');
      const second = (await h.forge.reviews(h.repo, n)).at(-1)?.id as number;
      h.forge.dismissReview(h.repo, n, second);
      const c = await card(item.key, owner);
      expect(c.mine).toBeNull();
      expect(c.reviews.map((r) => r.note)).toEqual(['first']);
    });

    it('a dismissed review with no commit still leaves its author no approval of the head', async () => {
      const { run, item } = await inReview();
      const n = run.prNumber as number;
      const head = run.headSha as string;
      approve(n, owner, head, 'first');
      const asked = h.forge.addReview(h.repo, n, { authorId: owner.id, state: 'changes_requested', commitSha: head });
      h.forge.dismissReview(h.repo, n, asked.id);
      asked.commitSha = ''; // as the mapping reads GitHub's null
      const c = await card(item.key, owner);
      expect(c.mine).toBeNull();
      expect(c.reviews.map((r) => r.note)).toEqual(['first']);
    });

    it('no card for an unknown key, or an item with no pull request in review', async () => {
      await expect(reviewCard(h.ctx, WITH_APP, { key: 'GH-99999' }, owner)).rejects.toMatchObject({
        code: 'not-found',
      });
      const { run, item } = await inReview();
      await h.control.kill(run.id, 'killed', 'service');
      const refused = await reviewCard(h.ctx, WITH_APP, { key: item.key }, owner).catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(ApiError);
      expect(refused).toMatchObject({ code: 'conflict', rule: 'not-in-review' });
    });

    it('GitHub down: unavailable, with no token or text of its own', async () => {
      const { item } = await inReview();
      vi.spyOn(h.forge, 'reviews').mockRejectedValue(new Error(`down ghp_${'c'.repeat(36)}`));
      const err = await reviewCard(h.ctx, WITH_APP, { key: item.key }, owner).catch((e: unknown) => e);
      expect(err).toMatchObject({ code: 'unavailable' });
      expect((err as Error).message).not.toContain('down');
      expect((err as Error).message).not.toContain('ghp_');
    });
  });

  describe('switch on', () => {
    beforeEach(() => switchOn());

    it('a write collaborator: both buttons; their approval merges, as the poller then does', async () => {
      const { run, item } = await inReview();
      const c = await card(item.key, WRITER);
      expect(c.can).toEqual({ approve: null, requestChanges: null });
      expect(c.ifApprove).toBe('merges');
      expect(c.ifChanges.thenNeedsPerson).toBe(true);
      approve(run.prNumber as number, WRITER, run.headSha as string);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    });

    it('the owner as admin: no person needed after their fix round', async () => {
      const { item } = await inReview();
      expect((await card(item.key, owner)).ifChanges.thenNeedsPerson).toBe(false);
    });

    it('a read collaborator is role-too-low; a stranger role-none', async () => {
      const { item } = await inReview();
      const reader = await card(item.key, READER);
      expect(reader.can).toEqual({ approve: 'role-too-low', requestChanges: 'role-too-low' });
      expect(reader.ifApprove).toBe('not-known');
      const stranger = { login: 'sam-stranger', id: 777 };
      expect((await card(item.key, stranger)).can).toEqual({ approve: 'role-none', requestChanges: 'role-none' });
    });

    it('roles that cannot be read: role-unreadable', async () => {
      const { item } = await inReview();
      h.forge.failReads(new Set(['permission']));
      const c = await card(item.key, WRITER_2);
      expect(c.can).toEqual({ approve: 'role-unreadable', requestChanges: 'role-unreadable' });
      expect(c.ifApprove).toBe('not-known');
    });

    it('guard 1: the writer who asked may request changes but not approve', async () => {
      const { item } = await inReview(NO_REVIEW, { requester: (await db.store.personId(WRITER.id)).id });
      const c = await card(item.key, WRITER);
      expect(c.can).toEqual({ approve: 'self-review', requestChanges: null });
      expect(c.ifApprove).toBe('needs-approvals');
      expect((await card(item.key, WRITER_2)).can.approve).toBeNull();
    });

    it("code owner review: a writer's approval still needs a code owner; the owner's merges", async () => {
      const { run, item } = await inReview(CODE_OWNERS);
      expect((await card(item.key, WRITER)).ifApprove).toBe('needs-code-owner');
      expect((await card(item.key, owner)).ifApprove).toBe('merges');
      approve(run.prNumber as number, WRITER, run.headSha as string);
      await tick();
      expect(h.forge.merges).toEqual([]);
    });

    it("another writer's open request for changes holds the approval", async () => {
      const { run, item } = await inReview();
      vi.spyOn(h.forge, 'reviews').mockResolvedValue([
        { id: 900, authorId: WRITER_2.id, state: 'changes_requested', commitSha: run.headSha as string, body: 'no' },
      ]);
      expect((await card(item.key, WRITER)).ifApprove).toBe('held-by-change-request');
    });

    it('no person (the console key alone): refused sign-in-again, before anything is read', async () => {
      const { item } = await inReview();
      const getPR = vi.spyOn(h.forge, 'getPR');
      await expect(reviewCard(h.ctx, WITH_APP, { key: item.key }, null)).rejects.toMatchObject({
        code: 'refused',
        rule: 'sign-in-again',
      });
      expect(getPR).not.toHaveBeenCalled();
    });

    it('rules that cannot be read: not-known', async () => {
      const { item } = await inReview();
      vi.spyOn(h.forge, 'branchRules').mockRejectedValue(new Error('down'));
      expect((await card(item.key, WRITER)).ifApprove).toBe('not-known');
    });
  });
  describe('over HTTP, the console door only, under the role gate', () => {
    const TOKEN = 'T'.repeat(48);
    const CONSOLE = 'C'.repeat(48);
    const quiet: ServiceLogger = { info: () => undefined, warn: () => undefined, error: () => undefined };
    const TOKENS: Record<string, VerifiedUser> = {
      ghu_writer: WRITER,
      ghu_stranger: { login: 'sam-stranger', id: 777 },
    };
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
        log: quiet,
        verifyUser: async (t) => {
          const u = TOKENS[t];
          if (!u) throw Object.assign(new Error('bad'), { code: 'bad-token' });
          return u;
        },
        authorizeCall: async () => ({ ok: true, person: null }),
        rolesOn: () => h.config.current?.policy.access?.fromGitHub === true,
        roleGate: createRoleGate({
          reader: roleReaderOf(h.ctx),
          apps: () => h.config.current?.apps ?? null,
          controlRepo: h.repo,
          ownerId: owner.id,
          itemApp: async (key) => (await db.store.getWorkItemByKey(key))?.app ?? null,
          personId: async (id) => (await db.store.personId(id)).id,
        }),
        optional: { reviewCard: (input, _caller, user) => reviewCard(h.ctx, WITH_APP, input, user) },
      });
      for (const name of HTTP_ACTION_NAMES) {
        api.forModule(ACTION_OWNERS[name]).handle(name, async () => {
          throw new Error('not used here');
        });
      }
      return api.listen(0);
    }

    async function send(url: string, token: string, key: string, userToken?: string) {
      const res = await fetch(`${url}${OPTIONAL_ACTIONS.reviewCard.path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
          ...(userToken ? { [USER_TOKEN_HEADER]: userToken } : {}),
        },
        body: JSON.stringify({ key }),
      });
      return {
        status: res.status,
        json: (await res.json()) as Record<string, unknown> & { error?: { rule?: string } },
      };
    }

    it('switch on: a writer on the console gets the card; a stranger is refused role-none; the CLI is refused', async () => {
      switchOn();
      const { item } = await inReview();
      const url = await serve();
      const ok = await send(url, CONSOLE, item.key, 'ghu_writer');
      expect(ok.status).toBe(200);
      expect(ReviewCardOutputSchema.parse(ok.json).can).toEqual({ approve: null, requestChanges: null });
      const stranger = await send(url, CONSOLE, item.key, 'ghu_stranger');
      expect(stranger.status).toBe(422);
      expect(stranger.json.error?.rule).toBe('role-none');
      expect((await send(url, TOKEN, item.key)).status).toBe(403);
      const keyOnly = await send(url, CONSOLE, item.key);
      expect(keyOnly.status).toBe(422);
      expect(keyOnly.json.error?.rule).toBe('sign-in-again');
      expect(keyOnly.json).not.toHaveProperty('can');
    });
  });
});
