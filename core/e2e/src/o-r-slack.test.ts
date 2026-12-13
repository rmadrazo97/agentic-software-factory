// Scenarios (o) to (r), plan §10 "Slack door" and §15, invariants 6, 13, 15 and 17: the Slack
// door (its own process in production; here `runSlackDoor` with FakeSlack in place of Socket
// Mode) is a thin client of the real service over loopback HTTP.
// (o) a Slack `request` goes through triage; the DM gets the brief summary with the CLI command;
//     accept on the CLI; state posts to merge, each change posted once.
// (p) a message from another user, channel or workspace starts nothing and gets no reply.
// (q) `accept <key>` typed in Slack accepts nothing; the service refuses accept from the door.
// (r) a token inside a Slack request reaches neither triage, the forge nor any Slack post, and no
//     post holds brief intent or code.
import { DOOR_HEADER } from '@asf/api';
import { ownerMessage } from '@asf/slack/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cacheUserToken, ensureCliBuilt, factoryAtTerminal } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { APP_TOKEN, BOT_TOKEN, startSlackDoor } from './support/slack.js';
import { API_TOKEN, BRIEF, SLACK_API_TOKEN, USER_TOKEN, World } from './support/world.js';

/** Everything that left by Slack or the door's log. */
function slackText(d: Awaited<ReturnType<typeof startSlackDoor>>): string {
  return `${d.slack.history.join('\n')}\n${d.log.lines.join('\n')}`;
}

describe.skipIf(!hasDatabase)('(o–r) the Slack door', () => {
  let w: World;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('(o) request in Slack, triage, hand-over, accept on the CLI, state posts to merge', async () => {
    w = await World.create('o');
    const d = await startSlackDoor(w);
    expect(d.slack.take()).toEqual(['Factory door connected. I will post changes here. Type `help` for commands.']);

    await d.slack.deliver(ownerMessage(`request ${BRIEF.title}`));
    expect(d.slack.take()).toEqual([
      'GH-1 created; triage started. I will post the brief summary here when it is ready. <https://github.com/tracker/issues/1|GH-1 in the tracker>',
    ]);
    expect(d.calls).toContain('/v1/request');
    // The same request through the door is the same as through the CLI: the owner's, masked.
    const created = (await w.events()).find((e) => e.event === 'item.created');
    expect(created?.actor).toBe(await w.ownerActor('slack'));

    // Triage; the door posts the summary and the command, not the brief.
    await w.tick();
    const handOver = (await d.poll()).join('\n');
    expect(handOver).toContain('`factory accept GH-1`');
    expect(handOver).toContain(BRIEF.title);
    expect(handOver).toContain('2 acceptance criteria');
    expect(handOver).not.toContain(BRIEF.intent);
    for (const c of BRIEF.acceptance) expect(handOver).not.toContain(c);
    // Nothing changed: nothing is posted again.
    expect(await d.poll()).toEqual([]);

    // Accept on the CLI, with its forge session.
    await cacheUserToken(w);
    expect((await factoryAtTerminal(w, ['accept', 'GH-1'], 'GH-1\n')).code).toBe(0);
    const queued = await d.poll();
    expect(queued.join('\n')).toContain('GH-1 → queued · run queued');
    expect(queued).toContain('Cleared: GH-1 brief v1.');

    await w.tick();
    const building = (await d.poll()).join('\n');
    expect(building).toContain('GH-1 → running · run waiting (ci)');
    await w.ci('GH-1', 'success');
    await w.tick();
    const pr = await w.pr('GH-1');
    const review = (await d.poll()).join('\n');
    expect(review).toContain('GH-1 → in_review · run waiting (review) · tier approve-merge');
    expect(review).toContain(`PR #${pr.number}`);
    expect(await d.poll()).toEqual([]);

    await w.review('GH-1', 'approved');
    await w.tick();
    const merged = await d.poll();
    expect(merged.join('\n')).toContain('GH-1 → merged');
    expect(await d.poll()).toEqual([]);

    // Each change was posted exactly once.
    const states = d.slack.history.filter((p) => p.startsWith('GH-1 →'));
    expect(new Set(states).size).toBe(states.length);
    const all = slackText(d);
    for (const secret of [BOT_TOKEN, APP_TOKEN, API_TOKEN, SLACK_API_TOKEN, USER_TOKEN, BRIEF.intent])
      expect(all).not.toContain(secret);
  }, 90_000);

  it('(p) another user, channel or workspace: no reply, no call, no item, no ID stored', async () => {
    w = await World.create('p');
    const d = await startSlackDoor(w);
    d.slack.take();
    const before = d.calls.length;
    const strangers = [
      ownerMessage('request delete everything', { userId: 'U0STRANGER' }),
      ownerMessage('request delete everything', { channelId: 'C0PUBLIC01', channelType: 'channel' }),
      ownerMessage('request delete everything', { workspaceId: 'T0OTHERWS', otherTeamIds: ['T0OTHERWS'] }),
      ownerMessage('kill --all', { userId: 'U0STRANGER' }),
      ownerMessage('pause', { workspaceId: 'T0OTHERWS', otherTeamIds: ['T0OTHERWS'] }),
    ];
    for (const m of strangers) await d.slack.deliver(m);
    expect(d.slack.take()).toEqual([]);
    expect(d.calls.length).toBe(before);
    await w.tick();
    const status = await w.client.status({});
    expect(status).toMatchObject({ kind: 'factory', paused: false, items: [] });
    expect(w.sandbox.execs).toEqual([]);
    expect(d.door.door.counters()).toMatchObject({ 'wrong-user': 2, 'wrong-channel': 1, 'wrong-workspace': 2 });
    const stored = JSON.stringify(await w.events()) + slackText(d) + w.log.lines.join('\n');
    expect(stored).not.toContain('U0STRANGER');
    expect(stored).not.toContain('T0OTHERWS');
    expect(stored).not.toContain('C0PUBLIC01');

    // A redelivered event from the owner is handled once.
    const m = ownerMessage('pause');
    await d.slack.deliver(m);
    await d.slack.deliver(m);
    expect(d.calls.filter((c) => c === '/v1/pause')).toHaveLength(1);
  }, 60_000);

  it('(q) `accept <key>` in Slack accepts nothing; the service refuses accept from the Slack door', async () => {
    w = await World.create('q');
    const d = await startSlackDoor(w);
    await d.slack.deliver(ownerMessage(`request ${BRIEF.title}`));
    await w.tick();
    d.slack.take();
    const before = d.calls.length;

    await d.slack.deliver(ownerMessage('accept GH-1'));
    const reply = d.slack.take().join('\n');
    expect(reply).toContain('`factory accept GH-1`');
    expect(d.calls.length).toBe(before);
    expect(w.forge.verifyCalls).toBe(0);
    const s = await w.item('GH-1');
    expect(s.item.state).toBe('triaged');
    expect(s.brief?.status).toBe('draft');

    // With the Slack door's token, accept is refused even with a valid forge session and even when
    // the caller claims to be the CLI: the door is the one whose token the call carries.
    const res = await fetch(`${w.svc.apiUrl}/v1/accept`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${SLACK_API_TOKEN}`,
        [DOOR_HEADER]: 'cli',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        key: 'GH-1',
        confirmKey: 'GH-1',
        version: s.brief?.version,
        sha256: s.brief?.sha256,
        userToken: USER_TOKEN,
      }),
    });
    expect(res.status).toBe(403);
    expect(w.forge.verifyCalls).toBe(0);
    expect((await w.item('GH-1')).item.state).toBe('triaged');
    const refused = (await w.events()).filter((e) => e.event === 'brief.refused');
    expect(refused).toMatchObject([{ data: { check: 'door' }, actor: await w.ownerActor('slack') }]);
    expect(JSON.stringify(await w.events()) + w.log.lines.join('\n')).not.toContain(USER_TOKEN);
  }, 60_000);

  it('(r) a token in a Slack request reaches neither triage, the forge nor Slack; posts hold no intent or code', async () => {
    w = await World.create('r');
    // The fake agent echoes its (masked) input into the brief, as a model might.
    w.script('edit', { triage: undefined });
    const d = await startSlackDoor(w);
    const secrets = {
      slack: 'xoxb-9999999999-8888888888-SECRETslackTOKEN',
      github: 'ghp_SECRETgithubTOKEN0123456789abcdefABCD',
      anthropic: 'sk-ant-api03-SECRETanthropicKEY0123456789abcdef',
      email: 'alice.secret@example.com',
    };
    const code = 'const SECRET_CODE_MARKER = loadKey();';
    const text = `Add a --json flag. Use ${secrets.slack} and ${secrets.github} (key ${secrets.anthropic}), mail ${secrets.email}:\n\`\`\`\n${code}\n\`\`\``;
    await d.slack.deliver(ownerMessage(`request ${text}`));
    await w.tick();

    // Triage got the masked text on stdin only.
    const triage = w.sandbox.of('triage')[0];
    const stdin = triage?.stdin ?? '';
    expect(stdin).toContain('Add a --json flag.');
    for (const s of Object.values(secrets)) expect(stdin).not.toContain(s);
    // The masked words went to the tracker (inv-70); the service stores none.
    const stored = w.tracker.written.find((x) => x.op === 'create')?.text;
    expect(stored).toContain('Add a --json flag.');
    for (const s of Object.values(secrets)) expect(stored ?? '').not.toContain(s);
    const s = await w.item('GH-1');
    expect(s.brief?.intent).toContain(code);
    for (const v of Object.values(secrets)) expect(JSON.stringify(s.brief)).not.toContain(v);

    // On to a pull request and its review brief.
    await d.poll();
    await w.accept('GH-1');
    await w.tick();
    await w.ci('GH-1', 'success');
    await w.tick();
    await d.poll();
    const pr = await w.pr('GH-1');
    const forgeText = JSON.stringify([w.forge.prText(w.repo, pr.number), w.forge.comments(w.repo, pr.number)]);
    for (const v of Object.values(secrets)) expect(forgeText).not.toContain(v);

    // Slack: no token, no brief intent, no code, in any post or log line.
    const all = slackText(d);
    for (const v of Object.values(secrets)) expect(all).not.toContain(v);
    expect(all).not.toContain('SECRET');
    expect(all).not.toContain(code);
    expect(all).not.toContain('loadKey');
    expect(all).not.toContain(s.brief?.intent as string);
    // Nor the run log or the operator log.
    const logs = JSON.stringify(await w.events()) + w.log.lines.join('\n');
    for (const v of Object.values(secrets)) expect(logs).not.toContain(v);
  }, 90_000);
});
