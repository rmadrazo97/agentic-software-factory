// Remote MCP door P6 (spec 5.3): a request made through the public listener is recorded with origin
// `other`, so no standing rule or the autopilot accepts it, and the owner still accepts it as any
// other draft, on the CLI.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REMOTE_TRACKER_LINE } from './request.js';
import { closeDecisionWorld, type DecisionWorld, decisionWorld, SPEC_BRIEF, USER_TOKEN } from './testing/decisions.js';
import { caller, hasDatabase } from './testing/harness.js';
import { triageNext } from './triage.js';

describe.skipIf(!hasDatabase)('remote MCP door P6: a remote request waits for a person', () => {
  let w: DecisionWorld;
  beforeAll(async () => {
    w = await decisionWorld('remotereq');
  });
  afterAll(() => closeDecisionWorld(w));

  it('is recorded as other, and the owner accepts it on the CLI: a run is queued', async () => {
    const { key } = await w.http.call(
      'request',
      { app: 'my-app', text: 'From a chat on the internet' },
      { ...caller('mcp'), remote: true },
    );
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: SPEC_BRIEF } });
    expect(await triageNext(w.t.ctx)).toBe(key);
    const item = await w.db.store.getWorkItemByKey(key);
    const brief = item ? await w.db.store.getLatestBrief(item.id) : null;
    if (!item || !brief) throw new Error('no draft');
    expect(item.requestOrigin).toBe('other');
    // Its issue says, in fixed words, where it came from; triage does not read that line.
    expect(w.t.tracker.written.find((x) => x.key === key)?.text.endsWith(`\n\n${REMOTE_TRACKER_LINE}`)).toBe(true);
    const stdin = w.t.steps.requests.filter((r) => r.workItemId === item.id).at(-1)?.stdinText ?? '';
    expect(stdin).toContain('From a chat on the internet');
    expect(stdin).not.toContain(REMOTE_TRACKER_LINE);
    expect(item.state).toBe('triaged');
    const out = await w.http.call(
      'accept',
      { key, confirmKey: key, version: brief.version, sha256: brief.sha256, userToken: USER_TOKEN },
      caller(),
    );
    expect(out).toMatchObject({ key, state: 'queued' });
    expect(await w.db.store.listRuns({ workItemId: item.id })).toHaveLength(1);
  });

  it('a design from the remote door is refused and nothing is created', async () => {
    const before = w.t.tracker.written.length;
    await expect(
      w.http.call(
        'request',
        { app: 'my-app', text: 'A page', design: { kind: 'html', body: '<p>hi</p>' } },
        { ...caller('mcp'), remote: true },
      ),
    ).rejects.toMatchObject({ code: 'forbidden', rule: 'remote-door' });
    expect(w.t.tracker.written.length).toBe(before);
  });
});
