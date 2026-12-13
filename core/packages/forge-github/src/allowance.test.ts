// The App's hourly allowance: the hourly count, the pause while GitHub says it is used up, and the
// reads that became conditional (free while nothing changes, and as fresh as before).
import { afterEach, describe, expect, it } from 'vitest';
import { endpointName, GitHubAllowance } from './allowance.js';
import { makeEnv, OWNER, type TestEnv } from './testing/setup.js';

let env: TestEnv | null = null;
afterEach(async () => {
  await env?.cleanup();
  env = null;
});

const HOUR = 60 * 60_000;
const URL_ = '/repos/acme/secret-name/issues/7/events?per_page=100';

function world() {
  const w = { now: 1_800_000_000_000, log: [] as { event: string; [k: string]: unknown }[], asked: 0 };
  const allowance = new GitHubAllowance(
    (event, fields) => w.log.push({ event, ...fields }),
    () => w.now,
  );
  const ask = (
    status: number,
    headers: Record<string, string> = {},
    o: { owner?: string | null; url?: string } = {},
  ): Promise<number> =>
    allowance
      .hook(o.owner === undefined ? 'acme' : o.owner)(
        async () => {
          w.asked += 1;
          if (status >= 300) throw Object.assign(new Error('http'), { status, response: { headers } });
          return { status, headers };
        },
        { method: 'GET', url: o.url ?? URL_ },
      )
      .then(
        (r) => r.status,
        (e: { status: number }) => e.status,
      );
  const reset = (ms: number) => ({
    'x-ratelimit-remaining': '0',
    'x-ratelimit-reset': String(Math.ceil((w.now + ms) / 1000)),
  });
  return { w, ask, reset };
}

describe('GitHubAllowance', () => {
  it('names endpoints by fixed words only', () => {
    expect(endpointName({ method: 'GET', url: `https://api.github.com${URL_}` })).toBe('GET repos/issues/events');
    expect(endpointName({ method: 'GET', url: '/repos/files/pulls/branches/my-branch' })).toBe('GET repos/branches');
    expect(endpointName({ method: 'GET', url: '/repos/{owner}/{repo}/pulls/{pull_number}' })).toBe('GET repos/pulls');
    expect(endpointName({ method: 'GET', url: '/elsewhere' })).toBe('GET other');
  });

  it('logs paid and free calls once an hour', async () => {
    const { w, ask } = world();
    for (let i = 0; i < 3; i += 1) await ask(200, { 'x-ratelimit-remaining': '4000' });
    await ask(304);
    await ask(404, {}, { url: '/repos/acme/secret-name' });
    expect(w.log).toEqual([]);
    w.now += HOUR;
    await ask(304);
    await ask(304);
    expect(w.log).toEqual([
      {
        event: 'forge.allowance_hour',
        as: 'installation',
        minutes: 60,
        paid: 4,
        free: 1,
        remaining: 4000,
        most: 'GET repos/issues/events: 3, GET repos: 1',
      },
    ]);
    expect(JSON.stringify(w.log)).not.toContain('secret-name');
  });

  it('asks nothing until the reset GitHub names, and logs the start and the end once', async () => {
    const { w, ask, reset } = world();
    expect(await ask(403, reset(10 * 60_000))).toBe(403);
    for (let i = 0; i < 200; i += 1) expect(await ask(200)).toBe(429);
    expect(w.asked).toBe(1);
    // Another installation and the App itself have their own count.
    expect(await ask(200, {}, { owner: 'other' })).toBe(200);
    expect(await ask(200, {}, { owner: null })).toBe(200);
    w.now += 10 * 60_000 + 1000;
    // Still refused (the clocks differ): asked once, no second start line.
    expect(await ask(403, reset(30_000))).toBe(403);
    expect(await ask(200)).toBe(429);
    w.now += 31_000;
    expect(await ask(200)).toBe(200);
    expect(await ask(200)).toBe(200);
    expect(w.log.map((l) => l.event)).toEqual(['forge.limit_reached', 'forge.limit_ended']);
  });

  it('pauses after the last paid answer, and for a retry-after', async () => {
    const a = world();
    expect(await a.ask(200, a.reset(60_000))).toBe(200);
    expect(await a.ask(200)).toBe(429);
    const b = world();
    expect(await b.ask(429, { 'retry-after': '30' })).toBe(429);
    b.w.now += 29_000;
    await b.ask(200);
    expect(b.w.asked).toBe(1);
    b.w.now += 1000;
    expect(await b.ask(200)).toBe(200);
  });

  it('an ordinary 403 pauses nothing, and a reset far ahead pauses for one window at most', async () => {
    const { w, ask, reset } = world();
    await ask(403, { 'x-ratelimit-remaining': '4000', 'x-ratelimit-reset': String(w.now / 1000 + 600) });
    expect(await ask(200)).toBe(200);
    await ask(403, reset(30 * 24 * HOUR));
    w.now += 66 * 60_000;
    expect(await ask(200)).toBe(200);
  });
});

describe('the forge and its allowance', () => {
  it('while limited the forge asks nothing, renews no token, and fails closed', async () => {
    const log: string[] = [];
    // Retries and throttling on, as the service runs.
    const allowance = new GitHubAllowance((e) => log.push(e));
    env = await makeEnv({ forge: { allowance, retries: 1, throttle: true } });
    const e = env;
    await e.forge.defaultBranch(e.repo);
    const headers = { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 600) };
    e.emu.fail({ method: 'GET', path: /\/repos\/owner\/app$/, status: 403, headers });
    await expect(e.forge.defaultBranch(e.repo)).rejects.toMatchObject({ code: 'rate-limited' });
    const mark = e.emu.calls.length;
    const minted = e.emu.minted.length;
    await expect(e.forge.getPR(e.repo, 1)).rejects.toMatchObject({ code: 'rate-limited' });
    await expect(e.forge.branchRules(e.repo, 'main')).rejects.toMatchObject({ code: 'rate-limited' });
    await expect(e.forge.setStatus(e.repo, e.initial, 'factory/x', 'success', 'd')).rejects.toMatchObject({
      code: 'rate-limited',
    });
    // Never read as "refused" (a passed probe).
    await expect(e.forge.probeRefCreate(e.repo, 'probe')).rejects.toMatchObject({ code: 'rate-limited' });
    expect(e.emu.calls.length).toBe(mark);
    expect(e.emu.minted.length).toBe(minted);
    expect(log).toEqual(['forge.limit_reached']);
  });

  it('privacy, branch rules and permissions are free while unchanged, and a change is seen at once', async () => {
    env = await makeEnv({ pageSize: 100 });
    const e = env;
    const read = async () => ({
      private: (await e.forge.installation(e.repo)).private,
      rules: await e.forge.branchRules(e.repo, 'main'),
      owner: await e.forge.permission(e.repo, OWNER.id),
    });
    const first = await read();
    const mark = e.emu.calls.length;
    expect(await read()).toEqual(first);
    const again = e.emu.calls.slice(mark).filter((c) => c.auth === 'installation');
    expect(again.length).toBeGreaterThan(3);
    expect(again.filter((c) => c.status !== 304)).toEqual([]);
    e.emu.setRulesets(e.repo, []);
    e.emu.setPermission(e.repo, OWNER.id, 'read');
    const after = await read();
    expect(after.rules).not.toEqual(first.rules);
    expect(after.owner).not.toBe(first.owner);
  });
});
