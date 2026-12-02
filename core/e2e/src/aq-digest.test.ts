// v0.4 scenario (aq), plan-v0.4 §3.2 and invariant 36: a week with five merged changes, one run
// failed at its limit and four items waiting (three briefs and the failed run). `digest` is the
// same on all three doors: three "Needs you" rows and "1 more", `unverified: 0`, no title and no
// person field. The Slack door's Monday post is claimed once: a restart of the door and of the
// service posts nothing twice, and the post holds no title.
import { DIGEST_FOOTER, type DigestView, isoWeekOf } from '@asf/api';
import { postableFrom } from '@asf/slack';
import { ownerMessage } from '@asf/slack/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cacheUserToken, ensureCliBuilt, factory } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { signIn, tool, value } from './support/mcp.js';
import { OWNER } from './support/repo.js';
import { startSlackDoor } from './support/slack.js';
import { BRIEF, World } from './support/world.js';

describe.skipIf(!hasDatabase)('(aq) the weekly digest', () => {
  let w: World;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('is equal on every door, shows three rows and a count, and the Slack post is made once', async () => {
    // A 1-minute run limit for the limit failure; the other runs take a few seconds each.
    w = await World.create('aq', { oauth: true, timeoutMinutes: 1 });
    const texts: string[] = [];
    for (let i = 1; i <= 5; i += 1) {
      const text = `Add export format number ${i}`;
      texts.push(text);
      const { key } = await w.accepted(text);
      await w.tick();
      await w.ci(key, 'success');
      await w.tick();
      await w.review(key, 'approved');
      await w.tick();
      expect((await w.item(key)).item.state, key).toBe('merged');
    }
    const limited = await w.accepted('Rewrite the export command in one go');
    texts.push('Rewrite the export command in one go');
    w.script('sleep');
    await w.store.updateRun(limited.runId, { wallMs: 58_500 });
    await w.tick();
    expect((await w.item(limited.key)).run).toMatchObject({ state: 'failed', reason: 'limit' });
    w.script('edit');
    for (const t of ['Add a --yaml flag', 'Add a --toml flag', 'Add a --xml flag']) {
      texts.push(t);
      await w.request(t);
    }

    // CLI (the real bin), MCP (an owner session) and the API: one view.
    const week = isoWeekOf(w.clock.now());
    await cacheUserToken(w);
    const cli = await factory(w, ['digest', '--json']);
    expect(cli.code, cli.stderr).toBe(0);
    const viaCli = JSON.parse(cli.stdout) as DigestView;
    const bearer = await signIn(w);
    const viaMcp = await value<DigestView>(tool(w, bearer, 'digest', {}));
    const viaApi = await w.client.digest({ week });
    // The export line's age is read live by each call: equal up to a second boundary under load.
    const sameView = (a: DigestView, b: DigestView) => {
      const age = (v: DigestView) => v.export.oldestAgeSeconds;
      if (age(a) !== null && age(b) !== null) expect(Math.abs((age(a) ?? 0) - (age(b) ?? 0))).toBeLessThanOrEqual(2);
      else expect(age(a)).toBe(age(b));
      const strip = (v: DigestView) => ({ ...v, export: { ...v.export, oldestAgeSeconds: null } });
      expect(strip(a)).toEqual(strip(b));
    };
    sameView(viaMcp, viaCli);
    sameView(viaApi, viaCli);
    const v = viaCli;
    expect(v.window.week).toBe(week);
    expect(v.needsYou).toHaveLength(3);
    expect(v.needsYouMore).toBe(1);
    expect(v.unverified).toBe(0);
    expect(v.limitFailures).toEqual([
      { key: limited.key, app: w.app, branch: `factory/${limited.key}-${limited.runId}` },
    ]);
    const released = v.heartbeat.find((h) => h.n === 1);
    expect(released).toMatchObject({ count: 5 });
    expect(v.heartbeat.find((h) => h.n === 8)).toMatchObject({ value: null, count: 0 });
    expect(v.heartbeat.map((h) => h.n)).not.toContain(4);
    expect(v.heartbeat.map((h) => h.n)).not.toContain(7);
    // No title, no text, no person anywhere in the view.
    const json = JSON.stringify(v);
    for (const t of [BRIEF.title, BRIEF.intent, ...texts, OWNER.login, String(OWNER.id)]) expect(json).not.toContain(t);
    expect(cli.stdout).not.toContain('"claimed"');

    // Slack: the `digest` command, then the Monday post of the week that just ended.
    const monday = new Date(postableFrom(week).getTime() + 60_000);
    const d1 = await startSlackDoor(w, { now: () => monday });
    d1.slack.take();
    await d1.slack.deliver(ownerMessage(`digest ${week}`));
    const reply = d1.slack.take().join('\n');
    expect(await d1.door.weekly.tick()).toEqual({ kind: 'posted', week });
    const posts = d1.slack.take();
    expect(posts).toHaveLength(1);
    const post = posts[0] as string;
    // The same content as the command's reply, under the weekly heading.
    // The export backlog's age ticks on the clock between the reply and the post: compare it apart.
    const age = (t: string) => t.replace(/oldest \d+s/g, 'oldest Ns');
    expect(age(post)).toBe(age(reply.replace(`Digest ${week}`, `Weekly digest ${week}`)));
    for (const r of v.needsYou) expect(post).toContain(r.key ?? '');
    expect(post).toContain('unverified: 0');
    expect(post).toContain('1 more');
    expect(post).toContain(DIGEST_FOOTER);
    for (const t of [BRIEF.title, BRIEF.intent, ...texts, OWNER.login]) expect(post).not.toContain(t);
    // A second check in the same process: done, nothing posted.
    expect(await d1.door.weekly.tick()).toEqual({ kind: 'done', week });

    // The door restarts: the service answers the claim `false`; nothing is posted.
    await d1.door.stop();
    const d2 = await startSlackDoor(w, { now: () => monday });
    d2.slack.take();
    expect(await d2.door.weekly.tick()).toEqual({ kind: 'not-claimed', week });
    expect(d2.slack.take()).toEqual([]);
    await d2.door.stop();

    // The service restarts too (same database): still claimed once.
    await w.svc.stop();
    await w.start();
    const d3 = await startSlackDoor(w, { now: () => monday });
    d3.slack.take();
    expect(await d3.door.weekly.tick()).toEqual({ kind: 'not-claimed', week });
    expect(d3.slack.take()).toEqual([]);
    expect((await w.events()).filter((e) => e.event === 'digest.posted').map((e) => e.data)).toEqual([{ week }]);

    // Only the Slack door claims a post.
    await expect(w.client.digest({ week, claimPost: true })).rejects.toMatchObject({ code: 'forbidden', rule: 'door' });
    expect(await tool(w, bearer, 'digest', { week, claimPost: true })).toMatchObject({ ok: false });
  }, 180_000);
});
