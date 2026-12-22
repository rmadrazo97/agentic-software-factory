// Remote MCP door P6 (spec 5.3): a request made through the public listener is recorded with origin
// `other`, so no standing rule or the autopilot accepts it, and the owner still accepts it as any
// other draft, on the CLI.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
    expect(item.state).toBe('triaged');
    const out = await w.http.call(
      'accept',
      { key, confirmKey: key, version: brief.version, sha256: brief.sha256, userToken: USER_TOKEN },
      caller(),
    );
    expect(out).toMatchObject({ key, state: 'queued' });
    expect(await w.db.store.listRuns({ workItemId: item.id })).toHaveLength(1);
  });
});
