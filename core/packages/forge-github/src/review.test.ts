// Console reviews (RV-4): `verifyReviewSession` and `submitReview` beyond the contract. Which client
// a token must come from, where the person's token goes (GET /user and one POST, nothing else), how
// GitHub's answers map, and that neither the token nor the note reaches an error. All on nock fixtures.
import { randomUUID } from 'node:crypto';
import { commitFiles, ForgeError } from '@asf/seams';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type GitHubForgeOptions, resolveOptions } from './options.js';
import { makeEnv, OWNER, OWNER_TOKEN, type TestEnv } from './testing/setup.js';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const REVIEW_CLIENT = 'Iv23liREVIEWAPP';
const REMOTE_DOOR = 'Iv23liREMOTEDOOR';
const REVIEWER = { login: 'reviewer', id: 2002 } as const;
/** A marker token: every test that fails a call checks it is in no error. */
const REVIEW_TOKEN = 'ghu_reviewMarkerTokenZQX0001';
/** A marker note, checked the same way: it goes out under the person's name, and nowhere else. */
const NOTE = 'Rename the flag NOTEMARKER7731 before this merges.';

let env: TestEnv | null = null;
afterEach(async () => {
  await env?.cleanup();
  env = null;
});

async function setup(
  o: { forge?: Partial<GitHubForgeOptions>; install?: boolean; scopes?: string | null } = {},
): Promise<TestEnv> {
  env = await makeEnv({ forge: { reviewClientId: REVIEW_CLIENT, remoteDoorClientId: REMOTE_DOOR, ...o.forge } });
  env.emu.addUser(REVIEW_TOKEN, { ...REVIEWER }, { clientId: REVIEW_CLIENT, scopes: o.scopes ?? null });
  if (o.install !== false) env.emu.installReviewApp(env.repo, REVIEW_CLIENT);
  return env;
}

/** The refusal's code; asserts the error holds neither the marker token nor the marker note. */
async function codeOf(
  p: Promise<unknown>,
  secrets: string[] = [REVIEW_TOKEN, NOTE, 'NOTEMARKER7731'],
): Promise<string> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ForgeError);
  const text = `${(e as Error).message} ${(e as Error).stack ?? ''} ${JSON.stringify(e)} ${String((e as Error).cause ?? '')}`;
  for (const s of secrets) expect(text).not.toContain(s);
  return (e as ForgeError).code;
}

/** A pushed factory branch with an open pull request by the App; its number and head. */
async function openPr(e: TestEnv): Promise<{ n: number; head: string; branch: string }> {
  const { gitDir } = await e.forge.mirror(e.repo);
  const head = await commitFiles(gitDir, { parent: e.initial, files: { 'b.txt': `${randomUUID()}\n` }, message: 's' });
  const branch = `factory/ASF-9-${randomUUID().slice(0, 8)}`;
  await e.forge.push(e.repo, gitDir, head, branch, null);
  const pr = await e.forge.openOrUpdatePR(e.repo, { branch, title: 'ASF-9: t', body: 'b' });
  return { n: pr.number, head, branch };
}

function userCalls(e: TestEnv): { method: string; path: string }[] {
  return e.emu.calls.filter((c) => c.auth === 'user').map(({ method, path }) => ({ method, path }));
}

describe('verifyReviewSession (RV-4)', () => {
  it('accepts a token of the review App; the review and identity kinds never pass as each other', async () => {
    const e = await setup();
    await expect(e.forge.verifyReviewSession(REVIEW_TOKEN)).resolves.toEqual({ ...REVIEWER });
    expect(await codeOf(e.forge.verifyReviewSession(OWNER_TOKEN))).toBe('bad-token');
    expect(await codeOf(e.forge.verifyUserSession(REVIEW_TOKEN))).toBe('bad-token');
    expect(await codeOf(e.forge.verifyUserSession(REVIEW_TOKEN, { client: 'remote-door' }))).toBe('bad-token');
    await expect(e.forge.verifyUserSession(OWNER_TOKEN)).resolves.toEqual({ ...OWNER });
  });

  it('refuses the factory App, the identity client, the remote door client and another App', async () => {
    const e = await setup();
    e.emu.addUser('ghu_factoryAppUserToken01', { ...REVIEWER }, { clientId: e.emu.clientId });
    e.emu.addUser('ghu_identityClientToken01', { ...REVIEWER }, { clientId: e.emu.identityClientId });
    e.emu.addUser('ghu_remoteDoorClientTok01', { ...REVIEWER }, { clientId: REMOTE_DOOR });
    e.emu.addUser('ghu_someOtherAppToken0001', { ...REVIEWER }, { clientId: 'Iv23liSOMEOTHER' });
    for (const t of [
      'ghu_factoryAppUserToken01',
      'ghu_identityClientToken01',
      'ghu_remoteDoorClientTok01',
      'ghu_someOtherAppToken0001',
    ]) {
      expect(await codeOf(e.forge.verifyReviewSession(t)), t).toBe('bad-token');
    }
  });

  it('fails closed when GitHub does not name the client', async () => {
    const e = await setup();
    e.emu.addUser('ghu_noClientHeader000001', { ...REVIEWER }, { clientId: null });
    expect(await codeOf(e.forge.verifyReviewSession('ghu_noClientHeader000001'))).toBe('bad-token');
  });

  it('refuses any OAuth scope, offline_access included; an empty header is a GitHub App token', async () => {
    for (const scopes of ['repo', 'offline_access', 'read:user', ' public_repo ', 'repo, read:org']) {
      const e = await setup({ scopes });
      expect(await codeOf(e.forge.verifyReviewSession(REVIEW_TOKEN)), scopes).toBe('bad-token');
      await e.cleanup();
      env = null;
    }
    const e = await setup({ scopes: '' });
    await expect(e.forge.verifyReviewSession(REVIEW_TOKEN)).resolves.toEqual({ ...REVIEWER });
  });

  it('refuses a token not shaped as a GitHub App user token without calling GitHub', async () => {
    const e = await setup();
    for (const t of ['gho_oauthAppToken000001', 'ghp_classicPersonalToken01', 'ghs_installation0001', '', 'ghu_a\nb']) {
      e.emu.addUser(t || 'empty', { login: 'mallory', id: 6666 }, { clientId: REVIEW_CLIENT });
      expect(await codeOf(e.forge.verifyReviewSession(t))).toBe('bad-token');
    }
    expect(await codeOf(e.forge.verifyReviewSession(undefined as never))).toBe('bad-token');
    expect(await codeOf(e.forge.verifyReviewSession(42 as never))).toBe('bad-token');
    expect(e.emu.calls).toHaveLength(0);
  });

  it('with no review client configured, every review session is refused without a call', async () => {
    const e = await setup({ forge: { reviewClientId: undefined } });
    expect(await codeOf(e.forge.verifyReviewSession(REVIEW_TOKEN))).toBe('bad-token');
    expect(e.emu.calls).toHaveLength(0);
  });

  it('any failure is bad-token, once, and the error never holds the token', async () => {
    const e = await setup({ forge: { retries: 2 } });
    expect(
      await codeOf(e.forge.verifyReviewSession('ghu_unknownReviewToken0001'), ['ghu_unknownReviewToken0001']),
    ).toBe('bad-token');
    for (const status of [401, 403, 429, 500, 502]) {
      e.emu.fail({ method: 'GET', path: /^\/user$/, status });
      expect(await codeOf(e.forge.verifyReviewSession(REVIEW_TOKEN)), String(status)).toBe('bad-token');
    }
    // No retry: one GET /user per call with the marker token (the unknown one is no user).
    expect(userCalls(e).filter((c) => c.path === '/user')).toHaveLength(5);
    await expect(e.forge.verifyReviewSession(REVIEW_TOKEN)).resolves.toEqual({ ...REVIEWER });
  });
});

describe('submitReview (RV-4)', () => {
  it('posts the person’s review on the given commit with commit_id; reviews lists it with its history fields', async () => {
    const e = await setup();
    const { n, head } = await openPr(e);
    const asked = await e.forge.submitReview(e.repo, n, {
      token: REVIEW_TOKEN,
      event: 'REQUEST_CHANGES',
      commitSha: head,
      body: NOTE,
    });
    expect(e.emu.reviewPosts.at(-1)).toEqual({ commit_id: head, event: 'REQUEST_CHANGES', body: NOTE });
    expect(asked.url).toBe(`https://github.com/${e.repo.owner}/${e.repo.name}/pull/${n}#pullrequestreview-${asked.id}`);
    const approved = await e.forge.submitReview(e.repo, n, { token: REVIEW_TOKEN, event: 'APPROVE', commitSha: head });
    // No note: no body field at all.
    expect(e.emu.reviewPosts.at(-1)).toEqual({ commit_id: head, event: 'APPROVE' });
    const mine = (await e.forge.reviews(e.repo, n)).filter((r) => r.authorId === REVIEWER.id);
    expect(mine).toEqual([
      {
        id: asked.id,
        authorId: REVIEWER.id,
        state: 'changes_requested',
        commitSha: head,
        body: NOTE,
        authorLogin: REVIEWER.login,
        submittedAt: expect.any(Date),
        url: asked.url,
      },
      expect.objectContaining({ id: approved.id, state: 'approved', commitSha: head, url: approved.url }),
    ]);
  });

  it('the review token goes to GET /user and the one POST only, never to git or the App’s calls', async () => {
    const e = await setup();
    const { n, head } = await openPr(e);
    await e.forge.verifyReviewSession(REVIEW_TOKEN);
    await e.forge.submitReview(e.repo, n, { token: REVIEW_TOKEN, event: 'APPROVE', commitSha: head });
    await e.forge.reviews(e.repo, n);
    expect(userCalls(e)).toEqual([
      { method: 'GET', path: '/user' },
      { method: 'POST', path: `/repos/${e.repo.owner}/${e.repo.name}/pulls/${n}/reviews` },
    ]);
    // The pull request is read with the App's own token before the person's call.
    const i = e.emu.calls.findIndex((c) => c.auth === 'user' && c.method === 'POST');
    expect(e.emu.calls[i - 1]).toMatchObject({
      method: 'GET',
      path: `/repos/${e.repo.owner}/${e.repo.name}/pulls/${n}`,
    });
    expect(e.emu.calls[i - 1]?.auth).toBe('installation');
    for (const l of e.emu.gitLog) expect(l.token).not.toBe(REVIEW_TOKEN);
  });

  it('sends a long note as written: never cut', async () => {
    const e = await setup();
    const { n, head } = await openPr(e);
    const long = `${'x'.repeat(5000)} NOTEMARKER7731`;
    await e.forge.submitReview(e.repo, n, {
      token: REVIEW_TOKEN,
      event: 'REQUEST_CHANGES',
      commitSha: head,
      body: long,
    });
    expect(e.emu.reviewPosts.at(-1)?.body).toBe(long);
  });

  it('refuses locally, without a call: no review client, a token of the wrong shape, a bad commit, event or note', async () => {
    const noClient = await setup({ forge: { reviewClientId: undefined } });
    const sha = 'a'.repeat(40);
    expect(
      await codeOf(
        noClient.forge.submitReview(noClient.repo, 1, { token: REVIEW_TOKEN, event: 'APPROVE', commitSha: sha }),
      ),
    ).toBe('bad-token');
    expect(noClient.emu.calls).toHaveLength(0);
    await noClient.cleanup();
    env = null;

    const e = await setup();
    const submit = (i: Record<string, unknown>, n = 1) =>
      e.forge.submitReview(e.repo, n, { token: REVIEW_TOKEN, event: 'APPROVE', commitSha: sha, ...i } as never);
    for (const token of ['gho_oauthAppToken000001', 'ghp_classicPersonalToken01', '', 'ghu_a b', undefined]) {
      expect(await codeOf(submit({ token })), String(token)).toBe('bad-token');
    }
    for (const event of ['COMMENT', 'approve', 'DISMISS', undefined]) {
      expect(await codeOf(submit({ event })), String(event)).toBe('review-rejected');
    }
    for (const commitSha of ['HEAD', 'abc', 'A'.repeat(40), '', undefined]) {
      expect(await codeOf(submit({ commitSha })), String(commitSha)).toBe('review-rejected');
    }
    for (const body of ['', '   \n', undefined]) {
      expect(await codeOf(submit({ event: 'REQUEST_CHANGES', body })), JSON.stringify(body)).toBe('review-rejected');
    }
    expect(await codeOf(submit({ body: `${'y'.repeat(65_537)}NOTEMARKER7731` }))).toBe('review-rejected');
    expect(await codeOf(submit({ body: 42 }))).toBe('review-rejected');
    for (const n of [0, -1, 1.5, Number.NaN]) expect(await codeOf(submit({}, n)), String(n)).toBe('not-found');
    expect(
      await codeOf(
        e.forge.submitReview({ owner: '../x', name: 'app' }, 1, {
          token: REVIEW_TOKEN,
          event: 'APPROVE',
          commitSha: sha,
        }),
      ),
    ).toBe('not-found');
    expect(e.emu.calls).toHaveLength(0);
  });

  it('a missing pull request is not-found and a closed one review-rejected, before the person’s token is used', async () => {
    const e = await setup();
    const { n, head, branch } = await openPr(e);
    expect(
      await codeOf(e.forge.submitReview(e.repo, 9999, { token: REVIEW_TOKEN, event: 'APPROVE', commitSha: head })),
    ).toBe('not-found');
    await e.forge.closePR(e.repo, n, branch);
    expect(
      await codeOf(
        e.forge.submitReview(e.repo, n, { token: REVIEW_TOKEN, event: 'APPROVE', commitSha: head, body: NOTE }),
      ),
    ).toBe('review-rejected');
    expect(userCalls(e)).toEqual([]);
  });

  it('the review App not installed: not-accessible on a private repo (404) and a public one (403)', async () => {
    const e = await setup({ install: false });
    const { n, head } = await openPr(e);
    expect(
      await codeOf(e.forge.submitReview(e.repo, n, { token: REVIEW_TOKEN, event: 'APPROVE', commitSha: head })),
    ).toBe('not-accessible');
    const pub = { owner: OWNER.login, name: 'public-app' };
    await e.emu.addRepo(pub, { 'README.md': 'hi\n' }, { ownerId: OWNER.id, private: false });
    const branch = 'person-branch';
    const pubHead = await e.emu.pushAs(pub, branch, OWNER.id, { 'c.txt': 'c\n' });
    const pn = e.emu.addPull(pub, { branch, authorId: OWNER.id, title: 'p' });
    expect(
      await codeOf(e.forge.submitReview(pub, pn, { token: REVIEW_TOKEN, event: 'APPROVE', commitSha: pubHead })),
    ).toBe('not-accessible');
    const statuses = e.emu.calls.filter((c) => c.auth === 'user').map((c) => c.status);
    expect(statuses).toEqual([404, 403]);
  });

  it('another 403 (an SSO or IP allow-list, a blocked person) is review-rejected, not not-accessible', async () => {
    const e = await setup();
    const { n, head } = await openPr(e);
    for (const message of ['Resource protected by organization SAML enforcement.', 'Forbidden']) {
      e.emu.fail({ method: 'POST', path: /\/pulls\/\d+\/reviews$/, status: 403, body: { message } });
      expect(
        await codeOf(e.forge.submitReview(e.repo, n, { token: REVIEW_TOKEN, event: 'APPROVE', commitSha: head })),
        message,
      ).toBe('review-rejected');
    }
  });

  it('a token of another client cannot post: the identity token gets not-accessible, an unknown one bad-token', async () => {
    const e = await setup();
    const { n, head } = await openPr(e);
    // GitHub cannot tell another client's token from a missing installation; the caller has
    // already refused it with `verifyReviewSession`.
    expect(
      await codeOf(e.forge.submitReview(e.repo, n, { token: OWNER_TOKEN, event: 'APPROVE', commitSha: head })),
    ).toBe('not-accessible');
    expect(
      await codeOf(
        e.forge.submitReview(e.repo, n, { token: 'ghu_unknownReviewToken0001', event: 'APPROVE', commitSha: head }),
        ['ghu_unknownReviewToken0001'],
      ),
    ).toBe('bad-token');
    expect((await e.forge.reviews(e.repo, n)).filter((r) => r.state !== 'commented')).toEqual([]);
  });

  it('GitHub’s 422 is review-rejected: a commit not in the pull request, the person’s own pull request', async () => {
    const e = await setup();
    const { n } = await openPr(e);
    expect(
      await codeOf(e.forge.submitReview(e.repo, n, { token: REVIEW_TOKEN, event: 'APPROVE', commitSha: e.initial })),
    ).toBe('review-rejected');
    const branch = 'reviewer-own';
    const own = await e.emu.pushAs(e.repo, branch, REVIEWER.id, { 'own.txt': 'own\n' });
    const on = e.emu.addPull(e.repo, { branch, authorId: REVIEWER.id, title: 'own' });
    expect(
      await codeOf(e.forge.submitReview(e.repo, on, { token: REVIEW_TOKEN, event: 'APPROVE', commitSha: own })),
    ).toBe('review-rejected');
  });

  it('maps rate limits, outages and an answer off its shape; one try only, the token and note in no error', async () => {
    const e = await setup({ forge: { retries: 2 } });
    const { n, head } = await openPr(e);
    const path = /^\/repos\/[^/]+\/[^/]+\/pulls\/\d+\/reviews$/;
    const cases: [number, Record<string, unknown> | undefined, Record<string, string> | undefined, string][] = [
      [429, undefined, undefined, 'rate-limited'],
      [403, { message: 'You have exceeded a secondary rate limit' }, undefined, 'rate-limited'],
      [403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' }, 'rate-limited'],
      [401, { message: 'Bad credentials' }, undefined, 'bad-token'],
      [422, { message: `Unprocessable ${NOTE} ${REVIEW_TOKEN}` }, undefined, 'review-rejected'],
      [500, { message: REVIEW_TOKEN }, undefined, 'unavailable'],
      [502, undefined, undefined, 'unavailable'],
      [409, undefined, undefined, 'unavailable'],
      [200, {}, undefined, 'unavailable'],
      [200, { id: 7, html_url: 'http://github.com/x' }, undefined, 'unavailable'],
      [200, { id: '7', html_url: 'https://github.com/x' }, undefined, 'unavailable'],
    ];
    for (const [status, body, headers, code] of cases) {
      e.emu.fail({ method: 'POST', path, status, ...(body ? { body } : {}), ...(headers ? { headers } : {}) });
      const before = e.emu.calls.filter((c) => c.method === 'POST' && path.test(c.path)).length;
      expect(
        await codeOf(
          e.forge.submitReview(e.repo, n, {
            token: REVIEW_TOKEN,
            event: 'REQUEST_CHANGES',
            commitSha: head,
            body: NOTE,
          }),
        ),
        `${status} ${JSON.stringify(body)}`,
      ).toBe(code);
      expect(e.emu.calls.filter((c) => c.method === 'POST' && path.test(c.path)).length - before).toBe(1);
    }
  });

  it('a network failure is unavailable', async () => {
    const e = await setup();
    const { n, head } = await openPr(e);
    const kit = (e.forge as unknown as { userKit: { request: () => Promise<unknown> } }).userKit;
    vi.spyOn(kit, 'request').mockRejectedValueOnce(new TypeError(`fetch failed ${REVIEW_TOKEN}`));
    expect(
      await codeOf(e.forge.submitReview(e.repo, n, { token: REVIEW_TOKEN, event: 'APPROVE', commitSha: head })),
    ).toBe('unavailable');
  });
});

describe('reviewClientId option (RV-4)', () => {
  const base = { appId: 1, privateKey: '-----BEGIN RSA PRIVATE KEY-----\n', mirrorRoot: '/tmp/m' };
  it('is one client, one token class: never the factory App, the identity client or the remote door', () => {
    expect(resolveOptions({ ...base }).reviewClientId).toBeNull();
    expect(resolveOptions({ ...base, reviewClientId: 'Iv23liREVIEW' }).reviewClientId).toBe('Iv23liREVIEW');
    expect(() => resolveOptions({ ...base, reviewClientId: 'bad id' })).toThrow(TypeError);
    expect(() => resolveOptions({ ...base, clientId: 'Iv1.same', reviewClientId: 'Iv1.same' })).toThrow(TypeError);
    expect(() =>
      resolveOptions({
        ...base,
        identityClient: { clientId: 'Iv1.same', kind: 'github-app' },
        reviewClientId: 'Iv1.same',
      }),
    ).toThrow(TypeError);
    expect(() => resolveOptions({ ...base, remoteDoorClientId: 'Iv1.same', reviewClientId: 'Iv1.same' })).toThrow(
      TypeError,
    );
  });
});
