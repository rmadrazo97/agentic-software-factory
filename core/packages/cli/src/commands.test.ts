import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ApiError, type RunLogEntryWire, type SpecApi } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { API_TOKEN, makeTestEnv, SESSION_KIT, type TestEnv, type TestEnvOptions } from './testing/env.js';
import { briefView, configView, factoryStatus, itemStatus, RUN_ID, run, T0 } from './testing/fixtures.js';

let t: TestEnv;
async function env(o: TestEnvOptions = {}) {
  await t?.cleanup();
  t = await makeTestEnv(o);
}
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

function ev(id: number, event: RunLogEntryWire['event'], data: Record<string, unknown> = {}): RunLogEntryWire {
  return { id, at: T0, event, decision: 'info', reason: null, actor: 'service', runId: RUN_ID, stepId: null, data };
}

describe('factory status', () => {
  it('shows health and open items', async () => {
    t.server.on('status', () =>
      factoryStatus({
        items: [
          {
            key: 'ASF-3',
            app: 'my-app',
            state: 'failed',
            reason: 'limit',
            title: 'Something',
            runState: 'failed',
            waitKind: null,
            tier: null,
            prNumber: null,
            prUrl: null,
            updatedAt: T0,
          },
        ],
      }),
    );
    expect(await t.run('status')).toBe(0);
    expect(t.server.callsOf('status')[0]?.body).toEqual({});
    const out = t.stdout();
    expect(out).toMatch(/postgres\s+ok/);
    expect(out).toMatch(/harness pin\s+ok {2}pinned 2\.1\.0, found 2\.1\.0/);
    expect(out).toContain('ASF-3     my-app  failed (limit) run failed  Something');
    expect(out).toContain('daily runs   2/10');
  });

  it('prints CI check failures as file:line rule fix', async () => {
    t.server.on('status', () =>
      factoryStatus({
        health: {
          ...factoryStatus().health,
          ciCheck: [
            {
              status: 'fail',
              rule: 'workflow-permissions',
              app: 'my-app',
              failures: [
                { file: '.github/workflows/ci.yml', line: 3, rule: 'permissions', fix: 'add permissions: read-all' },
              ],
            },
          ],
        },
      }),
    );
    expect(await t.run('status')).toBe(0);
    expect(t.stdout()).toContain('  .github/workflows/ci.yml:3 permissions add permissions: read-all');
  });

  it('shows one item: state, step, elapsed time, events', async () => {
    t.server.on('status', () =>
      itemStatus({
        state: 'running',
        brief: briefView({ status: 'accepted' }),
        run: run(),
        step: { kind: 'build', seq: 1, state: 'running', startedAt: '2026-11-30T09:58:00.000Z', endedAt: null },
        events: [ev(4, 'step.started', { kind: 'build', seq: 1 })],
        lastLogId: 4,
      }),
    );
    expect(await t.run('status', 'ASF-1')).toBe(0);
    expect(t.server.callsOf('status')[0]?.body).toEqual({ key: 'ASF-1' });
    const out = t.stdout();
    expect(out).toContain('state: running   route: direct');
    expect(out).toContain('run: running   elapsed: 1m35s');
    expect(out).toContain('step: build #1 running   2m00s');
    expect(out).toContain('step.started  info  kind=build seq=1');
  });

  it('--watch pages forward with sinceLogId and ends at an end state', async () => {
    const answers = [
      itemStatus({ state: 'running', run: run(), events: [ev(1, 'run.claimed', { workerId: 'w1' })], lastLogId: 1 }),
      itemStatus({ state: 'running', run: run(), events: [], lastLogId: 1 }),
      itemStatus({
        state: 'in_review',
        run: run({ state: 'waiting', waitKind: 'review', prNumber: 7, prUrl: 'https://github.com/o/r/pull/7' }),
        events: [ev(2, 'publish.done', { commit: 'c'.repeat(40), changedPaths: 2, prNumber: 7 })],
        lastLogId: 2,
      }),
      itemStatus({ state: 'merged', run: run({ state: 'done' }), events: [ev(3, 'merge.decision', {})], lastLogId: 3 }),
    ];
    t.server.on('status', (_i, n) => answers[Math.min(n, answers.length) - 1] as (typeof answers)[number]);
    expect(await t.run('status', 'ASF-1', '--watch')).toBe(0);
    expect(t.server.callsOf('status').map((c) => c.body)).toEqual([
      { key: 'ASF-1' },
      { key: 'ASF-1', sinceLogId: 1 },
      { key: 'ASF-1', sinceLogId: 1 },
      { key: 'ASF-1', sinceLogId: 2 },
    ]);
    const out = t.stdout();
    expect(out).toContain('run: waiting (review)');
    expect(out).toContain('pr: https://github.com/o/r/pull/7');
    expect(out).toContain('state: merged');
    expect(out.match(/run\.claimed/g)).toHaveLength(1);
  });

  it('--watch exits 1 when the item fails, and needs a key', async () => {
    t.server.on('status', () =>
      itemStatus({ state: 'failed', reason: 'checks', run: run({ state: 'failed', reason: 'checks' }) }),
    );
    expect(await t.run('status', 'ASF-1', '--watch')).toBe(1);
    expect(await t.run('status', '--watch')).toBe(2);
  });

  it('--json prints the raw answer', async () => {
    t.server.on('status', () => factoryStatus());
    expect(await t.run('status', '--json')).toBe(0);
    expect(JSON.parse(t.stdout())).toEqual(factoryStatus());
  });
});

describe('factory needs-you', () => {
  it('groups rows by kind and tier and says when GitHub could not be read', async () => {
    t.server.on('needsYou', () => ({
      rows: [
        {
          kind: 'brief',
          id: 'brief:ASF-4:1',
          key: 'ASF-4',
          app: 'my-app',
          title: 'Brief title',
          route: 'brief',
          acceptable: true,
          version: 1,
          acceptanceCount: 3,
          questionCount: 1,
          expiresAt: T0,
        },
        {
          kind: 'run-pr',
          id: `run-pr:${RUN_ID}:full-review`,
          key: 'ASF-1',
          app: 'my-app',
          runId: RUN_ID,
          title: 'PR title',
          prNumber: 7,
          prUrl: 'https://github.com/o/r/pull/7',
          tier: 'full-review',
          tierReasons: ['never-auto-merge-path'],
          state: 'waiting',
          waitKind: 'review',
        },
        {
          kind: 'failed-run',
          id: `failed-run:${RUN_ID}`,
          key: 'ASF-3',
          app: 'my-app',
          runId: RUN_ID,
          title: 'Failed',
          reason: 'limit',
          branch: 'factory/ASF-3-0b0d7a52',
          branchUrl: 'https://github.com/o/r/tree/factory/ASF-3-0b0d7a52',
          prNumber: null,
          prUrl: null,
        },
        {
          kind: 'session-pr',
          id: 'session-pr:my-app:9',
          app: 'my-app',
          key: 'ASF-2',
          prNumber: 9,
          prUrl: 'https://github.com/o/r/pull/9',
          branch: 'session/ASF-2',
          title: 'My own work',
          states: ['checks_red'],
          sharedFiles: [{ path: 'src/export.ts', prNumbers: [7] }],
        },
      ],
      briefsTotal: 5,
      openSessionPrs: 1,
      forgeUnavailable: true,
    }));
    expect(await t.run('needs-you')).toBe(0);
    expect(t.server.callsOf('needsYou')[0]?.body).toEqual({});
    const out = t.stdout();
    expect(out).toContain('Briefs to accept (1 of 5)');
    expect(out).toContain('factory accept ASF-4');
    expect(out).toContain('Run pull requests: full review');
    expect(out).toContain('[never-auto-merge-path]');
    expect(out).toContain('failed (limit)  branch factory/ASF-3-0b0d7a52');
    expect(out).toContain('Your session pull requests');
    expect(out).toContain('shares: src/export.ts (#7)');
    expect(out).toContain('GitHub could not be read');
  });

  it('passes --app and says when nothing needs you', async () => {
    t.server.on('needsYou', () => ({ rows: [], briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false }));
    expect(await t.run('needs-you', '--app', 'my-app')).toBe(0);
    expect(t.server.callsOf('needsYou')[0]?.body).toEqual({ app: 'my-app' });
    expect(t.stdout()).toBe('Nothing needs you.');
  });
});

describe('controls', () => {
  it('kill <key> cancels one run', async () => {
    t.server.on('kill', () => ({ cancelled: [{ key: 'ASF-3', runId: RUN_ID }], paused: false, killedLiveStep: true }));
    expect(await t.run('kill', 'ASF-3')).toBe(0);
    expect(t.server.callsOf('kill')[0]?.body).toEqual({ key: 'ASF-3' });
    expect(t.stdout()).toContain(`Cancelled ASF-3 (run ${RUN_ID}).`);
  });

  it('kill --all pauses and ends the live step', async () => {
    t.server.on('kill', () => ({ cancelled: [], paused: true, killedLiveStep: true }));
    expect(await t.run('kill', '--all')).toBe(0);
    expect(t.server.callsOf('kill')[0]?.body).toEqual({ all: true });
    expect(t.stdout()).toContain('The factory is paused');
  });

  it('kill needs exactly one of a key and --all', async () => {
    expect(await t.run('kill')).toBe(2);
    expect(await t.run('kill', 'ASF-1', '--all')).toBe(2);
    expect(t.server.callsOf('kill')).toHaveLength(0);
  });

  it('pause, resume and retry call their actions', async () => {
    t.server.on('pause', () => ({ paused: true }));
    t.server.on('resume', () => ({ paused: false }));
    t.server.on('retry', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    expect(await t.run('pause')).toBe(0);
    expect(await t.run('resume')).toBe(0);
    expect(await t.run('retry', 'ASF-3')).toBe(0);
    expect(t.server.calls.map((c) => [c.name, c.body])).toEqual([
      ['pause', {}],
      ['resume', {}],
      ['retry', { key: 'ASF-3' }],
    ]);
    expect(t.stdout()).toContain(`ASF-3: new run ${RUN_ID} is queued`);
  });

  it('config shows the applied configuration; --refresh asks for an apply', async () => {
    t.server.on('config', () => configView());
    expect(await t.run('config')).toBe(0);
    expect(await t.run('config', '--refresh')).toBe(0);
    expect(t.server.callsOf('config').map((c) => c.body)).toEqual([{}, { refresh: true }]);
    expect(t.stdout()).toContain('my-app           Owner/my-app');
  });
});

describe('errors', () => {
  it('prints a service refusal as one line and exits 1', async () => {
    t.server.on('retry', () => {
      throw new ApiError('conflict', 'a run is already active', 'run-active');
    });
    expect(await t.run('retry', 'ASF-3')).toBe(1);
    expect(t.stderr()).toBe('factory: refused (conflict/run-active): a run is already active');
  });

  it('exits 2 with a hint when the service does not answer', async () => {
    t.server.on('pause', () => ({ paused: true }));
    await t.server.close();
    expect(await t.run('pause')).toBe(2);
    expect(t.stderr()).toContain('cannot reach the factory service at http://127.0.0.1:');
    expect(t.stderr()).toContain('factory up');
  });

  it('refuses an API token file with a wider mode, and sends nothing', async () => {
    t.server.on('pause', () => ({ paused: true }));
    await chmod(join(t.home, '.config/asf/api-token'), 0o644);
    expect(await t.run('pause')).toBe(2);
    expect(t.stderr()).toContain('mode 0644, wider than 0600');
    expect(t.server.calls).toHaveLength(0);
  });

  it('refuses a non-loopback API URL before sending the token', async () => {
    t.deps.env = { ASF_API_URL: 'http://example.com:7461' };
    expect(await t.run('pause')).toBe(2);
    expect(t.stderr()).toContain('not http on loopback');
  });
});

describe('factory validate', () => {
  function recordingSpec(problems: boolean): SpecApi & { seen: Parameters<SpecApi['load']>[0][] } {
    const seen: Parameters<SpecApi['load']>[0][] = [];
    return {
      seen,
      load(i) {
        seen.push(i);
        if (problems) {
          return {
            ok: false,
            problems: [
              {
                file: '.factory/factory.yaml',
                line: 4,
                rule: 'subset.levels',
                layer: 'subset',
                message: 'levels is refused in v0.1',
                fix: 'remove levels',
              },
            ],
          };
        }
        return { ok: true, config: { apps: { web: {} }, runner: { harness: { version: '2.1.0' } } } as never };
      },
      checkModelMap: () => [],
    };
  }

  async function repo(): Promise<string> {
    const dir = join(t.home, 'repo');
    await mkdir(join(dir, '.factory/policies'), { recursive: true });
    await writeFile(join(dir, '.factory/factory.yaml'), 'version: 1\n');
    await writeFile(join(dir, '.factory/policies/local.yaml'), 'name: local\n');
    return dir;
  }

  it('reads the three files and exits 0 when spec accepts them', async () => {
    const spec = recordingSpec(false);
    await env({ spec });
    const dir = await repo();
    expect(await t.run('validate', dir)).toBe(0);
    const [seen] = spec.seen;
    expect([...(seen?.files.keys() ?? [])]).toEqual([
      '.factory/factory.yaml',
      '.factory/policies/local.yaml',
      '.factory/models.yaml',
    ]);
    expect(seen?.files.get('.factory/factory.yaml')?.toString()).toBe('version: 1\n');
    expect(seen?.files.get('.factory/models.yaml')).toBeNull();
    expect(seen?.commit).toBe('b'.repeat(40));
    expect(seen?.controlRepo).toEqual({ owner: 'owner', name: 'my-app' });
    expect(t.stdout()).toContain('valid (1 app: web; harness 2.1.0)');
  });

  it('accepts the .factory folder itself and prints problems as file:line rule message fix, exit 1', async () => {
    await env({ spec: recordingSpec(true), origin: null, head: null });
    const dir = await repo();
    expect(await t.run('validate', join(dir, '.factory'))).toBe(1);
    expect(t.stdout()).toBe('.factory/factory.yaml:4 subset.levels levels is refused in v0.1 remove levels');
    expect(t.stderr()).toContain('refused, 1 problem');
  });

  it('exits 2 for a path that is not a folder', async () => {
    await env({ spec: recordingSpec(false) });
    expect(await t.run('validate', join(t.home, 'missing'))).toBe(2);
  });
});

describe('factory start, up, logout', () => {
  it('start hands the key, agent, read-only client, API token, kit text and MCP URL to the launcher', async () => {
    expect(await t.run('start', 'ASF-2', '--agent', 'claude')).toBe(0);
    expect(t.launches).toHaveLength(1);
    const [l] = t.launches;
    expect(l?.opts).toEqual({ key: 'ASF-2', agent: 'claude' });
    expect(l?.deps).toMatchObject({
      apiToken: API_TOKEN,
      kitText: SESSION_KIT,
      mcpUrl: 'http://127.0.0.1:1/mcp',
      cwd: t.home,
    });
    expect(typeof l?.deps.api.status).toBe('function');
    expect(t.stdout()).toContain('Worktree /tmp/my-app-ASF-2 on session/ASF-2');
    expect(t.stdout()).not.toContain(API_TOKEN);
  });

  it('start prints a launcher refusal and exits 1; --agent defaults to claude', async () => {
    await env({ launcher: async () => ({ ok: false, code: 'live-run', message: 'ASF-2 has a live run' }) });
    expect(await t.run('start', 'ASF-2')).toBe(1);
    expect(t.stderr()).toBe('factory: start refused (live-run): ASF-2 has a live run');
  });

  it('start passes --reviewed through (the launcher refuses takeover until v0.2)', async () => {
    expect(await t.run('start', 'ASF-2', '--reviewed', 'abc123')).toBe(0);
    expect(t.launches[0]?.opts).toEqual({ key: 'ASF-2', agent: 'claude', reviewed: 'abc123' });
  });

  it('up runs the start-up script, then waits for the service and shows status', async () => {
    let n = 0;
    t.server.on('status', () => {
      n += 1;
      if (n < 2) throw new ApiError('unavailable', 'starting');
      return factoryStatus();
    });
    expect(await t.run('up')).toBe(0);
    expect(t.scripts).toEqual([{ path: '/fake/scripts/poc.sh', args: ['up'] }]);
    expect(t.stdout()).toMatch(/postgres\s+ok/);
  });

  it('up fails when the script is missing or fails', async () => {
    await env({ upScript: null });
    expect(await t.run('up')).toBe(2);
    expect(t.stderr()).toContain('scripts/poc.sh) was not found');
    await env({ scriptExit: 3 });
    expect(await t.run('up')).toBe(2);
    expect(t.stderr()).toContain('start-up failed (exit 3)');
  });

  it('logout drops the cached user token', async () => {
    await writeFile(join(t.home, '.config/asf/user-token'), '{}', { mode: 0o600 });
    expect(await t.run('logout')).toBe(0);
    expect(t.stdout()).toBe('Dropped the cached GitHub token.');
    expect(await t.run('logout')).toBe(0);
    expect(t.stdout()).toContain('No cached GitHub token.');
  });
});
